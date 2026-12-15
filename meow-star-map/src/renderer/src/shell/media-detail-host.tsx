import { useCallback, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { invoke } from '@shared/plugin-sdk'
import { MotionPresence } from '@plugins/core-ui/motion'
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

  useLayoutEffect(() => {
    setError(null)
    if (mediaId === null) {
      setFile(null)
      return
    }
    let cancelled = false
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
    setFile((prev) => (prev && prev.id === mediaId ? { ...prev, ...changes } : prev))
  }, [mediaId])

  return (
    <MotionPresence>
      {mediaId !== null && (
        file && !error ? (
          <DetailOverlay
            file={file}
            pending={file.id !== mediaId}
            hasPrev={false}
            hasNext={false}
            onPrev={() => {}}
            onNext={() => {}}
            onClose={closeMediaDetail}
            onPatch={patch}
          />
        ) : (
          <DetailOverlay file={null} error={error} onClose={closeMediaDetail} />
        )
      )}
    </MotionPresence>
  )
}
