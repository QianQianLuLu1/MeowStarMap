import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { GalleryViewProps } from '@shared/plugin-sdk'
import { MediaCard } from './MediaCard'

const SIZE: Record<'sm' | 'md' | 'lg', number> = { sm: 96, md: 128, lg: 176 }
const GAP = 8
const OVERSCAN = 600

interface DayGroup {
  day: string
  items: GalleryViewProps['files']
}

interface PlacedGroup extends DayGroup {
  top: number
  height: number
  columns: number
}

/** 时间线视图：按自然日分组，组级虚拟化（只挂视口附近的日期分组） */
export function TimelineGalleryView({
  files,
  onOpen,
  onToggleFavorite,
  onLoadMore,
  loadingMore,
  density = 'md',
  selection
}: GalleryViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const scrollerRef = useRef<HTMLElement | null>(null)
  const frameRef = useRef<number | null>(null)
  const [width, setWidth] = useState(0)
  const [range, setRange] = useState({ start: 0, end: 0 })

  const groups = useMemo<DayGroup[]>(() => {
    const map = new Map<string, GalleryViewProps['files']>()
    for (const file of files) {
      const day = file.createdAt.slice(0, 10)
      const list = map.get(day) ?? []
      list.push(file)
      map.set(day, list)
    }
    return [...map.entries()]
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .map(([day, items]) => ({ day, items }))
  }, [files])

  const layout = useMemo(() => {
    const size = SIZE[density]
    const usable = Math.max(size, width)
    const columns = Math.max(1, Math.floor((usable + GAP) / (size + GAP)))
    let top = 0
    const placed: PlacedGroup[] = groups.map((group) => {
      const rows = Math.ceil(group.items.length / columns)
      const height = 24 + rows * size + Math.max(0, rows - 1) * GAP + 20
      const item: PlacedGroup = { ...group, top, height, columns }
      top += height
      return item
    })
    return { placed, height: Math.max(0, top - 20) }
  }, [groups, density, width])

  const layoutRef = useRef(layout)
  layoutRef.current = layout

  const update = useCallback((): void => {
    const container = containerRef.current
    const scroller = scrollerRef.current
    if (!container || !scroller) return
    const { placed } = layoutRef.current
    if (placed.length === 0) {
      setRange((prev) => (prev.start === 0 && prev.end === 0 ? prev : { start: 0, end: 0 }))
      return
    }
    const containerRect = container.getBoundingClientRect()
    const scrollerRect = scroller.getBoundingClientRect()
    const top = Math.max(0, scrollerRect.top - containerRect.top) - OVERSCAN
    const bottom = scrollerRect.bottom - containerRect.top + OVERSCAN

    let start = 0
    let lo = 0
    let hi = placed.length - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const group = placed[mid]
      if (!group) break
      if (group.top + group.height < top) lo = mid + 1
      else {
        start = mid
        hi = mid - 1
      }
    }
    let end = placed.length - 1
    for (let index = start; index < placed.length; index += 1) {
      const group = placed[index]
      if (!group) break
      if (group.top > bottom) {
        end = Math.max(start, index - 1)
        break
      }
    }
    setRange((prev) =>
      prev.start === start && prev.end === end ? prev : { start, end }
    )
  }, [])

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    setWidth(container.clientWidth)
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
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) setWidth(rect.width)
      update()
    })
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
  }, [layout, update])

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

  const size = SIZE[density]
  const visible = layout.placed.slice(range.start, range.end + 1)

  return (
    <div className="px-4 pb-4">
      <div
        ref={containerRef}
        className="relative"
        style={{ height: Math.max(layout.height, 1) }}
      >
        {visible.map((group) => (
          <section
            key={group.day}
            className="absolute inset-x-0"
            style={{ top: group.top, height: group.height }}
          >
            <h3 className="mb-2 flex items-baseline gap-2 text-xs text-ink-2">
              <span className="font-medium">{group.day}</span>
              <span className="text-[11px] text-ink-3">{group.items.length} 项</span>
            </h3>
            <div className="flex flex-wrap gap-2">
              {group.items.map((file) => (
                <MediaCard
                  key={file.id}
                  file={file}
                  size={size}
                  selectable={Boolean(selection?.enabled)}
                  selected={Boolean(selection?.selectedIds?.includes(file.id))}
                  onOpen={() => onOpen(file)}
                  onToggleFavorite={() => onToggleFavorite(file)}
                  onToggleSelect={() => selection?.onToggle(file.id)}
                />
              ))}
            </div>
          </section>
        ))}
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
