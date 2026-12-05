import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { utilityProcess, type UtilityProcess } from 'electron'
import type { ScannerStatus, ScanComplete } from '../../shared/contracts/domains/scanner'
import type { DatabaseWorkerBridge } from '../database/worker/database-worker-bridge'
import type { DbMediaUpsertRow } from '../database/worker/protocol'
import type { SqliteDatabase } from '../database/sqlite'
import { detectRootCandidates, resolveScanChannels, type ScanChannel } from './roots'
import type {
  ScanExistingEntry,
  ScanProgressPayload,
  ScanRootSpec,
  ScanWorkerCommand,
  ScanWorkerEvent,
  ScannedMediaRow
} from './types'

const READY_TIMEOUT_MS = 15_000
const DISPOSE_TIMEOUT_MS = 2_000
const INTEGRITY_PAGE_SIZE = 2000
const INTEGRITY_CONCURRENCY = 8

function rootLikePattern(root: string): string {
  const normalized = root.replace(/\\/g, '/').replace(/([%_])/g, '\\$1')
  return normalized.endsWith('/') ? `${normalized}%` : `${normalized}/%`
}

function emptyStatus(): ScannerStatus {
  return {
    status: 'idle',
    phase: 'idle',
    scanned: 0,
    found: 0,
    saved: 0,
    currentPath: null,
    roots: [],
    startedAt: null,
    finishedAt: null,
    message: null
  }
}

export interface ScannerEvents {
  progress: [ScannerStatus]
  complete: [ScanComplete]
}

/**
 * 扫描编排：主进程负责根发现、增量基线读取、批量落库（经单一写 worker）
 * 与完整性校验；worker 进程只做只读遍历。
 */
export class ScannerManager extends EventEmitter<ScannerEvents> {
  private worker: UtilityProcess | null = null
  private readyPromise: Promise<void> | null = null
  private status: ScannerStatus = emptyStatus()
  private running = false
  private cancelled = false
  private saved = 0
  private batchWriteChain: Promise<void> = Promise.resolve()

  constructor(
    private readonly db: SqliteDatabase,
    private readonly writer: DatabaseWorkerBridge,
    private readonly workerPath: string,
    private readonly log: (message: string) => void = () => {},
    /** 额外扫描根（启用的导入目录）：每次扫描时读取，登记变更即时生效 */
    private readonly extraRoots: () => string[] = () => []
  ) {
    super()
  }

  getStatus(): ScannerStatus {
    return this.status
  }

  async detectRoots(customRoots: string[] = []): Promise<{ roots: Awaited<ReturnType<typeof detectRootCandidates>>; recommended: string[] }> {
    const roots = await detectRootCandidates([...this.extraRoots(), ...customRoots])
    return {
      roots,
      recommended: roots.filter((root) => root.exists).map((root) => root.path)
    }
  }

  async start(options: { incremental: boolean; roots?: string[] }): Promise<{ started: boolean }> {
    if (this.running) throw new Error('扫描正在进行中')

    // 启用的导入目录始终参与扫描；显式传入的根用于单目录导入/重扫
    const candidates = await detectRootCandidates([...this.extraRoots(), ...(options.roots ?? [])])
    const roots = candidates.filter((candidate) => candidate.exists).map((candidate) => candidate.path)
    if (roots.length === 0) throw new Error('未找到可扫描的目录，请在设置中指定游戏或照片目录')

    const channels = resolveScanChannels(roots)
    if (channels.channels.length === 0) {
      const message = `未在以下目录找到可扫描子目录：${roots.join('；')}`
      this.running = true
      this.finish(false, message, roots)
      return { started: false }
    }

    this.running = true
    this.cancelled = false
    this.saved = 0
    this.status = {
      ...emptyStatus(),
      status: 'running',
      phase: 'discovering',
      roots: channels.channels.map((channel) => channel.path),
      startedAt: new Date().toISOString()
    }
    this.emit('progress', this.status)

    try {
      await this.ensureWorker()
      const existing = options.incremental ? this.loadExisting(channels.channels) : []
      this.post({
        type: 'start',
        roots: channels.channels.map(toSpec),
        incremental: options.incremental,
        existing
      })
    } catch (error) {
      this.finish(false, `扫描启动失败：${error instanceof Error ? error.message : String(error)}`, roots)
      return { started: false }
    }

    return { started: true }
  }

