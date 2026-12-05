import fsp from 'node:fs/promises'
import path from 'node:path'
import type { MediaFileDto } from '../../shared/contracts/domains/media'
import { albumLabel } from '../../shared/media/album-types'
import type { MediaRepository } from '../database/repositories/media-repository'
import type { HistoryRepository } from '../database/repositories/history-repository'

const INVALID_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g
const MAX_NAME_LENGTH = 180
const FAILED_LIMIT = 200

export interface FileFailure {
  path: string
  message: string
}

export interface ExportResult {
  exported: number
  failed: FileFailure[]
  cancelled: boolean
}

export interface TransferResult {
  affected: number
  files: MediaFileDto[]
  failed: FileFailure[]
  cancelled: boolean
}

export interface MediaFileServiceDeps {
  media: MediaRepository
  history?: HistoryRepository
  /** electron shell.showItemInFolder */
  showInFolder(filePath: string): void
  log(message: string): void
}

function sanitizeFileName(value: string): string {
  const cleaned = value.replace(INVALID_NAME_CHARS, '_').replace(/[. ]+$/, '').trim()
  return cleaned.slice(0, MAX_NAME_LENGTH) || 'untitled'
}

async function exists(target: string): Promise<boolean> {
  try {
    await fsp.access(target)
    return true
  } catch {
    return false
  }
}

async function uniqueTarget(dir: string, fileName: string): Promise<string> {
  const ext = path.extname(fileName)
  const base = fileName.slice(0, fileName.length - ext.length)
  let candidate = path.join(dir, fileName)
  let index = 1
  while (await exists(candidate)) {
    candidate = path.join(dir, `${base} (${index})${ext}`)
    index += 1
  }
  return candidate
}

/** 导出文件名模板：{name} 不含扩展名、{ext} 含点、{date} YYYYMMDD、{album} 相册名 */
export function expandNamingPattern(pattern: string, file: MediaFileDto): string {
  const ext = file.fileExt.startsWith('.') ? file.fileExt : `.${file.fileExt}`
  const base = file.fileName.endsWith(ext) ? file.fileName.slice(0, -ext.length) : file.fileName
  let name = pattern
    .replaceAll('{name}', base)
    .replaceAll('{ext}', ext)
    .replaceAll('{date}', file.createdAt.slice(0, 10).replaceAll('-', ''))
    .replaceAll('{album}', albumLabel(file.albumKey))
  if (!pattern.includes('{ext}')) name += ext
  name = sanitizeFileName(name)
  return name.includes('.') ? name : `${name}${ext}`
}

/**
 * 文件面操作：重命名、导出、复制/移动、在文件夹中显示。
 * 移动成功后才更新库内路径；单条失败只记入 failed，不中断整批。
 */
export class MediaFileService {
  constructor(private readonly deps: MediaFileServiceDeps) {}

  reveal(id: number): { revealed: true } {
    const file = this.deps.media.get(id)
    if (!file) throw new Error('媒体不存在')
    this.deps.showInFolder(file.filePath)
    return { revealed: true }
  }

  async rename(id: number, rawName: string): Promise<{ file: MediaFileDto }> {
    const file = this.deps.media.get(id)
    if (!file) throw new Error('媒体不存在')
    const fileName = sanitizeFileName(rawName)
    if (!path.extname(fileName)) throw new Error('重命名需要保留扩展名')
    const target = path.join(path.dirname(file.filePath), fileName)
    if (target === file.filePath) return { file }

    if (await exists(target)) throw new Error(`目标文件已存在：${fileName}`)
    await fsp.rename(file.filePath, target)
    await this.deps.media.updateFilePath(
      id,
      target,
      fileName,
      path.extname(fileName),
      path.dirname(target)
    )
    const updated = this.deps.media.get(id)
    if (!updated) throw new Error('重命名后记录丢失')
    await this.deps.history?.add('rename', {
      id,
      fromPath: file.filePath,
      toPath: target,
      fromName: file.fileName,
      toName: fileName
    })
    this.deps.log(`[media] 重命名 ${file.filePath} -> ${target}`)
    return { file: updated }
  }

