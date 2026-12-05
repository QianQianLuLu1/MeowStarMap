import { useEffect, useRef, useState } from 'react'
import type { GalleryDensity, GalleryViewProps } from '@shared/plugin-sdk'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { thumbnailUrl } from '@shared/media/media-url'
import {
  IconCheck,
  IconImagePlaceholder,
  IconScan,
  IconStar
} from '@shared/plugin-ui/icons'

function boundedRatio(width: number, height: number): number {
  return Math.min(1.7, Math.max(0.6, width / height))
}

function fileRatio(file: MediaFileDto): number | null {
  return file.width && file.height ? boundedRatio(file.width, file.height) : null
}

function MasonryCard({
  file,
  selectable,
  selected,
  onOpen,
  onToggleFavorite,
  onToggleSelect
}: {
  file: MediaFileDto
  selectable: boolean
  selected: boolean
  onOpen(): void
  onToggleFavorite(): void
  onToggleSelect(): void
}) {
  const [failed, setFailed] = useState(false)
  // 元数据缺失时先用占位比例，图片加载后换成真实比例，避免整页看起来像等高网格
  const [ratio, setRatio] = useState<number>(() => fileRatio(file) ?? 1)

  return (
    <button
      type="button"
      onClick={selectable ? onToggleSelect : onOpen}
      title={file.fileName}
      className={`group relative mb-3 block w-full break-inside-avoid overflow-hidden rounded-2xl bg-surface-strong text-left shadow-xs ring-1 ring-black/[0.04] transition-shadow duration-normal hover:shadow-lg ${
        selected ? 'ring-2 ring-accent' : ''
      }`}
      style={{ aspectRatio: ratio }}
    >
      {failed ? (
        <span className="flex h-full w-full items-center justify-center text-ink-3">
          <IconImagePlaceholder size={36} />
        </span>
      ) : (
        <img
          src={thumbnailUrl(file.filePath, 'high')}
          alt={file.fileName}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={(event) => {
            if (fileRatio(file) !== null) return
            const { naturalWidth, naturalHeight } = event.currentTarget
            if (naturalWidth > 0 && naturalHeight > 0) {
              setRatio(boundedRatio(naturalWidth, naturalHeight))
            }
          }}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition-transform duration-slow ease-out group-hover:scale-[1.03]"
        />
      )}

      <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-0 transition-opacity duration-normal group-hover:opacity-100" />

      {file.fileType === 'video' && (
        <span className="absolute left-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[10px] text-white backdrop-blur-sm">
          视频
        </span>
      )}

      {selectable ? (
        <span
          aria-hidden="true"
          className={`absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border ${
            selected
              ? 'border-accent bg-accent text-white'
              : 'border-white/80 bg-black/35 text-transparent group-hover:text-white/70'
          }`}
        >
          <IconCheck size={13} />
        </span>
      ) : (
        <span
          role="button"
          tabIndex={-1}
          title={file.isFavorite ? '取消收藏' : '收藏'}
          onClick={(event) => {
            event.stopPropagation()
            onToggleFavorite()
          }}
          className={`absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full backdrop-blur-sm transition-opacity ${
            file.isFavorite
              ? 'text-favorite opacity-100'
              : 'text-white opacity-0 group-hover:opacity-100'
          }`}
          style={{ background: 'var(--overlay-control-bg)' }}
        >
          <IconStar size={15} fill={file.isFavorite ? 'currentColor' : 'none'} />
        </span>
      )}

      <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate px-2.5 pb-1.5 pt-8 text-[11px] text-white/90 opacity-0 transition-opacity duration-normal group-hover:opacity-100">
        {file.fileName}
      </span>
    </button>
  )
}

function columnsClass(density: GalleryDensity): string {
  if (density === 'sm') return 'columns-3 gap-2 md:columns-4 xl:columns-5 2xl:columns-6'
  if (density === 'lg') return 'columns-2 gap-3 xl:columns-3 2xl:columns-4'
  return 'columns-2 gap-3 md:columns-3 xl:columns-4 2xl:columns-5'
}

/** 现代沉浸瀑布流：按原始宽高比排布，列数随窗口与密度设置响应式变化 */
export function MasonryGalleryView({
  files,
  onOpen,
  onToggleFavorite,
  onLoadMore,
  loadingMore,
  density = 'md',
  selection
}: GalleryViewProps) {
  const sentinelRef = useRef<HTMLDivElement | null>(null)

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
  }, [onLoadMore])

  if (files.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-ink-3">
        <IconScan size={40} />
        <p className="text-sm">图库为空</p>
        <p className="text-xs">点击上方「扫描」从游戏目录导入照片与视频</p>
      </div>
    )
  }

  const selectable = selection?.enabled === true

  return (
    <div>
      <div className={`msm-masonry ${columnsClass(density)}`}>
        {files.map((file) => (
          <MasonryCard
            key={file.id}
            file={file}
            selectable={selectable}
            selected={selectable && (selection?.selectedIds.includes(file.id) ?? false)}
            onOpen={() => onOpen(file)}
            onToggleFavorite={() => onToggleFavorite(file)}
            onToggleSelect={() => selection?.onToggle(file.id)}
          />
        ))}
      </div>
      <div ref={sentinelRef} className="h-8" />
      <div className="py-3 text-center text-xs text-ink-3">
        {loadingMore ? '加载更多…' : ''}
      </div>
    </div>
  )
}
