// @core-change: 时间线筛选后没有匹配项时同步显示并播报空状态。
import { useMemo } from 'react'
import type { GalleryViewProps } from '@shared/plugin-sdk'
import { useGalleryViews } from '@shared/plugin-ui/contexts'
import { GalleryTile, selectedIds } from './GalleryTile'
import { timelineLayout } from './gallery-layout'
import { tileStyle, useGalleryWindow } from './use-gallery-window'

const SIZE: Record<'sm' | 'md' | 'lg', number> = { sm: 96, md: 128, lg: 176 }

/** 同一天也可能有上万张照片，日期分组内仍按可见行裁剪。 */
export function TimelineGalleryView({
  files, onOpen, onToggleFavorite, onLoadMore, loadingMore, density = 'md', selection
}: GalleryViewProps) {
  const active = useGalleryViews().activeViewId === 'timeline'
  const size = SIZE[density]
  const build = useMemo(() => timelineLayout(active ? files : [], size), [active, files, size])
  const { containerRef, probeRef, sentinelRef, tiles, height, columns } = useGalleryWindow(
    active && files.length > 0, build, onLoadMore, density, 'timeline'
  )

  if (!active) return null
  const selected = selectedIds(selection)
  if (!files.length) {
    return <p role="status" className="msm-empty p-6 text-center text-xs text-ink-3">没有匹配的媒体。</p>
  }
  return (
    <div className="px-4 pb-4">
      <div
        ref={containerRef}
        data-gallery-columns={columns}
        className="relative w-full [overflow-anchor:none]"
        style={{ height }}
      >
        <span ref={probeRef} aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0" />
        {tiles.map(tile => {
          const file = files[tile.index]
          if (!file || file.id !== tile.id) return null
          return (
            <div
              key={tile.id}
              data-gallery-id={tile.id}
              className="absolute left-0 top-0"
              style={tileStyle(tile)}
            >
              {tile.day && (
                <h3 className="absolute -top-6 left-0 flex items-baseline gap-2 whitespace-nowrap text-xs text-ink-2">
                  <span className="font-medium">{tile.day}</span>
                  <span className="text-[11px] text-ink-3">{tile.count} 项</span>
                </h3>
              )}
              <GalleryTile
                file={file}
                size={tile.width}
                selected={selected?.has(file.id) ?? false}
                onOpen={onOpen}
                onToggleFavorite={onToggleFavorite}
                onToggle={selected && selection?.onToggle}
              />
            </div>
          )
        })}
      </div>
      <div className="mt-3 text-center">
        <button
          type="button"
          onClick={onLoadMore}
          disabled={loadingMore}
          aria-busy={loadingMore}
          className="h-8 rounded-md border border-[var(--border-strong)] px-3 text-xs text-ink transition-colors hover:bg-hover disabled:opacity-60"
        >
          {loadingMore ? '加载中…' : '加载更多'}
        </button>
      </div>
      <div ref={sentinelRef} className="h-px w-full" aria-hidden />
    </div>
  )
}
