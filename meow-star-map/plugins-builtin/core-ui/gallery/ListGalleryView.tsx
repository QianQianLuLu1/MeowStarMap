import type { GalleryViewProps } from '@shared/plugin-sdk'
import { albumLabel } from '@shared/media/album-types'
import { formatDateTime, formatFileSize } from '@shared/media/format'
import { photoUrl, thumbnailUrl } from '@shared/media/media-url'

/** 列表视图：一行一张，适合快速看文件名/相册/时间 */
export function ListGalleryView({
  files,
  onOpen,
  onToggleFavorite,
  onLoadMore,
  loadingMore,
  selection
}: GalleryViewProps) {
  if (files.length === 0) {
    return <p className="p-6 text-center text-xs text-ink-3">没有匹配的媒体。</p>
  }

  return (
    <div className="px-4 pb-4">
      <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
        {files.map((file) => {
          const selected = Boolean(selection?.selectedIds?.includes(file.id))
          return (
            <div
              key={file.id}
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
              className={`flex cursor-pointer items-center gap-3 px-3 py-2 transition-colors hover:bg-hover ${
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
    </div>
  )
}
