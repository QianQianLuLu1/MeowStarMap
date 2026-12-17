import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { albumLabel } from '../../../shared/media/album-types'
import { mediaKindOfExt } from '../../../shared/media/media-types'
import type { SqliteDatabase } from '../../database/sqlite'
import type { DbRunSummary } from '../../database/worker/protocol'
import type {
  BackgroundLibraryImportInput,
  BackgroundLibraryImportItem,
  BackgroundLibraryImportResult,
  BackgroundLibraryImportResultItem
} from './protocol'
import type { PluginFilesService } from './files-service'
import type { PluginLibraryService } from './library-service'

interface ImportWriter {
  execute(sql: string, params?: unknown[]): Promise<DbRunSummary>
}

export interface PluginLibraryImportDeps {
  db: SqliteDatabase
  writer: ImportWriter
  files: PluginFilesService
  library: PluginLibraryService
  /** 宿主托管目录：{userData}/library-import；插件卸载不清理已入库文件 */
  importDir: string
  onChanged(reason: string): void
  log?(message: string): void
}

const MAX_BATCH_ITEMS = 50
const MAX_PATH_LENGTH = 1024
const MAX_FILE_NAME_LENGTH = 180
const MAX_TAGS = 20
const MAX_TAG_LENGTH = 64
const MAX_ALBUM_KEY_LENGTH = 128
const SOURCE_PATTERN = /^[a-zA-Z0-9._-]{1,32}$/
const SHA256_PATTERN = /^[a-f0-9]{64}$/i
const DEFAULT_SOURCE = 'plugin'
const DEFAULT_ALBUM_KEY = 'unknown'

const INSERT_MEDIA_SQL = `
  INSERT INTO media_files
  (file_path, file_name, file_type, file_ext, file_size, width, height, duration,
   created_at, modified_at, source_path, thumbnail, tags, rating, is_favorite, notes,
   indexed_at, scene_category, scene_time, outfit, account_uid, album_type, album_key,
   media_source, sha256, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, ?, 0, 0, '', ?, 'other', 'unknown', '',
          'default', ?, ?, ?, ?, ?)
`

/**
 * 插件下载/接收完成后把 plugin-files 暂存文件迁入宿主图库。
 * 文件移出插件目录，避免卸载或缓存清理删除已入库原图；去重与重名都在这里处理。
 */
