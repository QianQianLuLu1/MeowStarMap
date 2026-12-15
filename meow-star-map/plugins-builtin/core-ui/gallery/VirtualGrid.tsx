import { useMemo, type ReactNode } from 'react'
import { DEFAULT_GRID_GAP, DEFAULT_MIN_CARD_WIDTH } from './grid-layout'
import { gridLayout } from './gallery-layout'
import { tileStyle, useGalleryWindow } from './use-gallery-window'

interface VirtualGridProps<T> {
  items: T[]
  minCardWidth?: number
  gap?: number
  sharedScroll?: boolean
  onNearEnd?(): void
  renderItem(item: T, size: number): ReactNode
}

/** 画廊共用首页滚动面，回收站在自己的内容区内滚动。 */
export function VirtualGrid<T extends { id: number }>({
  items, minCardWidth = DEFAULT_MIN_CARD_WIDTH, gap = DEFAULT_GRID_GAP,
  sharedScroll = false, onNearEnd, renderItem
}: VirtualGridProps<T>) {
  const build = useMemo(() => gridLayout(items, minCardWidth, gap), [items, minCardWidth, gap])
  const { containerRef, probeRef, sentinelRef, tiles, height, columns } = useGalleryWindow(true, build, onNearEnd)
  const content = (
    <>
      <div
        ref={containerRef}
        data-gallery-columns={columns}
        className="relative w-full [overflow-anchor:none]"
        style={{ height }}
      >
        <span ref={probeRef} aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0" />
        {tiles.map(tile => {
          const item = items[tile.index]
          if (!item || item.id !== tile.id) return null
          return (
            <div
              key={tile.id}
              data-gallery-id={tile.id}
              className="absolute left-0 top-0"
              style={tileStyle(tile)}
            >
              {renderItem(item, tile.backingWidth ?? tile.width)}
            </div>
          )
        })}
      </div>
      <div ref={sentinelRef} className="h-px w-full" aria-hidden />
    </>
  )
  return sharedScroll ? content : (
    <div data-gallery-scroll className="h-full overflow-y-auto">{content}</div>
  )
}
