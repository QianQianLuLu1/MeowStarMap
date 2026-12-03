import { useState } from 'react'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { IconImagePlaceholder, IconStar } from '@shared/plugin-ui/icons'
import { thumbnailUrl } from '@shared/media/media-url'

interface MediaCardProps {
  file: MediaFileDto
  size: number
  onOpen(): void
  onToggleFavorite(): void
}

export function MediaCard({ file, size, onOpen, onToggleFavorite }: MediaCardProps) {
  const [failed, setFailed] = useState(false)

  return (
    <button
      type="button"
      onClick={onOpen}
      title={file.fileName}
      className="group relative block overflow-hidden rounded-md bg-surface-strong shadow-xs transition-shadow duration-fast hover:shadow-md"
      style={{ width: size, height: size }}
    >
      {failed ? (
        <span className="flex h-full w-full items-center justify-center text-ink-3">
          <IconImagePlaceholder size={32} />
        </span>
      ) : (
        <img
          src={thumbnailUrl(file.filePath, 'standard')}
          alt={file.fileName}
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      )}
      {file.fileType === 'video' && (
        <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">
          视频
        </span>
      )}
      <span
        role="button"
        tabIndex={-1}
        title={file.isFavorite ? '取消收藏' : '收藏'}
        onClick={(event) => {
          event.stopPropagation()
          onToggleFavorite()
        }}
        className={`absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full transition-opacity ${
          file.isFavorite
            ? 'text-favorite opacity-100'
            : 'text-white opacity-0 hover:opacity-100 group-hover:opacity-100'
        }`}
        style={{ background: 'var(--overlay-control-bg)' }}
      >
        <IconStar size={16} fill={file.isFavorite ? 'currentColor' : 'none'} />
      </span>
      <span
        className="pointer-events-none absolute inset-x-0 bottom-0 truncate px-2 pb-1 pt-6 text-left text-[11px] text-white opacity-0 transition-opacity group-hover:opacity-100"
        style={{ background: 'var(--overlay-gradient-bottom)' }}
      >
        {file.fileName}
      </span>
    </button>
  )
}