export class PluginLibraryImportService {
  /** 导入必须全局串行：去重查询、重名探测与入库跨插件共享同一图库。 */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: PluginLibraryImportDeps) {}

  async import(
    plugin: string,
    input: BackgroundLibraryImportInput | undefined
  ): Promise<BackgroundLibraryImportResult> {
    const items = normalizeItems(input)
    if (input?.removeSource !== undefined && typeof input.removeSource !== 'boolean') {
      throw new Error('removeSource 必须是布尔值')
    }
    const removeSource = input?.removeSource !== false
    const previous = this.queue
    const run = previous
      .catch(() => {})
      .then(() => this.importItems(plugin, items, removeSource))
    this.queue = run
    try {
      return await run
    } finally {
      if (this.queue === run) this.queue = Promise.resolve()
    }
  }

  private async importItems(
    plugin: string,
    items: BackgroundLibraryImportItem[],
    removeSource: boolean
  ): Promise<BackgroundLibraryImportResult> {
    const result: BackgroundLibraryImportResult = {
      items: [],
      imported: 0,
      duplicates: 0,
      failed: 0
    }
    for (const item of items) {
      const entry = await this.importOne(plugin, item, removeSource)
      result.items.push(entry)
      if (entry.status === 'imported') result.imported += 1
      else if (entry.status === 'duplicate') result.duplicates += 1
      else result.failed += 1
    }
    if (result.imported > 0) this.deps.onChanged('import')
    return result
  }

  private async importOne(
    plugin: string,
    item: BackgroundLibraryImportItem,
    removeSource: boolean
  ): Promise<BackgroundLibraryImportResultItem> {
    let sourcePath: string
    try {
      sourcePath = this.deps.files.resolvePath(plugin, item.path)
    } catch (error) {
      return { path: item.path, status: 'failed', message: errorMessage(error) }
    }

    let target: string | null = null
    let inserted = false
    try {
      const stats = await fsp.stat(sourcePath)
      if (!stats.isFile()) {
        return { path: item.path, status: 'failed', message: '暂存路径不是文件' }
      }
      const sourceExt = path.extname(sourcePath).toLowerCase()
      const fileType = mediaKindOfExt(sourceExt)
      if (!fileType) {
        return { path: item.path, status: 'failed', message: '只支持图片或视频文件' }
      }

      const sha256 = await sha256File(sourcePath)
      if (item.sha256 && item.sha256.toLowerCase() !== sha256) {
        return { path: item.path, status: 'failed', message: 'sha256 校验失败' }
      }

      const duplicate = this.deps.db
        .prepare<{ id: number }>(
          'SELECT id FROM media_files WHERE sha256 = ? AND is_deleted = 0 LIMIT 1'
        )
        .get(sha256)
      if (duplicate) {
        if (removeSource) await fsp.rm(sourcePath, { force: true })
        return {
          path: item.path,
          status: 'duplicate',
          mediaId: duplicate.id,
          item: this.deps.library.get(duplicate.id) ?? undefined,
          message: '图库中已存在相同内容'
        }
      }

      const fileName = resolveTargetName(item.fileName, sourcePath, sourceExt, fileType)
      const pluginDir = path.join(this.deps.importDir, safeSegment(plugin))
      await fsp.mkdir(pluginDir, { recursive: true })
      const targetPath = await uniqueTarget(pluginDir, fileName)
      target = targetPath
      await moveFile(sourcePath, targetPath, removeSource)

      let width: number | null = null
      let height: number | null = null
      if (fileType === 'image') {
        try {
          const metadata = await sharp(targetPath).metadata()
          width = metadata.width ?? null
          height = metadata.height ?? null
        } catch {
          // 尺寸解析失败不阻断入库，渲染层按缺失占位
        }
      }

      const albumKey = item.albumKey ?? DEFAULT_ALBUM_KEY
      const tags = JSON.stringify(item.tags ?? [])
      const now = new Date().toISOString()
      const written = await this.deps.writer.execute(INSERT_MEDIA_SQL, [
        targetPath,
        path.basename(targetPath),
        fileType,
        path.extname(targetPath).toLowerCase(),
        stats.size,
        width,
        height,
        stats.birthtime.toISOString(),
        stats.mtime.toISOString(),
        pluginDir,
        tags,
        now,
        albumLabel(albumKey),
        albumKey,
        item.source ?? DEFAULT_SOURCE,
        sha256,
        now
      ])
      inserted = true
      const mediaId = Number(written.lastInsertRowid)
      return {
        path: item.path,
        status: 'imported',
        mediaId,
        item: this.deps.library.get(mediaId) ?? undefined
      }
    } catch (error) {
      if (target && !inserted) {
        try {
          await rollbackTarget(sourcePath, target, removeSource)
        } catch (rollbackError) {
          this.deps.log?.(
            `[plugins] 入库失败且回滚文件失败 ${item.path}: ${errorMessage(rollbackError)}`
          )
        }
      }
      this.deps.log?.(`[plugins] 入库失败 ${item.path}: ${errorMessage(error)}`)
      return { path: item.path, status: 'failed', message: errorMessage(error) }
    }
  }
}

function normalizeItems(input: BackgroundLibraryImportInput | undefined): BackgroundLibraryImportItem[] {
  if (!input || !Array.isArray(input.items) || input.items.length === 0) {
    throw new Error('items 不能为空')
  }
  if (input.items.length > MAX_BATCH_ITEMS) {
    throw new Error(`单次最多导入 ${MAX_BATCH_ITEMS} 个文件`)
  }
  return input.items.map((raw, index) => normalizeItem(raw, index))
}

