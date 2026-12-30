import type {
  BackgroundLibraryCount,
  BackgroundLibraryItem,
  BackgroundLibraryListInput,
  BackgroundLibraryListResult
} from './protocol'
import type { PluginLibraryService } from './library-service'
import type { MediaRepository } from '../../database/repositories/media-repository'
import type { MediaFileService, TransferResult } from '../../media/file-operations'
import type { MediaLifecycleService } from '../../media/media-lifecycle'
import type {
  MediaFileDto,
  PermanentDeleteResult
} from '../../../shared/contracts/domains/media'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ThumbnailQuality, ThumbnailService } from '../../media/thumbnail-service'

export interface PluginMediaServiceDeps {
  library: PluginLibraryService
  media: MediaRepository
  files: MediaFileService
  lifecycle: MediaLifecycleService
  thumbnails: ThumbnailService
  /** 让宿主 UI 刷新（由调用方广播 media:updated） */
  onChanged(reason: string): void
}

const THUMBNAIL_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp'
}

function thumbnailContentType(filePath: string): string {
  return THUMBNAIL_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}

/**
 * hybrid 插件可复用的媒体库 wrapper。
 * 只编排宿主已有服务；权限校验在后台 RPC 层完成，插件不直接接触数据库或文件路径实现。
 */
export class PluginMediaService {
  constructor(private readonly deps: PluginMediaServiceDeps) {}

  list(input?: BackgroundLibraryListInput): BackgroundLibraryListResult {
    return this.deps.library.list(input)
  }

  get(id: number): BackgroundLibraryItem | null {
    return this.deps.library.get(id)
  }

  getMany(ids: number[]): BackgroundLibraryItem[] {
    return this.deps.library.getMany(ids)
  }

  count(): BackgroundLibraryCount {
    return this.deps.library.count()
  }

  async thumbnail(
    mediaId: number,
    quality: ThumbnailQuality = 'standard'
  ): Promise<{ filePath: string; contentType: string }> {
    const item = this.deps.library.get(mediaId)
    if (!item) throw new Error(`媒体不存在：${mediaId}`)
    // 第一层：媒体库已有的原生缩略图（低清/标准档）；高清档仍走生成缓存
    if (quality !== 'high' && item.thumbnail) {
      try {
        const stats = await fs.stat(item.thumbnail)
        if (stats.isFile()) {
          return {
            filePath: item.thumbnail,
            contentType: thumbnailContentType(item.thumbnail)
          }
        }
      } catch {
        // 原生缩略图缺失时继续走缓存/生成
      }
    }
    // 第二层：ThumbnailService 的内存映射 + 磁盘 hash 缓存；两层都未命中才生成
    const filePath = await this.deps.thumbnails.getThumbnail(item.filePath, quality)
    return { filePath, contentType: thumbnailContentType(filePath) }
  }

  async trash(ids: number[]): Promise<number> {
    const affected = await this.deps.media.trash(ids)
    this.deps.onChanged('trash')
    return affected
  }

  async restore(ids: number[]): Promise<number> {
    const affected = await this.deps.media.restore(ids)
    this.deps.onChanged('restore')
    return affected
  }

  async rename(id: number, fileName: string): Promise<{ file: MediaFileDto }> {
    const result = await this.deps.files.rename(id, fileName)
    this.deps.onChanged('rename')
    return result
  }

  async transfer(
    ids: number[],
    mode: 'copy' | 'move',
    targetDir: string
  ): Promise<TransferResult> {
    const result = await this.deps.files.transfer(ids, mode, targetDir)
    this.deps.onChanged(mode === 'move' ? 'move' : 'copy')
    return result
  }

  async permanentDelete(
    ids: number[],
    skipSystemTrash: boolean
  ): Promise<PermanentDeleteResult> {
    const result = await this.deps.lifecycle.permanentDelete(ids, { skipSystemTrash })
    this.deps.onChanged('permanent-delete')
    return result
  }

  async emptyTrash(skipSystemTrash: boolean): Promise<PermanentDeleteResult> {
    const result = await this.deps.lifecycle.emptyTrash({ skipSystemTrash })
    this.deps.onChanged('permanent-delete')
    return result
  }
}
