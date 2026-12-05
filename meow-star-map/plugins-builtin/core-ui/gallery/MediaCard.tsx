import { useState } from 'react'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { IconCheck, IconImagePlaceholder, IconStar, IconZoom } from '@shared/plugin-ui/icons'
import { thumbnailUrl, photoUrl } from '@shared/media/media-url'

interface MediaCardProps {
  file: MediaFileDto
  size: number
  /** 底部说明文字，默认文件名（回收站用删除时间） */
  caption?: string
  /** 回收站模式：点击卡片切换选中，右上角按钮负责预览 */
  selectable?: boolean
  selected?: boolean
  onOpen(): void
  onToggleFavorite?(): void
  onToggleSelect?(): void
}

export function MediaCard({
  file,
  size,
  caption,
  selectable = false,
  selected = false,
  onOpen,
  onToggleFavorite,
  onToggleSelect
}: MediaCardProps) {
  const [failed, setFailed] = useState(false)

  return (
    <button
      type="button"
      onClick={selectable ? onToggleSelect : onOpen}
      title={file.fileName}
      className={`group relative block overflow-hidden rounded-md bg-surface-strong shadow-xs transition-shadow duration-fast hover:shadow-md ${
        selected ? 'ring-2 ring-accent' : ''
      }`}
      style={{ width: size, height: size }}
    >
      {failed ? (
        <span className="flex h-full w-full items-center justify-center text-ink-3">
          <IconImagePlaceholder size={32} />
        </span>
      ) : file.fileType === 'video' ? (
        // 视频没有服务端缩略图：用原生 video 读首帧（元数据就绪后 seek 到 0.1s）
        <video
          src={photoUrl(file.filePath)}
          muted
          playsInline
          preload="metadata"
          aria-label={file.fileName}
          onLoadedMetadata={(event) => {
            event.currentTarget.currentTime = 0.1
          }}
          onError={() => setFailed(true)}
          className="h-full w-full bg-black object-cover"
        />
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
      {selectable ? (
        <>
          <span
            aria-hidden="true"
            className={`absolute left-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded border ${
              selected
                ? 'border-accent bg-accent text-white'
                : 'border-white/80 bg-black/40 text-transparent group-hover:text-white/60'
            }`}
          >
            <IconCheck size={14} />
          </span>
          <span
            role="button"
            tabIndex={-1}
            title="预览"
            onClick={(event) => {
              event.stopPropagation()
              onOpen()
            }}
            className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full text-white opacity-0 transition-opacity group-hover:opacity-100"
            style={{ background: 'var(--overlay-control-bg)' }}
          >
            <IconZoom size={15} />
          </span>
        </>
      ) : (
        onToggleFavorite && (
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
        )
      )}
      <span
        className="pointer-events-none absolute inset-x-0 bottom-0 truncate px-2 pb-1 pt-6 text-left text-[11px] text-white opacity-0 transition-opacity group-hover:opacity-100"
        style={{ background: 'var(--overlay-gradient-bottom)' }}
      >
        {caption ?? file.fileName}
      </span>
    </button>
  )
}
