import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { GalleryViewProps } from '@shared/plugin-sdk'
import { albumLabel } from '@shared/media/album-types'
import { formatDateTime, formatFileSize } from '@shared/media/format'
import { photoUrl, thumbnailUrl } from '@shared/media/media-url'

const ROW_HEIGHT = 64
const OVERSCAN = 600

/** 列表视图：固定行高虚拟化，只挂视口附近的行走（与瀑布流同一套滚动检测） */
export function ListGalleryView({
  files,
  onOpen,
  onToggleFavorite,
  onLoadMore,
  loadingMore,
  selection
}: GalleryViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const scrollerRef = useRef<HTMLElement | null>(null)
  const frameRef = useRef<number | null>(null)
  const [range, setRange] = useState({ start: 0, end: 0 })

  const update = useCallback((): void => {
    const container = containerRef.current
    const scroller = scrollerRef.current
    if (!container || !scroller || files.length === 0) return
    const containerRect = container.getBoundingClientRect()
    const scrollerRect = scroller.getBoundingClientRect()
    const top = Math.max(0, scrollerRect.top - containerRect.top)
    const bottom = Math.min(containerRect.height, scrollerRect.bottom - containerRect.top)
    const start = Math.max(0, Math.floor((top - OVERSCAN) / ROW_HEIGHT))
    const end = Math.min(files.length - 1, Math.ceil((bottom + OVERSCAN) / ROW_HEIGHT))
    setRange((prev) => {
      if (prev.start === start && prev.end === end) return prev
      return { start, end: Math.max(start, end) }
    })
  }, [files.length])

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    const scroller = container.closest('[data-gallery-scroll]') as HTMLElement | null
    scrollerRef.current = scroller
    update()
    if (!scroller) return
    const onScroll = (): void => {
      if (frameRef.current !== null) return
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = null
        update()
      })
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(container)
    observer.observe(scroller)
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      observer.disconnect()
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    }
  }, [update])

  useLayoutEffect(() => {
    update()
  }, [files, update])

  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!sentinel) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onLoadMore()
      },
      { rootMargin: '480px 0px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [onLoadMore, files.length === 0])

  if (files.length === 0) {
    return <p className="p-6 text-center text-xs text-ink-3">没有匹配的媒体。</p>
  }

  const visible: number[] = []
  for (let index = range.start; index <= range.end; index += 1) visible.push(index)

  return (
    <div className="px-4 pb-4">
      <div ref={containerRef} className="relative" style={{ height: files.length * ROW_HEIGHT }}>
        {visible.map((index) => {
          const file = files[index]
          if (!file) return null
          const selected = Boolean(selection?.selectedIds?.includes(file.id))
          return (
            <div
              key={file.id}
              className="absolute inset-x-0"
              style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT }}
            >
              <div
                role="button"
                tabIndex={0}
                onClick={() => (selection?.enabled ? selection.onToggle(file.id) : onOpen(file))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    if (selection?.enabled) selection.onToggle(file.id)
                    else onOpen(file)
                  }
                }}
                className={`flex h-full cursor-pointer items-center gap-3 border-b border-line px-3 transition-colors hover:bg-hover ${
                  selected ? 'bg-accent-soft' : ''
                }`}
              >
                {selection?.enabled && (
                  <input
                    type="checkbox"
                    checked={selected}
                    onClick={(event) => event.stopPropagation()}
                    onChange={() => selection.onToggle(file.id)}
                    aria-label={`选择 ${file.fileName}`}
                  />
                )}
                {file.fileType === 'video' ? (
                  <video
                    src={photoUrl(file.filePath)}
                    muted
                    playsInline
                    preload="metadata"
                    onLoadedMetadata={(event) => {
                      event.currentTarget.currentTime = 0.1
                    }}
                    className="h-12 w-12 shrink-0 rounded-md bg-black object-cover"
                  />
                ) : (
                  <img
                    src={thumbnailUrl(file.filePath, 'low')}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    className="h-12 w-12 shrink-0 rounded-md bg-surface-strong object-cover"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs text-ink">{file.fileName}</p>
                  <p className="mt-0.5 truncate text-[11px] text-ink-3">
                    {albumLabel(file.albumKey)} · {formatDateTime(file.createdAt)} ·{' '}
                    {formatFileSize(file.fileSize)}
                    {file.fileType === 'video' ? ' · 视频' : ''}
                  </p>
                </div>
                <button
                  type="button"
                  aria-pressed={file.isFavorite}
                  onClick={(event) => {
                    event.stopPropagation()
                    onToggleFavorite(file)
                  }}
                  className={`shrink-0 text-sm ${
                    file.isFavorite ? 'text-[var(--favorite)]' : 'text-ink-3 hover:text-ink'
                  }`}
                >
                  {file.isFavorite ? '★' : '☆'}
                </button>
              </div>
            </div>
          )
        })}
      </div>
      <div className="mt-3 text-center">
        <button
          type="button"
          onClick={onLoadMore}
          disabled={loadingMore}
          className="h-8 rounded-md border border-[var(--border-strong)] px-3 text-xs text-ink transition-colors hover:bg-hover disabled:opacity-60"
        >
          {loadingMore ? '加载中…' : '加载更多'}
        </button>
      </div>
      <div ref={sentinelRef} className="h-px w-full" aria-hidden />
    </div>
  )
}
