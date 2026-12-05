import { useEffect, useState } from 'react'
import type { MediaFileDto, MediaMetadata } from '@shared/contracts/domains/media'
import type { CategoryDto } from '@shared/contracts/domains/categories'
import { albumLabel } from '@shared/media/album-types'
import { formatDateTime, formatFileSize } from '@shared/media/format'
import { photoUrl } from '@shared/media/media-url'
import { invoke } from '@shared/plugin-sdk'
import {
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconStar,
  IconTrash
} from '@shared/plugin-ui/icons'
import { useShellChrome } from '@shared/plugin-ui/contexts'
import { DialogPortal } from './DialogPortal'
import { Select } from '../components/Select'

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
  onToggleFavorite?(): void
  /** 移到回收站；不传则不显示删除入口 */
  onDelete?(): void
  /** 分类赋值；不传则不显示分类选择 */
  categories?: CategoryDto[]
  onSetCategory?(categoryId: number | null): void
  /** 评分/标签/备注保存后同步到宿主列表（避免整页重载丢滚动位置） */
  onPatch?(patch: Partial<MediaFileDto>): void
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-xs">
      <span className="shrink-0 text-ink-3">{label}</span>
      <span className="break-all text-right text-ink-2">{value}</span>
    </div>
  )
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '未知'
  const total = Math.round(seconds)
  const min = Math.floor(total / 60)
  const sec = total % 60
  return min > 0 ? `${min}:${String(sec).padStart(2, '0')}` : `0:${String(sec).padStart(2, '0')}`
}