function normalizeItem(raw: BackgroundLibraryImportItem, index: number): BackgroundLibraryImportItem {
  if (!raw || typeof raw !== 'object') throw new Error(`items[${index}] 不合法`)
  if (typeof raw.path !== 'string' || raw.path.length === 0 || raw.path.length > MAX_PATH_LENGTH) {
    throw new Error(`items[${index}].path 不合法`)
  }
  const item: BackgroundLibraryImportItem = { path: raw.path }
  if (raw.fileName !== undefined) {
    if (typeof raw.fileName !== 'string' || raw.fileName.length === 0) {
      throw new Error(`items[${index}].fileName 不合法`)
    }
    item.fileName = raw.fileName
  }
  if (raw.sha256 !== undefined) {
    if (typeof raw.sha256 !== 'string' || !SHA256_PATTERN.test(raw.sha256)) {
      throw new Error(`items[${index}].sha256 不合法`)
    }
    item.sha256 = raw.sha256
  }
  if (raw.tags !== undefined) {
    if (!Array.isArray(raw.tags) || raw.tags.length > MAX_TAGS) {
      throw new Error(`items[${index}].tags 不合法`)
    }
    item.tags = raw.tags.map((tag) => {
      if (typeof tag !== 'string' || tag.length === 0 || tag.length > MAX_TAG_LENGTH) {
        throw new Error(`items[${index}].tags 不合法`)
      }
      return tag
    })
  }
  if (raw.albumKey !== undefined) {
    if (
      typeof raw.albumKey !== 'string' ||
      raw.albumKey.length === 0 ||
      raw.albumKey.length > MAX_ALBUM_KEY_LENGTH
    ) {
      throw new Error(`items[${index}].albumKey 不合法`)
    }
    item.albumKey = raw.albumKey
  }
  if (raw.source !== undefined) {
    if (typeof raw.source !== 'string' || !SOURCE_PATTERN.test(raw.source)) {
      throw new Error(`items[${index}].source 只允许字母/数字/._-，最长 32 字符`)
    }
    item.source = raw.source
  }
  return item
}

function resolveTargetName(
  fileName: string | undefined,
  sourcePath: string,
  sourceExt: string,
  sourceKind: 'image' | 'video'
): string {
  const requested = fileName ?? path.basename(sourcePath)
  const base = sanitizeFileName(path.basename(requested))
  const ext = path.extname(base).toLowerCase()
  if (ext && mediaKindOfExt(ext) === sourceKind) return base
  const stem = base.replace(/\.[^.]+$/, '') || 'import'
  return `${stem}${sourceExt}`
}

function sanitizeFileName(raw: string): string {
  const cleaned = raw
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim()
  if (!cleaned) throw new Error('文件名不合法')
  return cleaned.slice(0, MAX_FILE_NAME_LENGTH)
}

function safeSegment(value: string): string {
  const safe = value.replace(/[^a-z0-9._-]/gi, '_')
  if (!safe || safe === '.' || safe === '..') throw new Error('插件名不合法')
  return safe
}

async function uniqueTarget(dir: string, fileName: string): Promise<string> {
  const ext = path.extname(fileName)
  const stem = fileName.slice(0, fileName.length - ext.length)
  let candidate = path.join(dir, fileName)
  for (let index = 2; ; index += 1) {
    try {
      await fsp.access(candidate)
    } catch {
      return candidate
    }
    candidate = path.join(dir, `${stem} (${index})${ext}`)
  }
}

async function rollbackTarget(source: string, target: string, removeSource: boolean): Promise<void> {
  const exists = async (file: string): Promise<boolean> =>
    fsp.access(file).then(
      () => true,
      () => false
    )
  if (!(await exists(target))) return
  if (removeSource && !(await exists(source))) {
    await moveFile(target, source, true)
    return
  }
  await fsp.rm(target, { force: true })
}

async function moveFile(source: string, target: string, removeSource: boolean): Promise<void> {
  if (!removeSource) {
    await fsp.copyFile(source, target)
    return
  }
  try {
    await fsp.rename(source, target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
    await fsp.copyFile(source, target)
    await fsp.rm(source, { force: true })
  }
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
