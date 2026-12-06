/**
 * 扫描 worker（utilityProcess 入口）。
 *
 * 只做只读遍历与分类，批量结果回传主进程落库——保持全应用单一写连接
 * （database-worker），避免旧版多写连接并发带来的 SQLITE_BUSY 风险。
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { isImageExt, isVideoExt, mediaKindOfExt } from '../../shared/media/media-types'
import { classifyMediaPath, resolveNativeThumbnailPath } from '../../shared/media/path-classifier'
import {
  MAX_SCAN_DEPTH,
  SCAN_BATCH_PAUSE_MS,
  SCAN_BATCH_SIZE,
  SMALL_IMAGE_BYTES,
  type ScanExistingEntry,
  type ScanRootSpec,
  type ScanWorkerCommand,
  type ScanWorkerEvent,
  type ScannedMediaRow
} from './types'

const CACHE_DIR_NAMES = new Set([
  'cache',
  'temp',
  'tmp',
  'thumbnail',
  'thumbnails',
  'preview',
  'previews',
  '.thumbs',
  'thumb'
])

const PROGRESS_THROTTLE_MS = 500

let aborted = false
let scanned = 0
let found = 0
let currentPath: string | null = null
let lastProgressAt = 0
let batchSeq = 0
let running = false

const pendingAcks = new Map<number, () => void>()
const realpathCache = new Map<string, string>()

function post(event: ScanWorkerEvent): void {
  try {
    process.parentPort?.postMessage(event)
  } catch {
    // 父进程已退出
  }
}

function reportProgress(force = false): void {
  const now = Date.now()
  if (!force && now - lastProgressAt < PROGRESS_THROTTLE_MS) return
  lastProgressAt = now
  post({ type: 'progress', payload: { phase: 'scanning', scanned, found, currentPath } })
}

function log(level: 'info' | 'warn' | 'error', message: string): void {
  if (level === 'info') return
  post({ type: 'log', level, message })
}

async function discoverUids(officialRoots: string[]): Promise<Set<string> | null> {
  const uids = new Set<string>()
  for (const root of officialRoots) {
    try {
      const entries = await fsp.readdir(root, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isDirectory() && /^\d+$/.test(entry.name)) uids.add(entry.name)
      }
    } catch (error) {
      log('warn', `[scanner] 发现 UID 失败 ${root}: ${String(error)}`)
    }
  }
  return uids.size > 0 ? uids : null
}

function makeBatcher(): {
  add: (row: ScannedMediaRow) => Promise<void>
  flush: () => Promise<void>
} {
  let buffer: ScannedMediaRow[] = []
  const flush = async (): Promise<void> => {
    if (buffer.length === 0) return
    const rows = buffer
    buffer = []
    const id = ++batchSeq
    post({ type: 'batch', id, rows })
    await new Promise<void>((resolve) => pendingAcks.set(id, resolve))
    await new Promise<void>((resolve) => setTimeout(resolve, SCAN_BATCH_PAUSE_MS))
  }
  return {
    add(row) {
      buffer.push(row)
      return buffer.length >= SCAN_BATCH_SIZE ? flush() : Promise.resolve()
    },
    flush
  }
}

async function realpathOf(dir: string): Promise<string> {
  const cached = realpathCache.get(dir)
  if (cached) return cached
  try {
    const real = await fsp.realpath(dir)
    realpathCache.set(dir, real)
    return real
  } catch {
    return dir
  }
}

async function walk(
  dir: string,
  depth: number,
  spec: ScanRootSpec,
  validUids: Set<string> | null,
  existing: Map<string, ScanExistingEntry>,
  incremental: boolean,
  batch: ReturnType<typeof makeBatcher>,
  visited: Set<string>,
  rootPath: string
): Promise<void> {
  if (aborted) return
  if (depth > MAX_SCAN_DEPTH) {
    log('warn', `[scanner] 超过最大扫描深度 ${MAX_SCAN_DEPTH}，跳过: ${dir}`)
    return
  }

  const realDir = await realpathOf(dir)
  if (visited.has(realDir)) return
  visited.add(realDir)

  let entries: fs.Dirent[]
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch (error) {
    log('warn', `[scanner] 跳过目录 ${dir}: ${String(error)}`)
    return
  }

  for (const entry of entries) {
    if (aborted) return
    const fullPath = path.join(dir, entry.name)
    scanned++
    currentPath = fullPath
    reportProgress()

    if (entry.isDirectory()) {
      if (entry.isSymbolicLink()) continue
      if (spec.applyFilters && !spec.exempt && CACHE_DIR_NAMES.has(entry.name.toLowerCase())) {
        continue
      }
      await walk(fullPath, depth + 1, spec, validUids, existing, incremental, batch, visited, rootPath)
      continue
    }
    if (!entry.isFile()) continue

    const ext = path.extname(entry.name).toLowerCase()
    if (!isImageExt(ext) && !isVideoExt(ext)) continue

    let stats: fs.Stats
    try {
      stats = await fsp.stat(fullPath)
    } catch (error) {
      log('warn', `[scanner] 读取文件信息失败 ${fullPath}: ${String(error)}`)
      continue
    }

    if (spec.applyFilters && !spec.exempt && isImageExt(ext) && stats.size < SMALL_IMAGE_BYTES) {
      continue
    }

    const existingEntry = incremental ? existing.get(fullPath.toLowerCase()) : undefined
    if (
      existingEntry &&
      Math.abs(new Date(existingEntry.modifiedAt).getTime() - stats.mtime.getTime()) <= 1000
    ) {
      continue
    }
    const databasePath = existingEntry?.path ?? fullPath

    let thumbnail: string | null = null
    if (isImageExt(ext)) {
      const nativeThumb = resolveNativeThumbnailPath(fullPath)
      if (nativeThumb) {
        try {
          await fsp.access(nativeThumb, fs.constants.R_OK)
          thumbnail = nativeThumb
        } catch {
          // 原生低清缩略图缺失是常态，走按需生成
        }
      }
    }

    const classification = classifyMediaPath(fullPath, validUids)
    const fileType = mediaKindOfExt(ext)
    if (!fileType) continue

    let width: number | null = null
    let height: number | null = null
    if (fileType === 'image') {
      try {
        const metadata = await sharp(fullPath).metadata()
        width = metadata.width ?? null
        height = metadata.height ?? null
      } catch {
        // 损坏/格式不支持时保留空尺寸，由渲染层占位
      }
    }

    await batch.add({
      filePath: databasePath,
      fileName: entry.name,
      fileType,
      fileExt: ext,
      fileSize: stats.size,
      width,
      height,
      duration: null,
      createdAt: stats.birthtime.toISOString(),
      modifiedAt: stats.mtime.toISOString(),
      sourcePath: rootPath,
      indexedAt: new Date().toISOString(),
      sceneCategory: classification.sceneCategory,
      sceneTime: 'unknown',
      outfit: '',
      accountUid: classification.accountUid,
      albumType: classification.albumLabel,
      albumKey: classification.albumKey,
      mediaSource: classification.mediaSource,
      thumbnail
    })
    found++
  }
}

async function startScan(command: Extract<ScanWorkerCommand, { type: 'start' }>): Promise<void> {
  if (running) {
    post({ type: 'complete', result: { success: false, message: '扫描已在进行中', found, roots: [] } })
    return
  }
  running = true
  aborted = false
  scanned = 0
  found = 0
  currentPath = null
  lastProgressAt = 0
  realpathCache.clear()
  pendingAcks.clear()

  const existing = new Map<string, ScanExistingEntry>()
  for (const entry of command.existing) existing.set(entry.path.toLowerCase(), entry)

  const roots = command.roots
  try {
    currentPath = null
    post({ type: 'progress', payload: { phase: 'discovering', scanned: 0, found: 0, currentPath: null } })
    const validUids = await discoverUids(roots.filter((root) => root.exempt).map((root) => root.path))

    const batch = makeBatcher()
    const visited = new Set<string>()
    for (const spec of roots) {
      if (aborted) break
      await walk(spec.path, 0, spec, validUids, existing, command.incremental, batch, visited, spec.path)
    }
    await batch.flush()

    post({
      type: 'complete',
      result: {
        success: !aborted,
        message: aborted ? '扫描已停止' : `扫描完成：发现 ${found} 个新文件`,
        found,
        roots: roots.map((root) => root.path)
      }
    })
  } catch (error) {
    post({
      type: 'complete',
      result: {
        success: false,
        message: `扫描失败：${error instanceof Error ? error.message : String(error)}`,
        found,
        roots: roots.map((root) => root.path)
      }
    })
  } finally {
    running = false
  }
}

function handle(command: ScanWorkerCommand): void {
  switch (command.type) {
    case 'start':
      void startScan(command)
      return
    case 'stop':
      aborted = true
      return
    case 'ack': {
      const resolve = pendingAcks.get(command.id)
      if (resolve) {
        pendingAcks.delete(command.id)
        resolve()
      }
      return
    }
    case 'dispose':
      process.exit(0)
  }
}

process.parentPort?.on('message', (event: { data: unknown }) => {
  handle(event.data as ScanWorkerCommand)
})

process.on('uncaughtException', (error) => {
  post({ type: 'complete', result: { success: false, message: String(error), found, roots: [] } })
})

post({ type: 'ready' })
