import { useEffect, useRef, useState, type ReactNode } from 'react'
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

interface Viewport {
  width: number
  height: number
  scrollTop: number
}

const INITIAL_VIEWPORT: Viewport = { width: 0, height: 0, scrollTop: 0 }

/**
 * 行级虚拟化网格：只渲染可视行（含上下 overscan），卡片绝对定位。
 * 高度固定为正方形卡片，行高 = 卡片边长 + 间距。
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
  const [viewport, setViewport] = useState<Viewport>(INITIAL_VIEWPORT)
  const frameRef = useRef<number | null>(null)

  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (!rect) return
      setViewport((prev) => ({
        ...prev,
        width: rect.width,
        height: rect.height,
        scrollTop: element.scrollTop
      }))
    })
    observer.observe(element)
    setViewport({
      width: element.clientWidth,
      height: element.clientHeight,
      scrollTop: element.scrollTop
    })
    return () => observer.disconnect()
  }, [])

  useEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    },
    []
  )

  const handleScroll = (): void => {
    if (frameRef.current !== null) return
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null
      const element = containerRef.current
      if (!element) return
      setViewport((prev) =>
        prev.scrollTop === element.scrollTop ? prev : { ...prev, scrollTop: element.scrollTop }
      )
    })
  }

  const layout = computeGridLayout(viewport.width || minCardWidth, minCardWidth, gap)
  const rows = Math.ceil(items.length / layout.columns)
  const totalHeight = rows > 0 ? rows * layout.rowHeight - gap : 0

  const firstRow = Math.max(0, Math.floor(viewport.scrollTop / layout.rowHeight) - overscanRows)
  const lastRow = Math.min(
    rows - 1,
    Math.floor((viewport.scrollTop + viewport.height) / layout.rowHeight) + overscanRows
  )
  const startIndex = firstRow * layout.columns
  const endIndex = Math.min(items.length - 1, (lastRow + 1) * layout.columns - 1)

  useEffect(() => {
    if (!onNearEnd || rows === 0) return
    if (viewport.scrollTop + viewport.height >= totalHeight - 800) onNearEnd()
  }, [onNearEnd, viewport.scrollTop, viewport.height, totalHeight, rows])

  const visible: ReactNode[] = []
  for (let index = startIndex; index <= endIndex; index += 1) {
    const item = items[index]
    if (item === undefined) continue
    const row = Math.floor(index / layout.columns)
    const column = index % layout.columns
    visible.push(
      <div
        key={(item as { id?: number }).id ?? index}
        className="absolute left-0 top-0 transition-[transform,width,height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
        style={{
          width: layout.cardWidth,
          height: layout.cardWidth,
          transform: `translate3d(${column * (layout.cardWidth + gap)}px, ${row * layout.rowHeight}px, 0)`
        }}
      >
        {renderItem(item, layout.cardWidth)}
      </div>
    )
  }

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      className="h-full overflow-y-auto overflow-x-hidden"
    >
      <div className="relative w-full" style={{ height: Math.max(totalHeight, viewport.height) }}>
        {visible}
      </div>
    </div>
  )
}