  async stop(): Promise<{ stopping: true }> {
    if (this.running) {
      this.cancelled = true
      this.status = { ...this.status, status: 'stopping' }
      this.emit('progress', this.status)
      this.post({ type: 'stop' })
    }
    return { stopping: true }
  }

  async dispose(): Promise<void> {
    const worker = this.worker
    if (!worker) return
    this.worker = null
    this.readyPromise = null
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          worker.kill()
        } catch {
          // 已退出
        }
        resolve()
      }, DISPOSE_TIMEOUT_MS)
      worker.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
      try {
        worker.postMessage({ type: 'dispose' } satisfies ScanWorkerCommand)
      } catch {
        clearTimeout(timer)
        resolve()
      }
    })
  }

  private loadExisting(channels: ScanChannel[]): ScanExistingEntry[] {    const existing = new Map<string, ScanExistingEntry>()
    const statement = this.db.prepare<{ file_path: string; modified_at: string }>(
      "SELECT file_path, modified_at FROM media_files WHERE LOWER(REPLACE(file_path, '\\', '/')) LIKE LOWER(?) ESCAPE '\\'"
    )
    for (const channel of channels) {
      for (const row of statement.all(rootLikePattern(channel.path))) {
        existing.set(row.file_path.toLowerCase(), {
          path: row.file_path,
          modifiedAt: row.modified_at
        })
      }
    }
    return [...existing.values()]
  }

  private async ensureWorker(): Promise<void> {
    if (this.worker && this.readyPromise) return this.readyPromise
    const worker = utilityProcess.fork(this.workerPath, [], {
      serviceName: 'scan-worker',
      stdio: 'pipe'
    })
    this.worker = worker

    this.readyPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.readyResolve = null
        reject(new Error('扫描进程启动超时'))
        // 超时即放弃该 worker：不 kill 会留下僵尸进程，且 readyPromise 永远 rejected，
        // 后续 start() 复用它会让扫描永久失效；引用清理由 exit 事件回调负责
        try {
          worker.kill()
        } catch {
          // 已退出
        }
      }, READY_TIMEOUT_MS)
      this.readyResolve = () => {
        clearTimeout(timer)
        resolve()
      }
    })

    worker.on('message', (message: unknown) => this.onWorkerMessage(message as ScanWorkerEvent))
    worker.on('exit', (code: number) => this.onWorkerExit(code))
    this.log(`[scanner] worker started ${this.workerPath}`)
    return this.readyPromise
  }

  private readyResolve: (() => void) | null = null

  private onWorkerMessage(message: ScanWorkerEvent): void {
    switch (message.type) {
      case 'ready':
        this.readyResolve?.()
        this.readyResolve = null
        return
      case 'progress':
        this.onProgress(message.payload)
        return
      case 'batch':
        this.onBatch(message.id, message.rows)
        return
      case 'complete':
        void this.onComplete(message.result)
        return
      case 'log':
        this.log(`[scanner:${message.level}] ${message.message}`)
        return
    }
  }

  private onProgress(payload: ScanProgressPayload): void {
    this.status = {
      ...this.status,
      status: 'running',
      phase: payload.phase,
      scanned: payload.scanned,
      found: payload.found,
      saved: this.saved,
      currentPath: payload.currentPath
    }
    this.emit('progress', this.status)
  }

  private onBatch(id: number, rows: ScannedMediaRow[]): void {
    this.batchWriteChain = this.batchWriteChain
      .then(async () => {
        await this.writer.upsertMedia(rows as DbMediaUpsertRow[])
        this.saved += rows.length
        this.status = { ...this.status, saved: this.saved, found: Math.max(this.status.found, this.saved) }
        this.post({ type: 'ack', id })
      })
      .catch((error) => {
        this.log(`[scanner] 批量写入失败：${String(error)}`)
        this.cancelled = true
        this.post({ type: 'stop' })
        this.post({ type: 'ack', id })
      })
  }

  private async onComplete(result: {
    success: boolean
    message: string
    found: number
    roots: string[]
  }): Promise<void> {
    await this.batchWriteChain.catch(() => {})

    if (result.success && !this.cancelled) {
      try {
        await this.checkMissingFiles(result.roots)
      } catch (error) {
        this.log(`[scanner] 完整性校验失败：${String(error)}`)
      }
    }

    const success = result.success && !this.cancelled
    this.finish(success, this.cancelled ? '扫描已停止' : result.message, result.roots)
  }

  private async checkMissingFiles(roots: string[]): Promise<void> {
    if (roots.length === 0) return
    const clauses = roots.map(() => "LOWER(REPLACE(file_path, '\\', '/')) LIKE LOWER(?) ESCAPE '\\'")
    const where = `is_deleted = 0 AND (${clauses.join(' OR ')})`
    const params = roots.map(rootLikePattern)

    const total = (
      this.db.prepare<{ c: number }>(`SELECT COUNT(*) AS c FROM media_files WHERE ${where}`).get(...params)
    )?.c
    if (!total) return

    const selectPage = this.db.prepare<{ id: number; file_path: string }>(
      `SELECT id, file_path FROM media_files WHERE ${where} AND id > ? ORDER BY id ASC LIMIT ?`
    )
    const missingSql =
      'UPDATE media_files SET missing_count = missing_count + 1, is_missing = CASE WHEN missing_count + 1 >= 2 THEN 1 ELSE 0 END WHERE id = ?'
    const foundSql = 'UPDATE media_files SET missing_count = 0, is_missing = 0 WHERE id = ?'

    let lastId = 0
    let scanned = 0
    while (scanned < total) {
      if (this.cancelled) break
      const rows = selectPage.all(...params, lastId, INTEGRITY_PAGE_SIZE)
      if (rows.length === 0) break
      lastId = rows[rows.length - 1]!.id

      const missingIds: number[] = []
      const foundIds: number[] = []
      const checkOne = async (row: { id: number; file_path: string }): Promise<void> => {
        try {
          await fsp.access(row.file_path, fs.constants.R_OK)
          foundIds.push(row.id)
        } catch {
          missingIds.push(row.id)
        }
      }
      for (let index = 0; index < rows.length; index += INTEGRITY_CONCURRENCY) {
        await Promise.all(rows.slice(index, index + INTEGRITY_CONCURRENCY).map(checkOne))
      }

      await this.writer.transaction([
        ...missingIds.map((id) => ({ sql: missingSql, params: [id] })),
        ...foundIds.map((id) => ({ sql: foundSql, params: [id] }))
      ])

      scanned += rows.length
      this.status = {
        ...this.status,
        phase: 'integrity',
        scanned,
        message: `完整性校验 ${scanned}/${total}`
      }
      this.emit('progress', this.status)
    }
  }

  private finish(success: boolean, message: string, roots: string[]): void {
    this.running = false
    this.status = {
      ...this.status,
      status: success ? 'done' : 'error',
      phase: 'done',
      currentPath: null,
      finishedAt: new Date().toISOString(),
      message
    }
    this.emit('progress', this.status)
    this.emit('complete', {
      success,
      message,
      found: this.status.found,
      saved: this.saved,
      roots
    })
  }

  private post(command: ScanWorkerCommand): void {
    try {
      this.worker?.postMessage(command)
    } catch (error) {
      this.log(`[scanner] 发送指令失败：${String(error)}`)
    }
  }

  private onWorkerExit(code: number): void {
    this.worker = null
    this.readyPromise = null
    this.readyResolve = null
    if (!this.running) return
    this.finish(false, `扫描进程异常退出（code=${code}）`, this.status.roots)
  }
}

function toSpec(channel: ScanChannel): ScanRootSpec {
  return {
    path: channel.path,
    exempt: channel.exempt,
    applyFilters: channel.applyFilters
  }
}
