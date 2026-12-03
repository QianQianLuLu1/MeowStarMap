import { useEffect } from 'react'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { albumLabel } from '@shared/media/album-types'
import { formatDateTime, formatFileSize } from '@shared/media/format'
import { photoUrl } from '@shared/media/media-url'
import { IconChevronLeft, IconChevronRight, IconClose, IconStar } from '@shared/plugin-ui/icons'

const SOURCE_LABELS: Record<MediaFileDto['mediaSource'], string> = {
  game: '游戏目录',
  launcher: '启动器缓存',
  cloud: '云端照片',
  local_screenshot: '本地截图'
}

interface DetailOverlayProps {
  file: MediaFileDto
  hasPrev: boolean
  hasNext: boolean
  onPrev(): void
  onNext(): void
  onClose(): void
  onToggleFavorite(): void
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-xs">
      <span className="shrink-0 text-ink-3">{label}</span>
      <span className="break-all text-right text-ink-2">{value}</span>
    </div>
  )
}

export function DetailOverlay({
  file,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  onToggleFavorite
}: DetailOverlayProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
      else if (event.key === 'ArrowLeft' && hasPrev) onPrev()
      else if (event.key === 'ArrowRight' && hasNext) onNext()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, onPrev, onNext, hasPrev, hasNext])

  const resolution =
    file.width && file.height ? `${file.width} × ${file.height}` : '未知分辨率'

  return (
    <div
      className="fixed inset-0 z-50 flex bg-black/70"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div className="relative flex min-w-0 flex-1 items-center justify-center p-8">
        {file.fileType === 'video' ? (
          <video
            key={file.id}
            src={photoUrl(file.filePath)}
            controls
            autoPlay
            className="max-h-full max-w-full rounded-md"
            onClick={(event) => event.stopPropagation()}
          />
        ) : (
          <img
            key={file.id}
            src={photoUrl(file.filePath)}
            alt={file.fileName}
            draggable={false}
            className="max-h-full max-w-full rounded-md object-contain shadow-xl"
            onClick={(event) => event.stopPropagation()}
          />
        )}
        <button
          type="button"
          title="上一张"
          disabled={!hasPrev}
          onClick={(event) => {
            event.stopPropagation()
            onPrev()
          }}
          className="absolute left-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-white disabled:opacity-30"
          style={{ background: 'var(--overlay-control-bg)' }}
        >
          <IconChevronLeft size={20} />
        </button>
        <button
          type="button"
          title="下一张"
          disabled={!hasNext}
          onClick={(event) => {
            event.stopPropagation()
            onNext()
          }}
          className="absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-white disabled:opacity-30"
          style={{ background: 'var(--overlay-control-bg)' }}
        >
          <IconChevronRight size={20} />
        </button>
      </div>
      <aside
        className="flex w-80 shrink-0 flex-col overflow-y-auto bg-surface p-5 shadow-xl backdrop-blur"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <h2 className="break-all text-sm font-semibold text-ink">{file.fileName}</h2>
          <button
            type="button"
            title="关闭"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-ink-2 hover:bg-hover"
          >
            <IconClose size={16} />
          </button>
        </div>
        <button
          type="button"
          onClick={onToggleFavorite}
          className={`mt-3 flex items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-xs transition-colors ${
            file.isFavorite
              ? 'border-favorite text-favorite'
              : 'border-[var(--border-strong)] text-ink-2 hover:bg-hover'
          }`}
        >
          <IconStar size={14} fill={file.isFavorite ? 'currentColor' : 'none'} />
          {file.isFavorite ? '已收藏' : '收藏'}
        </button>
        <div className="mt-4 border-t border-line pt-2">
          <InfoRow label="相册" value={albumLabel(file.albumKey)} />
          <InfoRow label="来源" value={SOURCE_LABELS[file.mediaSource]} />
          <InfoRow label="分辨率" value={resolution} />
          <InfoRow label="大小" value={formatFileSize(file.fileSize)} />
          <InfoRow label="时间" value={formatDateTime(file.createdAt)} />
          <InfoRow label="格式" value={file.fileExt.toUpperCase()} />
        </div>
        <p className="mt-4 break-all text-[11px] leading-relaxed text-ink-3">{file.filePath}</p>
      </aside>
    </div>
  )
}
