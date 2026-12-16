// @core-change: 瀑布流为空时在原有区域淡入提示，避免空状态改变布局。
import { useCallback, useMemo, useRef, useState, useLayoutEffect } from 'react'
import { cancelFrame, frame } from 'motion'
import type { GalleryViewProps } from '@shared/plugin-sdk'
import { useGalleryViews } from '@shared/plugin-ui/contexts'
import { IconScan } from '@shared/plugin-ui/icons'
import { GalleryTile, selectedIds } from './GalleryTile'
import { masonryCache } from './gallery-layout'
import { tileStyle, useGalleryWindow } from './use-gallery-window'

export function MasonryGalleryView({
  files, onOpen, onToggleFavorite, onLoadMore, loadingMore, density = 'md', selection
}: GalleryViewProps) {
  const active = useGalleryViews().activeViewId === 'waterfall'
  const [ratios, setRatios] = useState(() => new Map<number, number>())
  const known = useRef(ratios)
  useLayoutEffect(() => { known.current = ratios }, [ratios])
  const pending = useRef(new Map<number, number>())
  const flush = useMemo(() => () => {
    const updates = pending.current
    pending.current = new Map()
    setRatios(prev => {
      const next = new Map(prev)
      for (const [key, value] of updates) next.set(key, value)
      return next
    })
  }, [])
  useLayoutEffect(() => () => {
    cancelFrame(flush)
    pending.current.clear()
  }, [active, flush])

  const onRatio = useCallback((id: number, ratio: number) => {
    if (known.current.get(id) === ratio) return
    pending.current.set(id, ratio)
    frame.update(flush)
  }, [flush])

  const cache = useMemo(masonryCache, [])
  const build = useMemo(() => cache(files, ratios, density), [cache, files, ratios, density])
  const { containerRef, probeRef, sentinelRef, tiles, height, columns } = useGalleryWindow(
    active && files.length > 0, build, onLoadMore, density, 'masonry'
  )

  if (!active) return null
  const selected = selectedIds(selection)
  if (!files.length) {
    return (
      <div role="status" className="msm-empty flex h-full min-h-60 flex-col items-center justify-center gap-3 text-ink-3">
        <IconScan size={40} />
        <p className="text-sm">图库为空</p>
        <p className="text-xs">点击上方「扫描」从游戏目录导入照片与视频</p>
      </div>
    )
  }

  return (
    <>
      <div
        ref={containerRef}
        data-gallery-columns={columns}
        className="relative w-full overflow-x-clip [overflow-anchor:none]"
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
              <GalleryTile
                file={file}
                size="fill"
                onOpen={onOpen}
                onToggleFavorite={onToggleFavorite}
                selected={selected?.has(file.id) ?? false}
                onToggle={selected && selection?.onToggle}
                onRatio={onRatio}
              />
            </div>
          )
        })}
      </div>
      <div ref={sentinelRef} className="h-8" />
      <div role="status" className="h-10 py-3 text-center text-xs text-ink-3">
        {loadingMore && <span data-msm-motion="feedback" className="msm-feedback">加载更多…</span>}
      </div>
    </>
  )
}
