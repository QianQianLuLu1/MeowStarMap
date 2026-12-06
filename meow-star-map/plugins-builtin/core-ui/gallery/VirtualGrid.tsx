import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  DEFAULT_GRID_GAP,
  DEFAULT_MIN_CARD_WIDTH,
  computeGridLayout
} from './grid-layout'

interface VirtualGridProps<T> {
  items: T[]
  minCardWidth?: number
  gap?: number
  overscanRows?: number
  onNearEnd?(): void
  renderItem(item: T, size: number): ReactNode
}

/**
 * 行级虚拟化网格：复用图库共用滚动面（与瀑布流/列表一致的滚动检测），
 * 只挂视口附近的整行卡片，容器高度撑出总行高。
 */
export function VirtualGrid<T>({
  items,
  minCardWidth = DEFAULT_MIN_CARD_WIDTH,
  gap = DEFAULT_GRID_GAP,
  overscanRows = 2,
  onNearEnd,
  renderItem
}: VirtualGridProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const scrollerRef = useRef<HTMLElement | null>(null)
  const frameRef = useRef<number | null>(null)
  const [width, setWidth] = useState(0)
  const [range, setRange] = useState({ startRow: 0, endRow: 0 })

  const layout = useMemo(
    () => computeGridLayout(width || minCardWidth, minCardWidth, gap),
    [width, minCardWidth, gap]
  )
  const rowCount = Math.ceil(items.length / layout.columns)
  const totalHeight = rowCount > 0 ? rowCount * layout.rowHeight - gap : 0

  const layoutRef = useRef({ layout, totalHeight, rowCount })
  layoutRef.current = { layout, totalHeight, rowCount }

  const update = useCallback((): void => {
    const container = containerRef.current
    const scroller = scrollerRef.current
    if (!container || !scroller) return
    const { layout: grid, totalHeight: height, rowCount: rows } = layoutRef.current
    if (rows === 0) {
      setRange((prev) => (prev.startRow === 0 && prev.endRow === 0 ? prev : { startRow: 0, endRow: 0 }))
      return
    }
    const containerRect = container.getBoundingClientRect()
    const scrollerRect = scroller.getBoundingClientRect()
    const top = Math.max(0, scrollerRect.top - containerRect.top)
    const bottom = Math.min(height, scrollerRect.bottom - containerRect.top)
    const startRow = Math.max(0, Math.floor(top / grid.rowHeight) - overscanRows)
    const endRow = Math.min(rows - 1, Math.ceil(bottom / grid.rowHeight) + overscanRows)
    setRange((prev) =>
      prev.startRow === startRow && prev.endRow === endRow
        ? prev
        : { startRow, endRow: Math.max(startRow, endRow) }
    )
  }, [overscanRows])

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
  }, [layout, items.length, update])

  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!sentinel || !onNearEnd) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onNearEnd()
      },
      { rootMargin: '480px 0px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [onNearEnd, items.length === 0])

  const visible: ReactNode[] = []
  for (let row = range.startRow; row <= range.endRow; row += 1) {
    for (let column = 0; column < layout.columns; column += 1) {
      const index = row * layout.columns + column
      const item = items[index]
      if (item === undefined) break
      visible.push(
        <div
          key={(item as { id?: number }).id ?? index}
          className="absolute left-0 top-0 transition-[transform,width,height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
          style={{
            width: layout.cardWidth,
            height: layout.cardWidth,
            transform: `translate3d(${column * (layout.cardWidth + gap)}px, ${
              row * layout.rowHeight
            }px, 0)`
          }}
        >
          {renderItem(item, layout.cardWidth)}
        </div>
      )
    }
  }

  return (
    <>
      <div ref={containerRef} className="relative w-full" style={{ height: totalHeight }}>
        {visible}
      </div>
      <div ref={sentinelRef} className="h-px w-full" aria-hidden />
    </>
  )
}
