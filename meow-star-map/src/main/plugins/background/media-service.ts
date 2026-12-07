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

export interface PluginMediaServiceDeps {
  library: PluginLibraryService
  media: MediaRepository
  files: MediaFileService
  lifecycle: MediaLifecycleService
  /** 让宿主 UI 刷新（由调用方广播 media:updated） */
  onChanged(reason: string): void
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

  count(): BackgroundLibraryCount {
    return this.deps.library.count()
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
