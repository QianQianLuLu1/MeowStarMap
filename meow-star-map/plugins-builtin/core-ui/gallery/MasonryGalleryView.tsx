import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { GalleryDensity, GalleryViewProps } from '@shared/plugin-sdk'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { photoUrl, thumbnailUrl } from '@shared/media/media-url'
import {
  IconCheck,
  IconImagePlaceholder,
  IconScan,
  IconStar
} from '@shared/plugin-ui/icons'

const TRANSITION_MS = 480
const CARD_STAGGER_MS = 10
const TRANSITION =
  'transition-[transform,width,height] duration-[480ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'

function boundedRatio(width: number, height: number): number {
  return Math.min(1.7, Math.max(0.6, width / height))
}

function fileRatio(file: MediaFileDto): number | null {
  return file.width && file.height ? boundedRatio(file.width, file.height) : null
}

interface PlacedItem {
  file: MediaFileDto
  index: number
  left: number
  top: number
  width: number
  height: number
}

const VIEW_OVERSCAN = 600
/** 窗口上下各多挂载一个视口高度的卡片：缩放时优先复用/召回，避免队列逐帧补挂载 */
const PRELOAD_VIEWPORTS = 1

function layoutConfig(density: GalleryDensity, width: number): { columns: number; gap: number } {
  if (density === 'sm') {
    const columns = width >= 1536 ? 6 : width >= 1280 ? 5 : width >= 768 ? 4 : 3
    return { columns, gap: 8 }
  }
  if (density === 'lg') {
    const columns = width >= 1536 ? 4 : width >= 1280 ? 3 : 2
    return { columns, gap: 12 }
  }
  const columns = width >= 1536 ? 5 : width >= 1280 ? 4 : width >= 768 ? 3 : 2
  return { columns, gap: 12 }
}