export function DetailOverlay({
  file,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  onToggleFavorite,
  onDelete,
  categories,
  onSetCategory,
  onPatch
}: DetailOverlayProps) {
  const [metadata, setMetadata] = useState<MediaMetadata | null>(null)
  const [videoDuration, setVideoDuration] = useState<number | null>(null)
  const [notesDraft, setNotesDraft] = useState(file.notes)
  const [notesSaving, setNotesSaving] = useState(false)
  const [tags, setTags] = useState<string[]>(file.tags)
  const [newTag, setNewTag] = useState('')
  const [tagSaving, setTagSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const { mediaActions } = useShellChrome()
  const applicableActions = mediaActions.filter((action) => {
    const when = action.when
    if (when?.fileTypes && !when.fileTypes.includes(file.fileType)) return false
    const min = when?.minFiles ?? 1
    const max = when?.maxFiles ?? 1
    return 1 >= min && 1 <= max
  })
  const [renameDraft, setRenameDraft] = useState(file.fileName)
  const [fileBusy, setFileBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [slideshow, setSlideshow] = useState(false)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
      if (event.key === 'Escape') onClose()
      else if (event.key === 'ArrowLeft' && hasPrev) onPrev()
      else if (event.key === 'ArrowRight' && hasNext) onNext()
      else if (event.key === ' ') {
        event.preventDefault()
        setSlideshow((value) => !value)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, onPrev, onNext, hasPrev, hasNext])

  // 幻灯片：每 3 秒切下一张；到末尾自动停止
  useEffect(() => {
    if (!slideshow) return
    if (!hasNext) {
      setSlideshow(false)
      return
    }
    const timer = window.setTimeout(onNext, 3000)
    return () => window.clearTimeout(timer)
  }, [slideshow, hasNext, file.id, onNext])

  useEffect(() => {
    setNotesDraft(file.notes)
    setTags(file.tags)
    setRenameDraft(file.fileName)
    setRenaming(false)
    setNotice(null)
  }, [file.id, file.fileName, file.notes, file.tags])

  useEffect(() => {
    setNewTag('')
    setVideoDuration(null)
    setMetadata(null)
    setError(null)
    let cancelled = false
    invoke('media:get-metadata', { id: file.id })
      .then((result) => {
        if (!cancelled) setMetadata(result)
      })
      .catch(() => {
        // 元数据是增强信息，读不到不影响详情主体
      })
    return () => {
      cancelled = true
    }
  }, [file.id])

  const handleStar = async (value: number): Promise<void> => {
    const next = file.rating === value ? 0 : value
    try {
      await invoke('media:set-rating', { id: file.id, rating: next })
      onPatch?.({ rating: next })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const saveTags = async (next: string[]): Promise<void> => {
    setTagSaving(true)
    setError(null)
    try {
      await invoke('media:set-tags', { id: file.id, tags: next })
      setTags(next)
      onPatch?.({ tags: next })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setTagSaving(false)
    }
  }

  const addTag = (): void => {
    const value = newTag.trim()
    if (!value || tags.includes(value) || tags.length >= 20) return
    setNewTag('')
    void saveTags([...tags, value.slice(0, 32)])
  }

  const removeTag = (tag: string): void => {
    void saveTags(tags.filter((item) => item !== tag))
  }

  const saveNotes = async (): Promise<void> => {
    if (notesDraft === file.notes) return
    setNotesSaving(true)
    setError(null)
    try {
      await invoke('media:set-notes', { id: file.id, notes: notesDraft })
      onPatch?.({ notes: notesDraft })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setNotesSaving(false)
    }
  }

  const reveal = async (): Promise<void> => {
    try {
      await invoke('media:reveal', { id: file.id })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const rename = async (): Promise<void> => {
    setFileBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await invoke('media:rename', { id: file.id, fileName: renameDraft })
      onPatch?.({
        fileName: result.file.fileName,
        filePath: result.file.filePath,
        fileExt: result.file.fileExt
      })
      setRenaming(false)
      setNotice('已重命名')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setFileBusy(false)
    }
  }

  const exportFile = async (): Promise<void> => {
    setFileBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await invoke('media:export', { ids: [file.id] })
      if (result.cancelled) return
      setNotice(result.exported > 0 ? '已导出到选定目录' : '导出失败')
      if (result.failed.length > 0) setError(result.failed[0]?.message ?? '导出失败')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setFileBusy(false)
    }
  }

  const resolution =
    metadata?.width && metadata.height
      ? `${metadata.width} × ${metadata.height}`
      : file.width && file.height
        ? `${file.width} × ${file.height}`
        : '未知分辨率'
  const duration = file.fileType === 'video' ? videoDuration ?? file.duration : null

  return (
    <DialogPortal>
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
            onLoadedMetadata={(event) => {
              const value = event.currentTarget.duration
              if (Number.isFinite(value)) setVideoDuration(value)
            }}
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
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              title={slideshow ? '停止幻灯片' : '幻灯片播放（空格）'}
              aria-pressed={slideshow}
              onClick={() => setSlideshow((value) => !value)}
              className={`flex h-8 items-center rounded px-2 text-[11px] transition-colors ${
                slideshow ? 'bg-accent-soft text-accent-deep' : 'text-ink-2 hover:bg-hover'
              }`}
            >
              {slideshow ? '停止' : '幻灯片'}
            </button>
            <button
              type="button"
              title="关闭"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded text-ink-2 hover:bg-hover"
            >
              <IconClose size={16} />
            </button>
          </div>
        </div>

        <div className="mt-3 flex items-center gap-1" aria-label="评分">
          {Array.from({ length: 5 }, (_, index) => {
            const value = index + 1
            const filled = value <= file.rating
            return (
              <button
                key={value}
                type="button"
                title={filled && value === file.rating ? '清除评分' : `评分 ${value}`}
                aria-pressed={filled}
                onClick={() => void handleStar(value)}
                className={`flex h-7 w-7 items-center justify-center rounded transition-colors hover:bg-hover ${
                  filled ? 'text-favorite' : 'text-ink-3'
                }`}
              >
                <IconStar size={16} fill={filled ? 'currentColor' : 'none'} />
              </button>
            )
          })}
          <span className="ml-1 text-[11px] text-ink-3">{file.rating > 0 ? `${file.rating}/5` : '未评分'}</span>
        </div>

        {(onToggleFavorite || onDelete) && (
          <div className="mt-3 flex gap-2">
            {onToggleFavorite && (
              <button
                type="button"
                onClick={onToggleFavorite}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-xs transition-colors ${
                  file.isFavorite
                    ? 'border-favorite text-favorite'
                    : 'border-[var(--border-strong)] text-ink-2 hover:bg-hover'
                }`}
              >
                <IconStar size={14} fill={file.isFavorite ? 'currentColor' : 'none'} />
                {file.isFavorite ? '已收藏' : '收藏'}
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                onClick={onDelete}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-[var(--border-strong)] px-3 py-1.5 text-xs text-ink-2 hover:bg-hover hover:text-danger"
              >
                <IconTrash size={14} />
                移到回收站
              </button>
            )}
          </div>
        )}

        {applicableActions.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {applicableActions.map((action) => (
              <button
                key={action.id}
                type="button"
                onClick={() => {
                  void Promise.resolve(action.run([file])).catch((err: unknown) => {
                    console.error(`[media-action] ${action.plugin}:${action.id}`, err)
                  })
                }}
                className="rounded-md border border-[var(--border-strong)] px-3 py-1.5 text-xs text-ink-2 hover:bg-hover hover:text-ink"
              >
                {action.label}
              </button>
            ))}
          </div>
        )}

        <div className="mt-2 flex gap-2 text-xs">
          <button
            type="button"
            onClick={() => void reveal()}
            className="flex-1 rounded-md border border-[var(--border-strong)] px-2 py-1.5 text-ink-2 hover:bg-hover"
          >
            在文件夹中显示
          </button>
          <button
            type="button"
            onClick={() => {
              setRenaming((value) => !value)
              setRenameDraft(file.fileName)
            }}
            className="flex-1 rounded-md border border-[var(--border-strong)] px-2 py-1.5 text-ink-2 hover:bg-hover"
          >
            重命名
          </button>
          <button
            type="button"
            disabled={fileBusy}
            onClick={() => void exportFile()}
            className="flex-1 rounded-md border border-[var(--border-strong)] px-2 py-1.5 text-ink-2 hover:bg-hover disabled:opacity-50"
          >
            导出…
          </button>
        </div>

        {renaming && (
          <div className="mt-2 flex gap-2">
            <input
              autoFocus
              value={renameDraft}
              onChange={(event) => setRenameDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void rename()
                else if (event.key === 'Escape') setRenaming(false)
              }}
              spellCheck={false}
              className="h-7 min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-surface px-2 text-xs text-ink outline-none"
            />
            <button
              type="button"
              disabled={fileBusy}
              onClick={() => void rename()}
              className="h-7 shrink-0 rounded-md border border-[var(--border-strong)] px-2 text-[11px] text-ink-2 hover:bg-hover disabled:opacity-50"
            >
              {fileBusy ? '保存中…' : '保存'}
            </button>
          </div>
        )}

        {notice && <p className="mt-2 text-[11px] text-accent-deep">{notice}</p>}

        {onSetCategory && (
          <label className="mt-3 flex items-center justify-between gap-3 text-xs">
            <span className="shrink-0 text-ink-3">分类</span>
            <Select
              aria-label="分类"
              value={file.categoryId ?? ''}
              onChange={(event) =>
                onSetCategory(event.target.value === '' ? null : Number(event.target.value))
              }
              className="h-7 min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-surface px-2 text-xs text-ink outline-none"
            >
              <option value="">未分类</option>
              {(categories ?? []).map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </Select>
          </label>
        )}

        <section className="mt-4 border-t border-line pt-3">
          <h3 className="text-[11px] font-medium text-ink-3">标签</h3>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-strong px-2 py-0.5 text-[11px] text-ink-2"
              >
                {tag}
                <button
                  type="button"
                  title={`移除标签 ${tag}`}
                  aria-label={`移除标签 ${tag}`}
                  disabled={tagSaving}
                  onClick={() => removeTag(tag)}
                  className="text-ink-3 hover:text-danger"
                >
                  ×
                </button>
              </span>
            ))}
            {tags.length === 0 && <span className="text-[11px] text-ink-3">暂无标签</span>}
          </div>
          <input
            value={newTag}
            onChange={(event) => setNewTag(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ',') {
                event.preventDefault()
                addTag()
              }
            }}
            placeholder="输入标签后回车"
            spellCheck={false}
            className="mt-2 h-7 w-full rounded-md border border-[var(--border-strong)] bg-surface px-2 text-xs text-ink outline-none"
          />
        </section>

        <section className="mt-4 border-t border-line pt-3">
          <h3 className="text-[11px] font-medium text-ink-3">备注</h3>
          <textarea
            value={notesDraft}
            onChange={(event) => setNotesDraft(event.target.value)}
            onBlur={() => {
              void saveNotes()
            }}
            rows={3}
            maxLength={4000}
            placeholder="记录这张照片的故事…"
            className="mt-2 w-full resize-y rounded-md border border-[var(--border-strong)] bg-surface px-2 py-1.5 text-xs text-ink outline-none"
          />
          <div className="mt-1 flex items-center justify-between">
            <span className="text-[10px] text-ink-3">{notesDraft.length}/4000</span>
            {notesDraft !== file.notes && (
              <button
                type="button"
                disabled={notesSaving}
                onClick={() => void saveNotes()}
                className="h-6 rounded border border-[var(--border-strong)] px-2 text-[11px] text-ink-2 hover:bg-hover disabled:opacity-50"
              >
                {notesSaving ? '保存中…' : '保存备注'}
              </button>
            )}
          </div>
        </section>

        {error && <p className="mt-2 text-[11px] text-danger">{error}</p>}

        <div className="mt-4 border-t border-line pt-2">
          <InfoRow label="相册" value={albumLabel(file.albumKey)} />
          <InfoRow label="来源" value={SOURCE_LABELS[file.mediaSource]} />
          <InfoRow label="分辨率" value={resolution} />
          {duration !== null && <InfoRow label="时长" value={formatDuration(duration)} />}
          <InfoRow label="大小" value={formatFileSize(file.fileSize)} />
          <InfoRow label="时间" value={formatDateTime(file.createdAt)} />
          {file.deletedAt && (
            <InfoRow
              label={file.deleteOrigin === 'root' ? '隐藏时间' : '删除时间'}
              value={formatDateTime(file.deletedAt)}
            />
          )}
          <InfoRow label="格式" value={(metadata?.format ?? file.fileExt).toUpperCase()} />
        </div>

        {metadata?.exif && (
          <div className="mt-3 border-t border-line pt-2">
            <h3 className="mb-1 text-[11px] font-medium text-ink-3">拍摄信息</h3>
            {metadata.exif.make && (
              <InfoRow
                label="相机"
                value={`${metadata.exif.make}${metadata.exif.model ? ` ${metadata.exif.model}` : ''}`}
              />
            )}
            {metadata.exif.lens && <InfoRow label="镜头" value={metadata.exif.lens} />}
            {metadata.exif.iso !== null && <InfoRow label="ISO" value={String(metadata.exif.iso)} />}
            {metadata.exif.aperture && <InfoRow label="光圈" value={metadata.exif.aperture} />}
            {metadata.exif.exposureTime && (
              <InfoRow label="快门" value={metadata.exif.exposureTime} />
            )}
            {metadata.exif.focalLength && (
              <InfoRow label="焦距" value={metadata.exif.focalLength} />
            )}
            {metadata.exif.takenAt && (
              <InfoRow label="拍摄时间" value={formatDateTime(metadata.exif.takenAt)} />
            )}
          </div>
        )}

        <p className="mt-4 break-all text-[11px] leading-relaxed text-ink-3">{file.filePath}</p>
      </aside>
      </div>
    </DialogPortal>
  )
}
