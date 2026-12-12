import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { invoke } from '@shared/plugin-sdk'
import { DetailOverlay } from '@plugins/core-ui/gallery/DetailOverlay'

let currentId: number | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function openMediaDetail(mediaId: number): void {
  currentId = mediaId
  emit()
}

export function closeMediaDetail(): void {
  if (currentId === null) return
  currentId = null
  emit()
}

/** 全局媒体详情预览：插件经 ctx.ui.openMediaDetail 请求，复用图库详情页 UI */
export function MediaDetailHost() {
  const mediaId = useSyncExternalStore(subscribe, () => currentId, () => null)
  const [file, setFile] = useState<MediaFileDto | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (mediaId === null) return
    let cancelled = false
    setError(null)
    invoke('media:get', { id: mediaId })
      .then((result) => {
        if (!cancelled) setFile(result)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [mediaId])

  const patch = useCallback((changes: Partial<MediaFileDto>) => {
    setFile((prev) => (prev ? { ...prev, ...changes } : prev))
  }, [])

  if (mediaId === null) return null
  if (error) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-black/80 text-sm text-white">
        <p>无法打开这张照片：{error}</p>
        <button
          type="button"
          onClick={closeMediaDetail}
          className="rounded-full border border-white/30 px-4 py-1.5 text-xs text-white hover:bg-white/10"
        >
          关闭
        </button>
      </div>
    )
  }
  if (!file || file.id !== mediaId) return null

  return (
    <DetailOverlay
      file={file}
      hasPrev={false}
      hasNext={false}
      onPrev={() => {}}
      onNext={() => {}}
      onClose={closeMediaDetail}
      onPatch={patch}
    />
  )
}
