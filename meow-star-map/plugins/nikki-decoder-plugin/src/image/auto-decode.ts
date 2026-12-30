import { LIMITS } from '../contract'
import type { BackgroundContext, LibraryCursor, LibraryItem } from '../context'
import type { LogFields } from '../log'

export interface AutoDecodeResult {
  ok: boolean
  status: string
  total: number
  processed: number
  failed: number
}

/** 自动解码只覆盖可能有拍照载荷的游戏原图，跳过低清副本、截图与非游戏路径 */
export function selectAutoDecodeItems(items: LibraryItem[]): LibraryItem[] {
  const result: LibraryItem[] = []
  for (const item of items) {
    if (item.fileType !== 'image' || item.deleted === true || item.isMissing === true) continue
    const path = item.filePath.replace(/\\/g, '/')
    if (!/GamePlayPhotos/i.test(path) || /LowQuality|low_s128/i.test(path)) continue
    result.push(item)
  }
  return result
}

export function selectAutoDecodeIds(items: LibraryItem[]): number[] {
  return selectAutoDecodeItems(items).map((item) => item.id)
}

const TASK_LABEL = '解码游戏照片'

export async function runAutoDecode(
  ctx: Pick<BackgroundContext, 'library' | 'notify' | 'task'>,
  decodeMany: (payload: unknown) => Promise<unknown>,
  log: (fields: LogFields) => void,
  isCached?: (item: LibraryItem) => boolean
): Promise<AutoDecodeResult> {
  const started = Date.now()
  if (!ctx.library.list) {
    return { ok: false, status: 'unsupported', total: 0, processed: 0, failed: 0 }
  }
  const items: LibraryItem[] = []
  let cursor: LibraryCursor | undefined
  for (let page = 0; page < 200; page += 1) {
    const result = await ctx.library.list({ limit: 500, ...(cursor ? { cursor } : {}) })
    items.push(...result.items)
    if (!result.nextCursor) break
    cursor = result.nextCursor
  }
  const candidates = selectAutoDecodeItems(items)
  const ids = (isCached ? candidates.filter((item) => !isCached(item)) : candidates).map(
    (item) => item.id
  )
  if (ids.length === 0) {
    log({
      event: 'handler',
      handler: 'auto-decode',
      status: 'ok',
      count: 0,
      elapsedMs: Date.now() - started
    })
    return { ok: true, status: 'ok', total: 0, processed: 0, failed: 0 }
  }
  ctx.notify?.(`开始解码 ${ids.length} 张照片`)
  const total = ids.length
  const report = (update: {
    percent?: number | null
    message?: string | null
    state: 'running' | 'done' | 'error' | 'cancelled'
  }): void => {
    try {
      ctx.task?.report?.({ label: TASK_LABEL, ...update })
    } catch {
      /* 进度上报失败不影响解码 */
    }
  }
  const percentOf = (value: number): number =>
    total === 0 ? 0 : Math.min(100, Math.round((value / total) * 100))
  let processed = 0
  let failed = 0
  report({ percent: 0, message: `0 / ${total}`, state: 'running' })
  try {
    for (let offset = 0; offset < total; offset += LIMITS.maxBatchIds) {
      if (ctx.task?.isCancelled?.() === true) break
      const batch = ids.slice(offset, offset + LIMITS.maxBatchIds)
      const result = (await decodeMany({
        ids: batch,
        includeDetails: false,
        includeExif: false
      })) as {
        summary?: { processed?: unknown; failed?: unknown }
      }
      processed += typeof result.summary?.processed === 'number' ? result.summary.processed : batch.length
      failed += typeof result.summary?.failed === 'number' ? result.summary.failed : 0
      if (ctx.task?.isCancelled?.() === true) break
      report({ percent: percentOf(processed), message: `${processed} / ${total}`, state: 'running' })
    }
  } catch (error) {
    report({ percent: percentOf(processed), message: '解码失败', state: 'error' })
    throw error
  }
  if (ctx.task?.isCancelled?.() === true) {
    log({
      event: 'handler',
      handler: 'auto-decode',
      status: 'cancelled',
      count: processed,
      elapsedMs: Date.now() - started
    })
    report({ percent: percentOf(processed), message: '已取消', state: 'cancelled' })
    return { ok: true, status: 'cancelled', total, processed, failed }
  }
  log({
    event: 'handler',
    handler: 'auto-decode',
    status: failed > 0 ? 'partial' : 'ok',
    count: processed,
    elapsedMs: Date.now() - started
  })
  report({
    percent: 100,
    message: failed > 0 ? `完成，${failed} 项失败` : `已完成 ${processed} 张`,
    state: 'done'
  })
  return { ok: true, status: 'ok', total, processed, failed }
}
