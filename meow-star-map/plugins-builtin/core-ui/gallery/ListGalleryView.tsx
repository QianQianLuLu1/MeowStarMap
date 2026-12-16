// @core-change: 让列表收藏反馈与卡片一致，并在筛选无结果时提示用户。
import { memo, useMemo } from 'react'
import { useGalleryViews } from '@shared/plugin-ui/contexts'
import { gridLayout } from './gallery-layout'
import { tileStyle, useGalleryWindow } from './use-gallery-window'
import type { GalleryViewProps } from '@shared/plugin-sdk'
import { albumLabel } from '@shared/media/album-types'
import { formatDateTime, formatFileSize } from '@shared/media/format'
import { IconStar } from '@shared/plugin-ui/icons'
import { MediaThumbnail } from './MediaCard'
import { selectedIds, type GalleryTileProps } from './GalleryTile'
import { Checkbox } from '../components/ui'

const ROW_HEIGHT = 64

const ListRow = memo(function ListRow({
  file, onOpen, onToggle, onToggleFavorite, selected
}: GalleryTileProps) {
  return (
    <div
      role="button"
      data-msm-ui="control"
      aria-pressed={onToggle ? selected : undefined}
      tabIndex={0}
      onClick={() => (onToggle ? onToggle(file.id) : onOpen(file))}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          if (onToggle) onToggle(file.id)
          else onOpen(file)
        }
      }}
      className={`flex h-full cursor-pointer items-center gap-3 border-b border-line px-3 transition-colors hover:bg-hover ${
        selected ? 'bg-accent-soft' : ''
      }`}
    >
      {onToggle && (
        <Checkbox
          checked={selected}
          onChange={() => onToggle(file.id)}
          aria-label={`选择 ${file.fileName}`}
        />
      )}
      <span data-gallery-photo="" data-gallery-id={file.id} className="mt-px block h-12 w-12 shrink-0 origin-top-left">
        <MediaThumbnail key={file.filePath} file={file} quality="low" />
      </span>
      <div data-gallery-info="" className="flex min-w-0 flex-1 items-center gap-3">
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
          title={file.isFavorite ? '取消收藏' : '收藏'}
          aria-pressed={file.isFavorite}
          data-msm-star=""
          onClick={(event) => {
            event.stopPropagation()
            onToggleFavorite(file)
          }}
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors ${
            file.isFavorite ? 'text-[var(--favorite)]' : 'text-ink-3 hover:text-ink'
          }`}
        >
          <IconStar size={15} fill={file.isFavorite ? 'currentColor' : 'none'} />
        </button>
      </div>
    </div>
  )
})

/** 固定行高，只挂载视口附近的行。 */
export function ListGalleryView({
  files,
  onOpen,
  onToggleFavorite,
  onLoadMore,
  loadingMore,
  selection
}: GalleryViewProps) {
  const active = useGalleryViews().activeViewId === 'list'
  const build = useMemo(() => gridLayout(active ? files : [], 1, 0, ROW_HEIGHT), [active, files])
  const { containerRef, probeRef, sentinelRef, tiles, height } = useGalleryWindow(
    active && files.length > 0, build, onLoadMore, undefined, 'list', selection?.enabled
  )
  if (!active) return null
  const selected = selectedIds(selection)
  if (files.length === 0) {
    return <p role="status" className="msm-empty p-6 text-center text-xs text-ink-3">没有匹配的媒体。</p>
  }

  return (
    <div className="px-4 py-2">
      <div ref={containerRef} data-gallery-columns={1} className="relative [overflow-anchor:none]" style={{ height }}>
        <span ref={probeRef} aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0" />
        {tiles.map(tile => {
          const file = files[tile.index]
          if (!file || file.id !== tile.id) return null
          return (
            <div
              key={file.id}
              data-gallery-row=""
              className="absolute left-0 -top-2"
              style={tileStyle(tile)}
            >
              <ListRow
                file={file}
                selected={selected?.has(file.id) ?? false}
                onToggle={selected && selection?.onToggle}
                onOpen={onOpen}
                onToggleFavorite={onToggleFavorite}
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
