import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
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
  IconExport,
  IconFolder,
  IconInfo,
  IconLoop,
  IconPause,
  IconPencil,
  IconPlay,
  IconRotate,
  IconStar,
  IconTrash
} from '@shared/plugin-ui/icons'
import { useShellChrome } from '@shared/plugin-ui/contexts'
import { useTheme } from '@shared/theme/theme-controller'
import { DialogPortal } from './DialogPortal'
import { GlassButton, GlassTag } from './GlassControls'
import { Slideshow } from './Slideshow'
import { Button, SelectField, TextArea, TextInput } from '../components/ui'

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

function MarqueeTitle({ text, onClick }: { text: string; onClick(): void }) {
  const outerRef = useRef<HTMLDivElement | null>(null)
  const measureRef = useRef<HTMLSpanElement | null>(null)
  const [overflow, setOverflow] = useState(false)

  useLayoutEffect(() => {
    const outer = outerRef.current
    const measure = measureRef.current
    if (!outer || !measure) return
    const update = (): void => {
      setOverflow(measure.scrollWidth > outer.clientWidth + 1)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(outer)
    return () => observer.disconnect()
  }, [text])

  return (
    <div
      ref={outerRef}
      className="relative min-w-0 max-w-full overflow-hidden cursor-text break-all text-sm font-semibold text-ink hover:text-accent-deep"
      title={text}
      onClick={onClick}
    >
      <span
        ref={measureRef}
        aria-hidden
        className="pointer-events-none invisible absolute left-0 top-0 whitespace-nowrap"
      >
        {text}
      </span>
      {overflow ? (
        <div className="msm-marquee">
          <span>{text}</span>
          <span aria-hidden>{text}</span>
        </div>
      ) : (
        <span className="block truncate">{text}</span>
      )}
    </div>
  )
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5 text-xs">
      <span className="shrink-0 text-ink-3">{label}</span>
      <span className="break-all text-right text-ink-2">{value}</span>
    </div>
  )
}

function InfoCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-baseline gap-1.5 text-[11px]">
      <span className="shrink-0 text-ink-3">{label}</span>
      <span className="truncate text-ink-2" title={value}>
        {value}
      </span>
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
  const [tagAdding, setTagAdding] = useState(false)
  const [tagSaving, setTagSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const { mediaActions } = useShellChrome()
  const { themeId, themes } = useTheme()
  const isNightTheme = themes.find((theme) => theme.id === themeId)?.isDark === true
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
  const [infoOpen, setInfoOpen] = useState(false)
  const [rotation, setRotation] = useState(0)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
  const [videoPlaying, setVideoPlaying] = useState(false)
  const [videoTime, setVideoTime] = useState(0)
  const [videoLoop, setVideoLoop] = useState(true)
  const [videoFit, setVideoFit] = useState<'width' | 'height'>('width')
  const [fullscreen, setFullscreen] = useState(false)
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    setVideoPlaying(false)
    setVideoTime(0)
    setVideoDuration(null)
  }, [file.id])

  useEffect(() => {
    const bridge = typeof window === 'undefined' ? undefined : window.msm
    return bridge?.on('window:fullscreen', (payload) => {
      setFullscreen((payload as { fullscreen?: boolean } | null)?.fullscreen === true)
    })
  }, [])

  const toggleFullscreen = (): void => {
    void invoke('window:set-fullscreen', { fullscreen: !fullscreen }).catch(() => {})
  }

  const toggleVideo = (): void => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) void video.play().catch(() => {})
    else video.pause()
  }

  const seekVideo = (value: number): void => {
    const video = videoRef.current
    if (!video) return
    video.currentTime = value
    setVideoTime(value)
  }

  const formatClock = (seconds: number): string => {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
    const total = Math.floor(seconds)
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
  }

  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) setStageSize({ width: rect.width, height: rect.height })
    })
    observer.observe(stage)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    setRotation(0)
  }, [file.id])

  const exitSlideshow = (): void => {
    setSlideshow(false)
    void invoke('window:set-fullscreen', { fullscreen: false }).catch(() => {})
  }

  const startSlideshow = (): void => {
    setInfoOpen(false)
    setSlideshow(true)
  }

  // 幻灯片播放中被外部卸载（如文件被删/被过滤）时补退全屏；
  // StrictMode 首轮挂载时 slideshow 尚为 false，不会误触发
  const slideshowRef = useRef(false)
  slideshowRef.current = slideshow
  useEffect(() => () => {
    if (slideshowRef.current) {
      void invoke('window:set-fullscreen', { fullscreen: false }).catch(() => {})
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (slideshow) return
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
      if (event.key === 'Escape') onClose()
      else if (event.key === 'ArrowLeft' && hasPrev) onPrev()
      else if (event.key === 'ArrowRight' && hasNext) onNext()
      else if (event.key === ' ') {
        event.preventDefault()
        startSlideshow()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, onPrev, onNext, hasPrev, hasNext, slideshow, startSlideshow])

  // 依赖用内容比较：后台自动 reload 会生成内容相同的新对象，
  // 引用比较会让正在编辑的备注/重命名草稿被静默重置
  const tagsKey = file.tags.join('\u0000')
  useEffect(() => {
    setNotesDraft(file.notes)
    setTags(file.tags)
    setRenameDraft(file.fileName)
    setRenaming(false)
    setNotice(null)
  }, [file.id, file.fileName, file.notes, tagsKey])

  useEffect(() => {
    setNewTag('')
    setTagAdding(false)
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
    if (!value) {
      setTagAdding(false)
      return
    }
    setNewTag('')
    if (tags.includes(value) || tags.length >= 20) return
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
  const naturalWidth = file.width ?? metadata?.width ?? 0
  const naturalHeight = file.height ?? metadata?.height ?? 0
  const rotated = rotation % 180 !== 0
  const fitWidth = rotated ? stageSize.height : stageSize.width
  const fitHeight = rotated ? stageSize.width : stageSize.height
  let displayWidth = 0
  let displayHeight = 0
  if (naturalWidth > 0 && naturalHeight > 0 && fitWidth > 0 && fitHeight > 0) {
    const scale = Math.min(fitWidth / naturalWidth, fitHeight / naturalHeight)
    displayWidth = naturalWidth * scale
    displayHeight = naturalHeight * scale
  }

  return (
    <DialogPortal>
      <div
        className="fixed inset-0 z-50 overflow-hidden bg-black"
        role="dialog"
        aria-modal="true"
      >
        {file.fileType === 'image' && (
          <img
            key={`${file.id}-ambient`}
            src={photoUrl(file.filePath)}
            alt=""
            aria-hidden
            draggable={false}
            className="pointer-events-none absolute inset-0 h-full w-full scale-150 object-cover blur-[85px]"
          />
        )}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background: `radial-gradient(ellipse at ${
              infoOpen ? 'calc(50% - 187px)' : '50%'
            } 50%, ${
              isNightTheme
                ? 'rgba(255, 255, 255, 0.02) 0%, rgba(255, 255, 255, 0.14) 55%, rgba(255, 255, 255, 0.28) 100%'
                : 'rgba(0, 0, 0, 0) 35%, rgba(0, 0, 0, 0.45) 100%'
            })`
          }}
        />
        <div
          ref={stageRef}
          className="absolute inset-y-0 left-0 flex items-center justify-center"
          style={{
            right: infoOpen ? 374 : 0,
            transition: 'right 260ms cubic-bezier(0.2, 0, 0, 1)'
          }}
        >
        {file.fileType === 'video' ? (
          <video
            key={file.id}
            ref={videoRef}
            src={photoUrl(file.filePath)}
            autoPlay
            loop={videoLoop}
            className="relative"
            style={
              videoFit === 'width'
                ? { height: '100%', width: 'auto', maxWidth: 'none', maxHeight: 'none' }
                : { width: '100%', height: 'auto', maxWidth: 'none', maxHeight: 'none' }
            }
            onLoadedMetadata={(event) => {
              const value = event.currentTarget.duration
              if (Number.isFinite(value)) setVideoDuration(value)
            }}
            onTimeUpdate={(event) => setVideoTime(event.currentTarget.currentTime || 0)}
            onPlay={() => setVideoPlaying(true)}
            onPause={() => setVideoPlaying(false)}
            onClick={(event) => {
              event.stopPropagation()
              toggleVideo()
            }}
          />
        ) : (
          <img
            key={file.id}
            src={photoUrl(file.filePath)}
            alt={file.fileName}
            draggable={false}
            className="object-contain transition-transform duration-200"
            style={
              displayWidth > 0
                ? {
                    width: displayWidth,
                    height: displayHeight,
                    transform: `rotate(${rotation}deg)`
                  }
                : {
                    maxWidth: '100%',
                    maxHeight: '100%',
                    transform: `rotate(${rotation}deg)`
                  }
            }
            onClick={(event) => event.stopPropagation()}
          />
        )}
        <>
        <GlassButton
          radius={20}
          title="上一张"
          disabled={!hasPrev}
          onClick={(event) => {
            event.stopPropagation()
            onPrev()
          }}
          className="absolute left-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-ink disabled:opacity-30"
        >
          <IconChevronLeft size={20} />
        </GlassButton>
        <GlassButton
          radius={20}
          title="下一张"
          disabled={!hasNext}
          onClick={(event) => {
            event.stopPropagation()
            onNext()
          }}
          className="absolute right-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-ink disabled:opacity-30"
        >
          <IconChevronRight size={20} />
        </GlassButton>
        </>
        {file.fileType === 'video' && (
          <div
            className="absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-white/15 bg-black/45 px-4 py-1.5 text-white shadow-[0_12px_32px_rgba(0,0,0,.35)] backdrop-blur-md"
            style={{ width: 'min(620px, calc(100% - 48px))' }}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white transition hover:bg-white/15"
              title={videoPlaying ? '暂停' : '播放'}
              aria-label={videoPlaying ? '暂停' : '播放'}
              onClick={toggleVideo}
            >
              {videoPlaying ? <IconPause size={16} /> : <IconPlay size={16} />}
            </button>
            <span className="shrink-0 text-xs tabular-nums text-white/80">
              {formatClock(videoTime)} / {formatClock(videoDuration ?? 0)}
            </span>
            <input
              type="range"
              className="msm-range min-w-0 flex-1"
              min={0}
              max={Math.max(0.1, videoDuration ?? 0)}
              step={0.05}
              value={Math.min(videoTime, Math.max(0.1, videoDuration ?? 0))}
              onChange={(event) => seekVideo(Number(event.target.value))}
              style={
                {
                  '--msm-range-fill': `${Math.min(
                    100,
                    Math.round((videoTime / Math.max(0.1, videoDuration ?? 0)) * 100)
                  )}%`
                } as CSSProperties
              }
              aria-label="播放进度"
            />
            <button
              type="button"
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${
                videoLoop ? 'bg-white/15 text-white' : 'text-white/80 hover:bg-white/15'
              }`}
              title="循环播放"
              aria-label="循环播放"
              onClick={() => setVideoLoop((value) => !value)}
            >
              <IconLoop size={16} />
            </button>
            <span className="h-4 w-px shrink-0 bg-white/20" />
            <button
              type="button"
              className="h-7 shrink-0 whitespace-nowrap rounded-full px-2.5 text-[11px] font-medium text-white/90 transition hover:bg-white/15"
              title={
                videoFit === 'width'
                  ? '切换为纵向自适应：按宽度铺满，上下裁切'
                  : '切换为横向自适应：按高度铺满，左右裁切'
              }
              onClick={() => setVideoFit((value) => (value === 'width' ? 'height' : 'width'))}
            >
              {videoFit === 'width' ? '横向自适应' : '纵向自适应'}
            </button>
            <button
              type="button"
              className="h-7 shrink-0 whitespace-nowrap rounded-full px-2.5 text-[11px] font-medium text-white/90 transition hover:bg-white/15"
              title="窗口全屏"
              onClick={toggleFullscreen}
            >
              {fullscreen ? '退出全屏' : '全屏'}
            </button>
          </div>
        )}
        </div>

        {/* 顶部空白区域作为窗口拖拽判定；按钮容器显式 no-drag，剩余空白仍可拖动 */}
        <div className="app-drag absolute inset-x-0 top-0 h-12" />

        <div className="app-no-drag absolute left-4 top-4 flex max-w-[70%] items-center gap-2">
          <GlassTag className="flex h-9 min-w-0 items-center rounded-full px-3.5 text-xs text-ink">
            <span className="truncate">{file.fileName}</span>
          </GlassTag>
          {file.fileType === 'image' && (
            <GlassButton
              title="幻灯片播放（空格）"
              onClick={(event) => {
                event.stopPropagation()
                startSlideshow()
              }}
              className="h-9 shrink-0 rounded-full px-3.5 text-xs text-ink"
            >
              幻灯片
            </GlassButton>
          )}
        </div>

        <div className="app-no-drag absolute right-4 top-4 flex items-center gap-2">
            {applicableActions.map((action) => (
              <GlassButton
                key={action.id}
                title={action.label}
                onClick={(event) => {
                  event.stopPropagation()
                  void Promise.resolve(action.run([file])).catch((err: unknown) => {
                    console.error(`[media-action] ${action.plugin}:${action.id}`, err)
                  })
                }}
                className="h-9 shrink-0 rounded-full px-3.5 text-xs text-ink"
              >
                {action.label}
              </GlassButton>
            ))}
            <GlassButton
              title={file.fileType === 'video' ? '视频暂不支持旋转' : `旋转（当前 ${rotation}°）`}
              disabled={file.fileType === 'video'}
              onClick={(event) => {
                event.stopPropagation()
                setRotation((value) => (value + 90) % 360)
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full text-ink disabled:opacity-40"
            >
              <IconRotate size={15} />
            </GlassButton>
            <GlassButton
              title="在文件夹中显示"
              onClick={(event) => {
                event.stopPropagation()
                void reveal()
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full text-ink"
            >
              <IconFolder size={15} />
            </GlassButton>
            <GlassButton
              title="导出"
              disabled={fileBusy}
              onClick={(event) => {
                event.stopPropagation()
                void exportFile()
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full text-ink disabled:opacity-40"
            >
              <IconExport size={15} />
            </GlassButton>
            <GlassButton
              title="详情"
              onClick={(event) => {
                event.stopPropagation()
                setInfoOpen((value) => !value)
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full text-ink"
            >
              <IconInfo size={15} />
            </GlassButton>
            <GlassButton
              title="关闭"
              onClick={(event) => {
                event.stopPropagation()
                onClose()
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full text-ink"
            >
              <IconClose size={16} />
            </GlassButton>
        </div>

        {infoOpen && (
      <aside
        className="absolute right-4 top-[60px] bottom-4 flex w-[350px] flex-col overflow-y-auto rounded-[22px] border border-[var(--border-subtle)] bg-surface p-4"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            {renaming ? (
              <TextInput
                autoFocus
                value={renameDraft}
                onChange={(event) => setRenameDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    if (renameDraft.trim() && renameDraft !== file.fileName) void rename()
                    else setRenaming(false)
                  } else if (event.key === 'Escape') setRenaming(false)
                }}
                onBlur={() => {
                  if (renameDraft.trim() && renameDraft !== file.fileName) void rename()
                  else setRenaming(false)
                }}
                className="flex-1 font-semibold"
              />
            ) : (
              <>
                <MarqueeTitle
                  text={file.fileName}
                  onClick={() => {
                    setRenaming(true)
                    setRenameDraft(file.fileName)
                  }}
                />
                <Button
                  variant="ghost"
                  size="xs"
                  square
                  title="重命名"
                  onClick={() => {
                    setRenaming(true)
                    setRenameDraft(file.fileName)
                  }}
                  className="text-ink-3"
                >
                  <IconPencil size={12} />
                </Button>
              </>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button variant="ghost" square title="关闭详情" onClick={() => setInfoOpen(false)}>
              <IconClose size={16} />
            </Button>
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
              <Button
                variant="tonal"
                selected={file.isFavorite}
                onClick={onToggleFavorite}
                className="flex-1"
              >
                <IconStar size={14} fill={file.isFavorite ? 'currentColor' : 'none'} />
                {file.isFavorite ? '已收藏' : '收藏'}
              </Button>
            )}
            {onDelete && (
              <Button variant="danger" onClick={onDelete} className="flex-1">
                <IconTrash size={14} />
                移到回收站
              </Button>
            )}
          </div>
        )}

        {notice && <p className="mt-2 text-[11px] text-accent-deep">{notice}</p>}

        {onSetCategory && (
          <label className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] px-3 py-2.5 text-xs">
            <span className="shrink-0 text-ink-3">分类</span>
            <SelectField
              aria-label="分类"
              value={file.categoryId ?? ''}
              onChange={(event) =>
                onSetCategory(event.target.value === '' ? null : Number(event.target.value))
              }
              className="flex-1"
            >
              <option value="">未分类</option>
              {(categories ?? []).map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </SelectField>
          </label>
        )}

        <section className="mt-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] p-3">
          <h3 className="text-[11px] font-medium text-ink-3">标签</h3>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex h-6 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-surface px-2.5 text-[11px] text-ink-2"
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
            {tagAdding ? (
              <input
                autoFocus
                value={newTag}
                onChange={(event) => setNewTag(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ',') {
                    event.preventDefault()
                    addTag()
                  } else if (event.key === 'Escape') {
                    setNewTag('')
                    setTagAdding(false)
                  }
                }}
                onBlur={() => {
                  if (newTag.trim()) addTag()
                  else setTagAdding(false)
                }}
                placeholder="标签名"
                spellCheck={false}
                className="h-6 w-28 rounded-full border border-[var(--border-strong)] bg-surface px-2.5 text-[11px] text-ink outline-none"
              />
            ) : (
              tags.length < 20 && (
                <button
                  type="button"
                  onClick={() => setTagAdding(true)}
                  className="inline-flex h-6 items-center rounded-full border border-dashed border-[var(--border-strong)] px-2.5 text-[11px] text-ink-3 transition-colors hover:bg-hover hover:text-ink"
                >
                  + 添加标签
                </button>
              )
            )}
          </div>
        </section>

        <section className="mt-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] p-3">
          <h3 className="text-[11px] font-medium text-ink-3">备注</h3>
          <TextArea
            value={notesDraft}
            onChange={(event) => setNotesDraft(event.target.value)}
            onBlur={() => {
              void saveNotes()
            }}
            rows={3}
            maxLength={4000}
            placeholder="记录这张照片的故事…"
            className="mt-2"
          />
          <div className="mt-1 flex items-center justify-between">
            <span className="text-[10px] text-ink-3">{notesDraft.length}/4000</span>
            {notesDraft !== file.notes && (
              <Button variant="outline" size="sm" disabled={notesSaving} onClick={() => void saveNotes()}>
                {notesSaving ? '保存中…' : '保存备注'}
              </Button>
            )}
          </div>
        </section>

        {error && <p className="mt-2 text-[11px] text-danger">{error}</p>}

        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] p-3">
          <InfoCell label="相册" value={albumLabel(file.albumKey)} />
          <InfoCell label="来源" value={SOURCE_LABELS[file.mediaSource]} />
          <InfoCell label="分辨率" value={resolution} />
          {duration !== null && <InfoCell label="时长" value={formatDuration(duration)} />}
          <InfoCell label="大小" value={formatFileSize(file.fileSize)} />
          <InfoCell label="时间" value={formatDateTime(file.createdAt)} />
          <InfoCell label="格式" value={(metadata?.format ?? file.fileExt).toUpperCase()} />
          {file.deletedAt && (
            <div className="col-span-2">
              <InfoCell
                label={file.deleteOrigin === 'root' ? '隐藏时间' : '删除时间'}
                value={formatDateTime(file.deletedAt)}
              />
            </div>
          )}
        </div>

        {metadata?.exif && (
          <div className="mt-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] p-3">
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

        <p className="mt-3 break-all rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] p-3 text-[10px] leading-relaxed text-ink-3">{file.filePath}</p>
      </aside>
        )}
      </div>
      {slideshow && (
        <Slideshow file={file} hasNext={hasNext} onNext={onNext} onExit={exitSlideshow} />
      )}
    </DialogPortal>
  )
}
