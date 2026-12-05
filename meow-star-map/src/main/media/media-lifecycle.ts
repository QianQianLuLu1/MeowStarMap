import type { PermanentDeleteResult } from '../../shared/contracts/domains/media'
import { resolveGamePhotoVariantPaths } from '../../shared/media/path-classifier'
import type {
  MediaDeletionRow,
  MediaRepository
} from '../database/repositories/media-repository'
import { FileRemover } from './file-trash'

/** 失败明细最多回传条数，超出部分只报总数，避免大目录刷屏 */
const FAILED_DETAIL_LIMIT = 200

interface PendingRemoval {
  filePath: string
  /** 该路径对应的库记录；同图副本可能未单独入库，此时为 null */
  owner: MediaDeletionRow | null
  kind: 'media' | 'variant'
}

export interface MediaLifecycleDeps {
  media: MediaRepository
  /** 移入系统回收站（electron `shell.trashItem`）；抛错即视为失败 */
  trashToSystem(filePath: string): Promise<void>
  /** 清理该源文件对应的缓存缩略图（按内容 hash 命名，须在文件移走前调用） */
  purgeThumbnail(filePath: string): Promise<void>
  log: (message: string) => void
}

function emptyResult(): PermanentDeleteResult {
  return {
    recordsDeleted: 0,
    filesRemoved: 0,
    filesMissing: 0,
    variantsRemoved: 0,
    variantsKept: 0,
    recordsKeptInTrash: 0,
    failedCount: 0,
    failed: [],
    aborted: false
  }
}

function lowercasePath(filePath: string): string {
  return filePath.toLowerCase()
}

/**
 * 媒体删除生命周期：软删除（回收站）由仓储负责，本服务负责**彻底删除**的文件面。
 *
 * 与旧版的差异（审计结论）：
 * - 同图衍生副本（原生 LQ / `X6Game\ScreenShot` 同名截图）随原图一并**移入系统回收站**，
 *   不再直接 `unlink`——界面对用户承诺「文件先移至系统回收站」，副本同样适用。
 * - 副本若已被用户单独放进回收站（`delete_origin='user'`），**保留其文件与记录不动**：
 *   用户既然把它单独留在回收站，就不该在被删原图时被连带销毁。
 * - 整批一次调用、一次事务式收尾，不再逐项 IPC。
 */
export class MediaLifecycleService {
  constructor(private readonly deps: MediaLifecycleDeps) {}

  /** 清空回收站：只处理用户主动删除的条目，移除导入源触发的整批软删不在其中 */
  emptyTrash(opts: { skipSystemTrash: boolean }): Promise<PermanentDeleteResult> {
    return this.permanentDelete(this.deps.media.listTrashIds(), opts)
  }

  async permanentDelete(
    ids: number[],
    opts: { skipSystemTrash: boolean }
  ): Promise<PermanentDeleteResult> {
    const rows = this.deps.media.listByIds(ids)
    if (rows.length === 0) return emptyResult()

    // 幂等标记：先让记录进入回收站，再动文件。中途失败时条目可见、可重试，
    // 不会出现「文件没了、库里也没了」的无痕删除。
    await this.deps.media.markSoftDeletedForPermanentDelete(rows.map((row) => row.id))

    const result = emptyResult()
    const pending = this.collectRemovals(rows, result)
    const remover = new FileRemover({
      trashToSystem: this.deps.trashToSystem,
      skipSystemTrash: opts.skipSystemTrash
    })
    const rowIdsToRemove: number[] = []
    const failedVariantIds: number[] = []

    for (const item of pending) {
      if (remover.aborted) {
        result.aborted = true
        break
      }
      await this.deps.purgeThumbnail(item.filePath).catch(() => {})
      const removal = await remover.remove(item.filePath)

      if (removal.status === 'removed') {
        result.filesRemoved += 1
        if (item.kind === 'variant') result.variantsRemoved += 1
        if (item.owner) rowIdsToRemove.push(item.owner.id)
        continue
      }
      if (removal.status === 'missing') {
        // 未入库的衍生路径只是候选，缺失不代表真的存在过文件，不计入统计
        if (item.owner) {
          result.filesMissing += 1
          rowIdsToRemove.push(item.owner.id)
        }
        continue
      }
      result.failedCount += 1
      if (result.failed.length < FAILED_DETAIL_LIMIT) {
        result.failed.push({ path: item.filePath, message: removal.message ?? '未知错误' })
      }
      result.recordsKeptInTrash += 1
      // 移入系统回收站失败：原图保持软删（已在回收站），副本标记进回收站，均可重试
      if (item.kind === 'variant' && item.owner) failedVariantIds.push(item.owner.id)
    }

    if (failedVariantIds.length > 0) await this.deps.media.trash(failedVariantIds)
    if (rowIdsToRemove.length > 0) await this.deps.media.hardDelete(rowIdsToRemove)

    result.recordsDeleted = rowIdsToRemove.length
    this.deps.log(
      `[media] 彻底删除 请求=${rows.length} 记录删除=${result.recordsDeleted} ` +
        `文件移除=${result.filesRemoved} 缺失=${result.filesMissing} ` +
        `副本连带=${result.variantsRemoved} 副本保留=${result.variantsKept} ` +
        `失败=${result.failedCount}${result.aborted ? '（已熔断中止）' : ''}`
    )
    return result
  }

  /** 展开本批文件与同图衍生副本；副本归属已有记录时按其软删状态决定是否处理 */
  private collectRemovals(rows: MediaDeletionRow[], result: PermanentDeleteResult): PendingRemoval[] {
    const pending: PendingRemoval[] = rows.map((row) => ({
      filePath: row.filePath,
      owner: row,
      kind: 'media' as const
    }))

    const batchPaths = new Set(rows.map((row) => lowercasePath(row.filePath)))
    const variantPaths: string[] = []
    const seen = new Set<string>()
    for (const row of rows) {
      for (const variantPath of resolveGamePhotoVariantPaths(row.filePath)) {
        const key = lowercasePath(variantPath)
        if (batchPaths.has(key) || seen.has(key)) continue
        seen.add(key)
        variantPaths.push(variantPath)
      }
    }
    if (variantPaths.length === 0) return pending

    const ownersByPath = new Map(
      this.deps.media.listByPaths(variantPaths).map((row) => [lowercasePath(row.filePath), row])
    )
    for (const variantPath of variantPaths) {
      const owner = ownersByPath.get(lowercasePath(variantPath)) ?? null
      if (owner?.isDeleted && owner.deleteOrigin === 'user') {
        result.variantsKept += 1
        continue
      }
      pending.push({ filePath: variantPath, owner, kind: 'variant' })
    }
    return pending
  }
}
