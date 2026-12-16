// @core-change: 分开处理照片、选择标记和收藏按钮的反馈，避免按下时整张卡片偏移。
import { useState } from 'react'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { IconCheck, IconImagePlaceholder, IconStar, IconZoom } from '@shared/plugin-ui/icons'
import { thumbnailUrl, photoUrl, type ThumbnailQuality } from '@shared/media/media-url'

// 只记录最近成功显示的地址。位图由 Chromium 回收，不另外预取或解码。
const recent = new Map<string, { quality: ThumbnailQuality; url: string }>()
const rank = { low: 1, standard: 2, high: 3 }

function remember(path: string, quality: ThumbnailQuality, url: string) {
  const previous = recent.get(path)
  recent.delete(path)
  recent.set(path, previous && rank[previous.quality] > rank[quality] ? previous : { quality, url })
  if (recent.size > 128) recent.delete(recent.keys().next().value!)
}

/** 各种虚拟视图共用缩略图反馈，加载和缩放都在卡片定位层之内。 */
export function MediaThumbnail({ file, quality, onSize }: {
  file: MediaFileDto
  quality: ThumbnailQuality
  onSize?(width: number, height: number): void
}) {
  const [failed, setFailed] = useState(false)
  const [cached] = useState(() => recent.get(file.filePath))
  const small = quality === 'low'
  const box = small ? 'h-12 w-12 shrink-0 rounded-md bg-surface-strong' : 'h-full w-full'
  const hover = small ? '' : '[html[data-motion-gallery=full]_&]:group-hover:scale-[1.03]'
  const media = `${box} ${hover} object-cover opacity-0 data-[ready]:opacity-100 transition-[opacity,transform,scale] duration-300 ease-[var(--msm-ease)]`

  if (failed) {
    return (
      <span className={`${box} flex items-center justify-center text-ink-3`} title="预览加载失败">
        <IconImagePlaceholder size={small ? 20 : 32} />
      </span>
    )
  }
  // 视频取首帧，缩略图就绪时只更新媒体元素，避免触发整个卡片重渲染。
  if (file.fileType === 'video') {
    return (
      <video
        data-msm-motion="gallery"
        src={photoUrl(file.filePath)}
        muted
        playsInline
        preload="metadata"
        aria-label={file.fileName}
        onLoadedMetadata={(event) => {
          const video = event.currentTarget
          onSize?.(video.videoWidth, video.videoHeight)
          video.currentTime = 0.1
        }}
        onLoadedData={({ currentTarget }) => {
          if (!currentTarget.seeking) currentTarget.dataset.ready = ''
        }}
        onSeeked={({ currentTarget }) => { currentTarget.dataset.ready = '' }}
        onError={() => setFailed(true)}
        className={`${media} bg-black`}
      />
    )
  }
  const upgrade = cached && rank[cached.quality] < rank[quality]
  const url = cached && !upgrade ? cached.url : thumbnailUrl(file.filePath, quality)
  return (
    <img
      data-msm-motion="gallery"
      data-msm-thumbnail=""
      data-ready={cached ? '' : undefined}
      src={url}
      style={upgrade ? { backgroundImage: `url("${cached.url}")`, backgroundSize: 'cover', backgroundPosition: 'center' } : undefined}
      alt={small ? '' : file.fileName}
      loading={cached ? 'eager' : 'lazy'}
      decoding={cached ? 'auto' : 'async'}
      draggable={false}
      onLoad={(event) => {
        const image = event.currentTarget
        remember(file.filePath, quality, url)
        if (upgrade) image.style.backgroundImage = ''
        onSize?.(image.naturalWidth, image.naturalHeight)
        image.dataset.ready = ''
      }}
      onError={() => {
        recent.delete(file.filePath)
        setFailed(true)
      }}
      className={media}
    />
  )
}

interface MediaCardProps {
  file: MediaFileDto
  size: number | 'fill'
  onSize?(width: number, height: number): void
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
  onSize,
  caption,
  selectable = false,
  selected = false,
  onOpen,
  onToggleFavorite,
  onToggleSelect
}: MediaCardProps) {
  const masonry = size === 'fill'
  return (
    <div
      data-msm-motion="gallery"
      className={`group relative block bg-surface-strong shadow-xs transition-shadow duration-[var(--msm-quick)] ${
        masonry ? 'h-full w-full rounded-2xl hover:shadow-lg' : 'rounded-md hover:shadow-md'
      } ${selected ? 'ring-2 ring-accent' : masonry ? 'ring-1 ring-black/[0.04]' : ''}`}
      style={masonry ? undefined : { width: size, height: size }}
    >
      <button
        type="button"
        className="msm-media-open relative block h-full w-full overflow-hidden rounded-[inherit] text-left"
        aria-pressed={selectable ? selected : undefined}
        aria-label={file.fileName}
        onClick={selectable ? onToggleSelect : onOpen}
        title={file.fileName}
      >
        <MediaThumbnail key={file.filePath} file={file} quality={masonry ? 'high' : 'standard'} onSize={onSize} />
        {file.fileType === 'video' && (
          <span className="absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] text-white">
            视频
          </span>
        )}
        {selectable && (
          <span
            aria-hidden="true"
            data-msm-motion="gallery"
            className={`msm-selection absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border transition-colors ${
              selected
                ? 'msm-accent-fill border-accent'
                : 'border-white/80 bg-black/40 text-transparent group-hover:text-white/60'
            }`}
          >
            <IconCheck size={14} />
          </span>
        )}
        <span
          data-msm-motion="gallery"
          className="pointer-events-none absolute inset-x-0 bottom-0 truncate px-2 pb-1.5 pt-8 text-left text-[11px] text-white opacity-0 transition-opacity duration-[var(--msm-quick)] group-hover:opacity-100 group-focus-within:opacity-100"
          style={{ background: 'var(--overlay-gradient-bottom)' }}
        >
          {caption ?? file.fileName}
        </span>
      </button>
      {selectable ? (
        !masonry && (
          <button
            type="button"
            title="预览"
            onClick={onOpen}
            className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full text-white opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
            style={{ background: 'var(--overlay-control-bg)' }}
          >
            <IconZoom size={15} />
          </button>
        )
      ) : (
        onToggleFavorite && (
          <button
            type="button"
            aria-pressed={file.isFavorite}
            data-msm-star=""
            title={file.isFavorite ? '取消收藏' : '收藏'}
            onClick={onToggleFavorite}
            className={`absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full ${
              file.isFavorite
                ? 'text-favorite opacity-100'
                : 'text-white opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
            }`}
            style={{ background: 'var(--overlay-control-bg)' }}
          >
            <IconStar size={16} fill={file.isFavorite ? 'currentColor' : 'none'} />
          </button>
        )
      )}
    </div>
  )
}