  async export(
    ids: number[],
    targetDir: string,
    namingPattern: string
  ): Promise<ExportResult> {
    const result: ExportResult = { exported: 0, failed: [], cancelled: false }
    await fsp.mkdir(targetDir, { recursive: true })
    for (const id of ids) {
      const file = this.deps.media.get(id)
      if (!file) {
        if (result.failed.length < FAILED_LIMIT) {
          result.failed.push({ path: String(id), message: '媒体不存在' })
        }
        continue
      }
      try {
        const target = await uniqueTarget(targetDir, expandNamingPattern(namingPattern, file))
        await fsp.copyFile(file.filePath, target)
        result.exported += 1
      } catch (error) {
        if (result.failed.length < FAILED_LIMIT) {
          result.failed.push({
            path: file.filePath,
            message: error instanceof Error ? error.message : String(error)
          })
        }
      }
    }
    this.deps.log(
      `[media] 导出 ${result.exported}/${ids.length} 到 ${targetDir}，失败 ${result.failed.length}`
    )
    return result
  }

  async transfer(ids: number[], mode: 'copy' | 'move', targetDir: string): Promise<TransferResult> {
    const result: TransferResult = { affected: 0, files: [], failed: [], cancelled: false }
    await fsp.mkdir(targetDir, { recursive: true })
    for (const id of ids) {
      const file = this.deps.media.get(id)
      if (!file) {
        if (result.failed.length < FAILED_LIMIT) {
          result.failed.push({ path: String(id), message: '媒体不存在' })
        }
        continue
      }
      try {
        const target = await uniqueTarget(targetDir, sanitizeFileName(file.fileName))
        if (mode === 'copy') {
          await fsp.copyFile(file.filePath, target)
          result.affected += 1
          result.files.push(file)
          continue
        }
        try {
          await fsp.rename(file.filePath, target)
        } catch {
          // 跨盘移动：复制后删除源文件
          await fsp.copyFile(file.filePath, target)
          await fsp.unlink(file.filePath)
        }
        const fileName = path.basename(target)
        await this.deps.media.updateFilePath(
          id,
          target,
          fileName,
          path.extname(fileName),
          path.dirname(target)
        )
        await this.deps.history?.add('move', {
          id,
          fromPath: file.filePath,
          toPath: target,
          fromName: file.fileName,
          toName: fileName
        })
        const updated = this.deps.media.get(id)
        if (updated) result.files.push(updated)
        result.affected += 1
      } catch (error) {
        if (result.failed.length < FAILED_LIMIT) {
          result.failed.push({
            path: file.filePath,
            message: error instanceof Error ? error.message : String(error)
          })
        }
      }
    }
    this.deps.log(
      `[media] ${mode === 'move' ? '移动' : '复制'} ${result.affected}/${ids.length} 到 ${targetDir}，失败 ${result.failed.length}`
    )
    return result
  }

  /** 撤销重命名/移动：把文件与库内路径还原到 fromPath */
  async undo(historyId: number): Promise<void> {
    const entry = this.deps.history?.get(historyId)
    if (!entry) throw new Error('历史记录不存在')
    if (entry.undone) throw new Error('该操作已撤销')
    const id = Number(entry.payload.id)
    const fromPath = String(entry.payload.fromPath)
    const toPath = String(entry.payload.toPath)
    const fromName = String(entry.payload.fromName)
    if (!Number.isFinite(id) || !fromPath || !toPath) throw new Error('历史记录不完整')
    if (await exists(fromPath)) throw new Error('原路径已被占用，无法撤销')
    if (!(await exists(toPath))) throw new Error('当前文件不存在，无法撤销')
    await fsp.rename(toPath, fromPath)
    await this.deps.media.updateFilePath(
      id,
      fromPath,
      fromName,
      path.extname(fromName),
      path.dirname(fromPath)
    )
    await this.deps.history?.markUndone(historyId)
    this.deps.log(`[media] 撤销 ${entry.kind} ${toPath} -> ${fromPath}`)
  }
}
