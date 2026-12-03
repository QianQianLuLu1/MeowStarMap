import { utilityProcess, type UtilityProcess } from 'electron'
import { DatabaseError } from '../errors'
import type {
  DbMediaUpsertRow,
  DbRunSummary,
  DbStatement,
  DbWorkerCommand,
  DbWorkerEvent
} from './protocol'

const REQUEST_TIMEOUT_MS = 60_000
const DISPOSE_TIMEOUT_MS = 1_000

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

/**
 * 单一写连接：主进程只读走同步连接，所有 DML 经 utilityProcess 异步执行，
 * 避免 better-sqlite3 同步写阻塞 Electron 主进程事件循环。
 */
export class DatabaseWorkerBridge {
  private worker: UtilityProcess | null = null
  private pending = new Map<number, PendingRequest>()
  private seq = 0

  constructor(
    private readonly workerPath: string,
    private readonly dbPath: string,
    private readonly log: (message: string) => void = () => {}
  ) {}

  execute(sql: string, params: unknown[] = []): Promise<DbRunSummary> {
    return this.request<DbRunSummary>((id) => ({
      type: 'execute',
      id,
      dbPath: this.dbPath,
      sql,
      params
    }))
  }

  transaction(statements: DbStatement[]): Promise<DbRunSummary[]> {
    return this.request<DbRunSummary[]>((id) => ({
      type: 'transaction',
      id,
      dbPath: this.dbPath,
      statements
    }))
  }

  upsertMedia(rows: DbMediaUpsertRow[]): Promise<DbRunSummary> {
    return this.request<DbRunSummary>((id) => ({
      type: 'upsert-media',
      id,
      dbPath: this.dbPath,
      rows
    }))
  }

  async dispose(): Promise<void> {
    const worker = this.worker
    if (!worker) return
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
        worker.postMessage({ type: 'dispose' } satisfies DbWorkerCommand)
      } catch {
        clearTimeout(timer)
        try {
          worker.kill()
        } catch {
          // 已退出
        }
        resolve()
      }
    })
  }

  private request<T>(build: (id: number) => DbWorkerCommand): Promise<T> {
    let worker: UtilityProcess
    try {
      worker = this.ensureWorker()
    } catch (error) {
      return Promise.reject(new DatabaseError('worker', '写进程启动失败', { cause: error }))
    }

    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new DatabaseError('worker', '数据库写请求超时'))
      }, REQUEST_TIMEOUT_MS)
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer
      })
      try {
        worker.postMessage(build(id))
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(new DatabaseError('worker', '写进程不可用', { cause: error }))
      }
    })
  }

  private ensureWorker(): UtilityProcess {
    if (this.worker) return this.worker
    const worker = utilityProcess.fork(this.workerPath, [], {
      serviceName: 'database-worker',
      stdio: 'pipe'
    })
    worker.on('message', (message: unknown) => this.onMessage(message as DbWorkerEvent))
    worker.on('exit', (code: number) => this.onExit(code))
    this.worker = worker
    this.log(`[db-worker] started ${this.workerPath}`)
    return worker
  }

  private onMessage(message: DbWorkerEvent): void {
    switch (message.type) {
      case 'result': {
        const pending = this.pending.get(message.id)
        if (!pending) return
        this.settle(message.id, pending)
        pending.resolve({ changes: message.changes, lastInsertRowid: message.lastInsertRowid })
        return
      }
      case 'results': {
        const pending = this.pending.get(message.id)
        if (!pending) return
        this.settle(message.id, pending)
        pending.resolve(message.results)
        return
      }
      case 'error': {
        const pending = this.pending.get(message.id)
        if (!pending) return
        this.settle(message.id, pending)
        pending.reject(new DatabaseError('worker', message.message))
        return
      }
      case 'log':
        this.log(`[db-worker:${message.level}] ${message.message}`)
        return
      case 'disposed':
        return
    }
  }

  private settle(id: number, pending: PendingRequest): void {
    clearTimeout(pending.timer)
    this.pending.delete(id)
  }

  private onExit(code: number): void {
    this.worker = null
    const pending = [...this.pending.values()]
    this.pending.clear()
    for (const request of pending) {
      clearTimeout(request.timer)
      request.reject(new DatabaseError('worker', `写进程退出（code=${code}）`))
    }
  }
}