function MasonryCard({
  file,
  onRatio,
  selectable,
  selected,
  onOpen,
  onToggleFavorite,
  onToggleSelect
}: {
  file: MediaFileDto
  onRatio(ratio: number): void
  selectable: boolean
  selected: boolean
  onOpen(): void
  onToggleFavorite(): void
  onToggleSelect(): void
}) {
  const [failed, setFailed] = useState(false)
  const [loaded, setLoaded] = useState(false)

  const reportSize = (width: number, height: number): void => {
    if (fileRatio(file) === null && width > 0 && height > 0) {
      onRatio(boundedRatio(width, height))
    }
  }

  return (
    <button
      type="button"
      onClick={selectable ? onToggleSelect : onOpen}
      title={file.fileName}
      className={`group relative block h-full w-full overflow-hidden rounded-2xl bg-surface-strong text-left shadow-xs ring-1 ring-black/[0.04] transition-shadow duration-normal hover:shadow-lg ${
        selected ? 'ring-2 ring-accent' : ''
      }`}
    >
      {failed ? (
        <span className="flex h-full w-full items-center justify-center text-ink-3">
          <IconImagePlaceholder size={36} />
        </span>
      ) : file.fileType === 'video' ? (
        <video
          src={photoUrl(file.filePath)}
          muted
          playsInline
          preload="metadata"
          aria-label={file.fileName}
          onLoadedMetadata={(event) => {
            const video = event.currentTarget
            reportSize(video.videoWidth, video.videoHeight)
            setLoaded(true)
            video.currentTime = 0.1
          }}
          onError={() => setFailed(true)}
          className={`h-full w-full bg-black object-cover transition-opacity duration-300 ${
            loaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : (
        <img
          src={thumbnailUrl(file.filePath, 'high')}
          alt={file.fileName}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={(event) => {
            const image = event.currentTarget
            reportSize(image.naturalWidth, image.naturalHeight)
            setLoaded(true)
          }}
          onError={() => setFailed(true)}
          className={`h-full w-full object-cover transition-[opacity,transform] duration-300 ease-out group-hover:scale-[1.03] ${
            loaded ? 'opacity-100 scale-100' : 'opacity-0 scale-[1.02]'
          }`}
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

/** 沉浸瀑布流：真瀑布流绝对布局，加载补比例与响应式重排都走过渡，避免位置瞬跳 */
export function MasonryGalleryView({
  files,
  onOpen,
  onToggleFavorite,
  onLoadMore,
  loadingMore,
  density = 'md',
  selection
}: GalleryViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const pendingRatios = useRef(new Map<number, number>())
  const rafRef = useRef<number | null>(null)
  const [layoutWidth, setLayoutWidth] = useState(0)
  const [layoutDensity, setLayoutDensity] = useState<GalleryDensity>(density)
  const [ratios, setRatios] = useState<Record<number, number>>({})
  const [animate, setAnimate] = useState(false)
  const [staggering, setStaggering] = useState(false)
  const [visible, setVisible] = useState<PlacedItem[]>([])
  const [renderedIds, setRenderedIds] = useState<number[]>([])
  const renderedIdsRef = useRef<number[]>([])
  /** 当前挂载目标（视口 + 预加载带），用于取消已出队但又被召回的卸载 */
  const targetRef = useRef<Set<number>>(new Set())
  const queueRef = useRef<{ adds: number[]; removes: number[] }>({ adds: [], removes: [] })
  const queueFrame = useRef<number | null>(null)
  const scrollerRef = useRef<HTMLElement | null>(null)
  const layoutRef = useRef<{ columns: PlacedItem[][]; byId: Map<number, PlacedItem>; height: number }>({
    columns: [],
    byId: new Map(),
    height: 0
  })
  const visibleFrame = useRef<number | null>(null)
  const measuredWidth = useRef(0)
  const staggerTimer = useRef<number | null>(null)
  const densityRef = useRef<GalleryDensity>(density)
  densityRef.current = density
  /** 已落位宽度/密度，用于跳过无变化的重复落位 */
  const appliedWidth = useRef(0)
  const appliedDensity = useRef<GalleryDensity>(density)
  /** 缩放/落位状态机：缩放期间冻结，移动结束后再处理积压 */
  const resizing = useRef(false)
  const animating = useRef(false)
  const pendingReflow = useRef(false)
  const queueDelayTimer = useRef<number | null>(null)
  /** 最大化/还原的释放信号可能先于 resize 事件到达：等这一批 resize 结束后再落位 */
  const releaseBeforeResize = useRef(false)
  const releaseBurstTimer = useRef<number | null>(null)
  const queueReflowRef = useRef<() => void>(() => {})

  useLayoutEffect(() => {
    const width = containerRef.current?.clientWidth ?? 0
    measuredWidth.current = width
    appliedWidth.current = width
    setLayoutWidth(width)
  }, [])

  useEffect(() => {
    const frame = requestAnimationFrame(() => setAnimate(true))
    return () => cancelAnimationFrame(frame)
  }, [])

  useEffect(() => {
    return () => {
      if (staggerTimer.current !== null) window.clearTimeout(staggerTimer.current)
      if (queueDelayTimer.current !== null) window.clearTimeout(queueDelayTimer.current)
      if (releaseBurstTimer.current !== null) window.clearTimeout(releaseBurstTimer.current)
    }
  }, [])

  // 整批一起重排：可见卡片按 10ms 顺序启动，不再分组等待
  useEffect(() => {
    if (!staggering) return
    if (staggerTimer.current !== null) window.clearTimeout(staggerTimer.current)
    staggerTimer.current = window.setTimeout(
      () => {
        staggerTimer.current = null
        setStaggering(false)
        animating.current = false
        // 移动过程中积压了新的落位：本轮结束后延迟 30ms 再处理
        if (pendingReflow.current) {
          pendingReflow.current = false
          if (queueDelayTimer.current !== null) window.clearTimeout(queueDelayTimer.current)
          queueDelayTimer.current = window.setTimeout(() => {
            queueDelayTimer.current = null
            queueReflowRef.current()
          }, 30)
        }
      },
      Math.max(0, visible.length - 1) * CARD_STAGGER_MS + TRANSITION_MS + 120
    )
    return () => {
      if (staggerTimer.current !== null) {
        window.clearTimeout(staggerTimer.current)
        staggerTimer.current = null
      }
    }
  }, [staggering, visible.length])

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const onRatio = useCallback((id: number, ratio: number): void => {
    pendingRatios.current.set(id, ratio)
    if (rafRef.current !== null) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      const pending = new Map(pendingRatios.current)
      pendingRatios.current.clear()
      if (pending.size === 0) return
      setRatios((prev) => {
        let changed = false
        const next = { ...prev }
        for (const [key, value] of pending) {
          if (next[key] !== value) {
            next[key] = value
            changed = true
          }
        }
        return changed ? next : prev
      })
    })
  }, [])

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
  }, [onLoadMore, files.length === 0])

  const layout = useMemo(() => {
    // 视图处于 display:none（非激活视图常驻挂载）时 clientWidth 为 0：
    // 返回空布局，避免全部卡片被判定为"可见"而逐帧挂载成 DOM
    if (layoutWidth <= 0) {
      return { columns: [] as PlacedItem[][], byId: new Map<number, PlacedItem>(), height: 0 }
    }
    const { columns, gap } = layoutConfig(layoutDensity, layoutWidth)
    const cardWidth = layoutWidth > 0 ? (layoutWidth - gap * (columns - 1)) / columns : 0
    const columnHeights = new Array<number>(columns).fill(0)
    const placed: PlacedItem[][] = Array.from({ length: columns }, () => [])
    const byId = new Map<number, PlacedItem>()
    files.forEach((file, index) => {
      const ratio =
        fileRatio(file) ?? ratios[file.id] ?? (file.fileType === 'video' ? 16 / 9 : 1)
      const cardHeight = cardWidth / ratio
      let column = 0
      for (let i = 1; i < columns; i += 1) {
        if ((columnHeights[i] ?? 0) < (columnHeights[column] ?? 0)) column = i
      }
      const top = columnHeights[column] ?? 0
      const item: PlacedItem = {
        file,
        index,
        left: column * (cardWidth + gap),
        top,
        width: cardWidth,
        height: cardHeight
      }
      placed[column]?.push(item)
      byId.set(file.id, item)
      columnHeights[column] = top + cardHeight + gap
    })
    return {
      columns: placed,
      byId,
      height: Math.max(0, Math.max(...columnHeights) - gap)
    }
  }, [files, ratios, layoutDensity, layoutWidth])

  layoutRef.current = layout

  const updateVisible = useCallback((): void => {
    const container = containerRef.current
    const scroller = scrollerRef.current
    if (!container || !scroller) return
    const containerRect = container.getBoundingClientRect()
    const scrollerRect = scroller.getBoundingClientRect()
    const margin = Math.max(VIEW_OVERSCAN, scrollerRect.height * PRELOAD_VIEWPORTS)
    const top = Math.max(0, scrollerRect.top - containerRect.top) - margin
    const bottom =
      Math.min(containerRect.height, scrollerRect.bottom - containerRect.top) + margin
    const next: PlacedItem[] = []
    for (const column of layoutRef.current.columns) {
      let lo = 0
      let hi = column.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        const item = column[mid]
        if (!item) break
        if (item.top + item.height < top) lo = mid + 1
        else hi = mid
      }
      for (let i = lo; i < column.length; i += 1) {
        const item = column[i]
        if (!item || item.top > bottom) break
        next.push(item)
      }
    }
    next.sort((a, b) => a.index - b.index)
    setVisible((prev) => {
      if (
        prev.length === next.length &&
        prev.every((item, position) => item.file.id === next[position]?.file.id)
      ) {
        return prev
      }
      return next
    })
  }, [])

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    const scroller = container.closest('[data-gallery-scroll]') as HTMLElement | null
    scrollerRef.current = scroller
    updateVisible()
    if (!scroller) return
    const onScroll = (): void => {
      if (visibleFrame.current !== null) return
      visibleFrame.current = requestAnimationFrame(() => {
        visibleFrame.current = null
        updateVisible()
      })
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      if (visibleFrame.current !== null) {
        cancelAnimationFrame(visibleFrame.current)
        visibleFrame.current = null
      }
    }
  }, [updateVisible])

  useLayoutEffect(() => {
    updateVisible()
  }, [layout, updateVisible])

  const queueReflow = useCallback((): void => {
    const width = measuredWidth.current
    if (width <= 0) return
    const nextDensity = densityRef.current
    if (
      Math.abs(width - appliedWidth.current) <= 0.5 &&
      nextDensity === appliedDensity.current
    ) {
      // 仅高度变化或重复通知：只按新视口重算挂载范围
      updateVisible()
      return
    }
    // 上一轮移动未结束：记下积压，结束后延迟 30ms 再处理
    if (animating.current) {
      pendingReflow.current = true
      return
    }
    animating.current = true
    pendingReflow.current = false
    appliedWidth.current = width
    appliedDensity.current = nextDensity
    setLayoutWidth(width)
    setLayoutDensity(nextDensity)
    setStaggering(true)
  }, [updateVisible])
  queueReflowRef.current = queueReflow

  useEffect(() => {
    if (density === appliedDensity.current) return
    queueReflow()
  }, [density, queueReflow])

  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width ?? 0
      if (Math.abs(measuredWidth.current - next) <= 0.5) return
      measuredWidth.current = next
      // 缩放期间只记录宽度；等窗口缩放结束统一落位
      if (resizing.current) return
      queueReflow()
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [queueReflow])

  useEffect(() => {
    // 缩放结束以鼠标释放为准：resized 仅在松开时触发；mouseup/最大化回推作为补充
    const finishResize = (): void => {
      if (!resizing.current) return
      resizing.current = false
      releaseBeforeResize.current = false
      queueReflow()
    }
    const armReleaseBurst = (): void => {
      if (releaseBurstTimer.current !== null) window.clearTimeout(releaseBurstTimer.current)
      releaseBurstTimer.current = window.setTimeout(() => {
        releaseBurstTimer.current = null
        // 释放后没有等到 resize 事件：清掉标记，避免影响下一次拖拽
        if (!resizing.current) {
          releaseBeforeResize.current = false
          return
        }
        finishResize()
      }, 120)
    }
    const onResize = (): void => {
      resizing.current = true
      // 缩放期间积压的落位作废，结束后按最新宽度处理
      pendingReflow.current = false
      if (queueDelayTimer.current !== null) {
        window.clearTimeout(queueDelayTimer.current)
        queueDelayTimer.current = null
      }
      // 释放信号先到（最大化/还原）：等这批 resize 结束后再落位
      if (releaseBeforeResize.current) armReleaseBurst()
    }
    const onRelease = (): void => {
      if (resizing.current) {
        finishResize()
        return
      }
      releaseBeforeResize.current = true
      armReleaseBurst()
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('mouseup', onRelease)
    const bridge = typeof window === 'undefined' ? undefined : window.msm
    const offResized = bridge?.on ? bridge.on('window:resized', onRelease) : undefined
    const offState = bridge?.on ? bridge.on('window:state', onRelease) : undefined
    return () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('mouseup', onRelease)
      offResized?.()
      offState?.()
      if (releaseBurstTimer.current !== null) {
        window.clearTimeout(releaseBurstTimer.current)
        releaseBurstTimer.current = null
      }
      releaseBeforeResize.current = false
    }
  }, [queueReflow])

  const drainQueue = useCallback((): void => {
    queueFrame.current = null
    const queue = queueRef.current
    const adds: number[] = []
    while (adds.length < 8 && queue.adds.length > 0) {
      const id = queue.adds.shift()
      if (id !== undefined && targetRef.current.has(id)) adds.push(id)
    }
    const removes: number[] = []
    while (removes.length < 8 && queue.removes.length > 0) {
      const id = queue.removes.shift()
      // 已出队但重新进入预加载带：取消卸载，直接复用
      if (id !== undefined && !targetRef.current.has(id)) removes.push(id)
    }
    if (adds.length > 0 || removes.length > 0) {
      setRenderedIds((prev) => {
        const removeSet = new Set(removes)
        const next = prev.filter((id) => !removeSet.has(id))
        for (const id of adds) if (!next.includes(id)) next.push(id)
        renderedIdsRef.current = next
        return next
      })
    }
    if (queue.adds.length > 0 || queue.removes.length > 0) {
      queueFrame.current = requestAnimationFrame(drainQueue)
    }
  }, [])

  // 屏幕当作队列：窗口内即时挂载，窗口上下各预留一个视口作为预加载带；
  // 预加载带内的卡片保持挂载，只有彻底离开才卸载，缩放时可原地复用
  useEffect(() => {
    const target = new Set(visible.map((item) => item.file.id))
    targetRef.current = target
    const current = renderedIdsRef.current
    const currentSet = new Set(current)
    queueRef.current = {
      adds: visible.filter((item) => !currentSet.has(item.file.id)).map((item) => item.file.id),
      removes: current.filter((id) => !target.has(id))
    }
    if (queueFrame.current === null) queueFrame.current = requestAnimationFrame(drainQueue)
  }, [visible, drainQueue])

  useEffect(() => {
    return () => {
      if (queueFrame.current !== null) {
        cancelAnimationFrame(queueFrame.current)
        queueFrame.current = null
      }
    }
  }, [])

  const renderedItems = useMemo(() => {
    return renderedIds
      .map((id) => layout.byId.get(id))
      .filter((item): item is PlacedItem => item !== undefined)
      .sort((a, b) => a.index - b.index)
  }, [renderedIds, layout])

  const selectable = selection?.enabled === true

  return (
    <div ref={containerRef} className="w-full overflow-x-clip">
      {files.length === 0 ? (
        <div className="flex h-full min-h-60 flex-col items-center justify-center gap-3 text-ink-3">
          <IconScan size={40} />
          <p className="text-sm">图库为空</p>
          <p className="text-xs">点击上方「扫描」从游戏目录导入照片与视频</p>
        </div>
      ) : (
        <>
      <div
        className={`relative w-full ${
          animate
            ? 'transition-[height] duration-[480ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
            : ''
        }`}
        style={{ height: layout.height }}
      >
        {renderedItems.map((item, position) => (
          <div
            key={item.file.id}
            className={`absolute left-0 top-0 ${animate ? TRANSITION : ''}`}
            style={{
              width: item.width,
              height: item.height,
              transform: `translate3d(${item.left}px, ${item.top}px, 0)`,
              transitionDelay: staggering ? `${position * CARD_STAGGER_MS}ms` : '0ms'
            }}
          >
            <MasonryCard
              file={item.file}
              onRatio={(ratio) => onRatio(item.file.id, ratio)}
              selectable={selectable}
              selected={selectable && (selection?.selectedIds.includes(item.file.id) ?? false)}
              onOpen={() => onOpen(item.file)}
              onToggleFavorite={() => onToggleFavorite(item.file)}
              onToggleSelect={() => selection?.onToggle(item.file.id)}
            />
          </div>
        ))}
      </div>
      <div ref={sentinelRef} className="h-8" />
      <div className="py-3 text-center text-xs text-ink-3">
        {loadingMore ? '加载更多…' : ''}
      </div>
        </>
      )}
    </div>
  )
}
