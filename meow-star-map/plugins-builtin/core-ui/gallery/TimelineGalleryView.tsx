import { useMemo } from 'react'
import type { GalleryViewProps } from '@shared/plugin-sdk'
import { MediaCard } from './MediaCard'

const SIZE: Record<'sm' | 'md' | 'lg', number> = { sm: 96, md: 128, lg: 176 }

/** 时间线视图：按自然日分组，日期倒序 */
export function TimelineGalleryView({
  files,
  onOpen,
  onToggleFavorite,
  onLoadMore,
  loadingMore,
  density = 'md',
  selection
}: GalleryViewProps) {
  const groups = useMemo(() => {
    const map = new Map<string, typeof files>()
    for (const file of files) {
      const day = file.createdAt.slice(0, 10)
      const list = map.get(day) ?? []
      list.push(file)
      map.set(day, list)
    }
    return [...map.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1))
  }, [files])

  if (files.length === 0) {
    return <p className="p-6 text-center text-xs text-ink-3">没有匹配的媒体。</p>
  }

  const size = SIZE[density]

  return (
    <div className="px-4 pb-4">
      {groups.map(([day, items]) => (
        <section key={day} className="mb-5">
          <h3 className="mb-2 flex items-baseline gap-2 text-xs text-ink-2">
            <span className="font-medium">{day}</span>
            <span className="text-[11px] text-ink-3">{items.length} 项</span>
          </h3>
          <div className="flex flex-wrap gap-2">
            {items.map((file) => (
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
      <div className="text-center">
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
