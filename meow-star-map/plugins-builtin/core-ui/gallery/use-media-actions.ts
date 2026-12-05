import { useCallback, useState } from 'react'
import type { PermanentDeleteResult } from '@shared/contracts/domains/media'
import { invoke } from '@shared/plugin-sdk'

export interface PermanentDeleteOptions {
  /** 跳过系统回收站直接删除：可移动磁盘/网络盘 trashItem 必然失败时的出路 */
  skipSystemTrash?: boolean
}

export interface MediaActions {
  busy: boolean
  error: string | null
  lastResult: PermanentDeleteResult | null
  /** 上一次彻底删除是否走了「跳过系统回收站」，界面据此解释文件去向 */
  lastSkipSystemTrash: boolean
  trash(ids: number[]): Promise<number>
  restore(ids: number[]): Promise<number>
  setCategory(id: number, categoryId: number | null): Promise<boolean>
  setFavorite(ids: number[], favorite: boolean): Promise<boolean>
  permanentDelete(ids: number[], options?: PermanentDeleteOptions): Promise<void>
  emptyTrash(options?: PermanentDeleteOptions): Promise<void>
  clearResult(): void
  clearError(): void
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 删除相关动作的共享封装：回收站页与图库详情复用同一套错误/结果状态口径，
 * 界面文案（含「保留在回收站待重试」这类半成品结果）只在这里解释一次。
 */
export function useMediaActions(): MediaActions {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastResult, setLastResult] = useState<PermanentDeleteResult | null>(null)
  const [lastSkipSystemTrash, setLastSkipSystemTrash] = useState(false)

  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | null> => {
    setBusy(true)
    setError(null)
    try {
      return await action()
    } catch (err: unknown) {
      setError(messageOf(err))
      return null
    } finally {
      setBusy(false)
    }
  }, [])

  const trash = useCallback(
    async (ids: number[]) => (await run(() => invoke('media:trash', { ids })))?.affected ?? 0,
    [run]
  )

  const restore = useCallback(
    async (ids: number[]) => (await run(() => invoke('media:restore', { ids })))?.affected ?? 0,
    [run]
  )

  const setCategory = useCallback(
    async (id: number, categoryId: number | null) =>
      (await run(() => invoke('media:set-category', { id, categoryId }))) !== null,
    [run]
  )

  /** 批量收藏：逐条走单条通道，任一条失败即整体报错，由界面回滚 */
  const setFavorite = useCallback(
    async (ids: number[], favorite: boolean) => {
      const result = await run(async () => {
        for (const id of ids) {
          await invoke('media:set-favorite', { id, favorite })
        }
        return true
      })
      return result === true
    },
    [run]
  )

  const permanentDelete = useCallback(
    async (ids: number[], options?: PermanentDeleteOptions) => {
      const skipSystemTrash = options?.skipSystemTrash ?? false
      const result = await run(() =>
        invoke('media:permanent-delete', { ids, skipSystemTrash })
      )
      if (result) {
        setLastSkipSystemTrash(skipSystemTrash)
        setLastResult(result)
      }
    },
    [run]
  )

  const emptyTrash = useCallback(
    async (options?: PermanentDeleteOptions) => {
      const skipSystemTrash = options?.skipSystemTrash ?? false
      const result = await run(() =>
        invoke('media:empty-trash', { skipSystemTrash })
      )
      if (result) {
        setLastSkipSystemTrash(skipSystemTrash)
        setLastResult(result)
      }
    },
    [run]
  )

  const clearResult = useCallback(() => setLastResult(null), [])

  return {
    busy,
    error,
    lastResult,
    lastSkipSystemTrash,
    trash,
    restore,
    setCategory,
    setFavorite,
    permanentDelete,
    emptyTrash,
    clearResult,
    clearError: () => setError(null)
  }
}

/** 彻底删除结果的界面文案 */
export function describePermanentDelete(
  result: PermanentDeleteResult,
  opts?: { skipSystemTrash?: boolean }
): string {
  const removedText = opts?.skipSystemTrash ? '个文件已直接删除' : '个文件移入系统回收站'
  const parts = [`已删除 ${result.recordsDeleted} 条记录 · ${result.filesRemoved} ${removedText}`]
  if (result.filesMissing > 0) parts.push(`${result.filesMissing} 个文件本已不存在`)
  if (result.variantsRemoved > 0) parts.push(`连带清理 ${result.variantsRemoved} 个同图副本`)
  if (result.variantsKept > 0) parts.push(`${result.variantsKept} 个副本留在回收站未动`)
  if (result.failedCount > 0) {
    parts.push(
      `${result.failedCount} 项移入系统回收站失败，已保留在应用回收站${result.aborted ? '（连续失败过多，本轮已中止）' : ''}`
    )
  }
  return parts.join(' · ')
}
