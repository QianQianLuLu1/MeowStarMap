import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useGalleryViews, useShellChrome, useShellStatus } from '@shared/plugin-ui/contexts'
import type { GalleryDensity } from '@shared/plugin-sdk'
import { ImmersiveGlass } from '@shared/plugin-ui/immersive-glass'
import { IconList, IconScan } from '@shared/plugin-ui/icons'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { DetailOverlay } from './gallery/DetailOverlay'
import { SelectionBar } from './gallery/SelectionBar'
import { GalleryToolbar, GalleryViewCapsule } from './gallery/GalleryToolbar'
import { HeroCarousel } from './gallery/HeroCarousel'
import { useCategories } from './gallery/use-categories'
import {
  DEFAULT_GALLERY_QUERY,
  useGalleryMedia,
  type GalleryQuery
} from './gallery/use-gallery-media'
import { useMediaActions } from './gallery/use-media-actions'
import { useGalleryFacets } from './gallery/use-gallery-facets'
import { useWheelScroll } from './gallery/use-wheel-scroll'
import { useScanner } from './gallery/use-scanner'

const DENSITY_KEY = 'msm.ui.gallery-density'

function readDensity(): GalleryDensity {
  try {
    const value = window.localStorage.getItem(DENSITY_KEY)
    return value === 'sm' || value === 'lg' ? value : 'md'
  } catch {
    return 'md'
  }
}

function GridSkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-3">
      {Array.from({ length: 12 }, (_, index) => (
        <div
          key={index}
          className="aspect-square animate-pulse rounded-2xl bg-hover-strong"
        />
      ))}
    </div>
  )
}

export function GalleryPage() {
  const [query, setQuery] = useState<GalleryQuery>(DEFAULT_GALLERY_QUERY)
  const [detailId, setDetailId] = useState<number | null>(null)
  const [density, setDensity] = useState<GalleryDensity>(readDensity)
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const media = useGalleryMedia(query)
  const scanner = useScanner()
  const actions = useMediaActions()
  const categories = useCategories()
  const facets = useGalleryFacets()
  const { views, activeViewId } = useGalleryViews()
  const { revealChrome, openPage, activePageId, mediaActions } = useShellChrome()
  const scrollRef = useRef<HTMLDivElement | null>(null)
  useWheelScroll(scrollRef)
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const floatingBarRef = useRef<HTMLDivElement | null>(null)
  const enterFromRef = useRef<{ left: number; top: number; width: number; height: number } | null>(
    null
  )
  const [toolbarFloating, setToolbarFloating] = useState(false)
  const [barEntering, setBarEntering] = useState(false)
  const [dockMode, setDockMode] = useState<'filters' | 'views'>('filters')
  const filtersContentRef = useRef<HTMLDivElement | null>(null)
  const viewsContentRef = useRef<HTMLDivElement | null>(null)
  const [dockWidths, setDockWidths] = useState({ filters: 0, views: 0 })
  const heroRef = useRef<HTMLDivElement | null>(null)
  const programmaticRef = useRef<number | null>(null)
  const programmaticTimerRef = useRef<number | null>(null)
  /** 页面切换由滚动触发时置位：此时不能再补一次程序化滚动，否则会和用户滚动打架 */
  const scrollDrivenRef = useRef(false)

  useLayoutEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
  }, [])

  // 工具栏完全滚出视口上方后收进悬浮菜单；回到原位（或还在首屏下方）时自动收起
  useEffect(() => {
    const scroller = scrollRef.current
    const toolbar = toolbarRef.current
    if (!scroller || !toolbar) return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (!entry) return
        const rootTop = entry.rootBounds?.top ?? scroller.getBoundingClientRect().top
        setToolbarFloating(!entry.isIntersecting && entry.boundingClientRect.bottom <= rootTop)
      },
      { root: scroller, threshold: 0 }
    )
    observer.observe(toolbar)
    return () => observer.disconnect()
  }, [])

  // 悬浮栏出现时：从原工具栏的最后位置做 FLIP 过渡（只动 transform/opacity）
  useLayoutEffect(() => {
    if (!toolbarFloating) {
      setBarEntering(false)
      setDockMode('filters')
      return
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const rect = toolbarRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || rect.height <= 0) return
    enterFromRef.current = {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height
    }
    setBarEntering(true)
  }, [toolbarFloating])

  useLayoutEffect(() => {
    if (!barEntering) return
    const element = floatingBarRef.current
    const from = enterFromRef.current
    if (!element || !from) {
      setBarEntering(false)
      return
    }
    const rect = element.getBoundingClientRect()
    element.style.transformOrigin = 'top left'
    element.style.willChange = 'transform, opacity'
    element.style.transition = 'none'
    element.style.transform = `translate(${from.left - rect.left}px, ${
      from.top - rect.top
    }px) scale(${from.width / rect.width}, ${from.height / rect.height})`
    element.style.opacity = '0.65'
    const frame = requestAnimationFrame(() => {
      element.style.transition =
        'transform 360ms cubic-bezier(0.2,0,0,1), opacity 360ms cubic-bezier(0.2,0,0,1)'
      element.style.transform = 'none'
      element.style.opacity = '1'
    })
    const timer = window.setTimeout(() => {
      element.style.transition = ''
      element.style.transform = ''
      element.style.opacity = ''
      element.style.transformOrigin = ''
      element.style.willChange = ''
      setBarEntering(false)
    }, 420)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [barEntering])

  // 量出两块胶囊的内容宽度，收缩/展开才能在真实宽度之间推拉
  useLayoutEffect(() => {
    const filters = filtersContentRef.current?.scrollWidth ?? 0
    const views = viewsContentRef.current?.scrollWidth ?? 0
    setDockWidths((prev) =>
      Math.abs(prev.filters - filters) <= 0.5 && Math.abs(prev.views - views) <= 0.5
        ? prev
        : { filters, views }
    )
  })

  // 点菜单切页（首页/画廊共用同一个滚动面）：平滑滚到对应段落，动画期间不反写高亮
  useEffect(() => {
    if (scrollDrivenRef.current) {
      scrollDrivenRef.current = false
      return
    }
    const scroller = scrollRef.current
    if (!scroller) return
    const heroHeight = heroRef.current?.offsetHeight ?? scroller.clientHeight
    const target = activePageId === 'core:gallery' ? heroHeight : 0
    if (Math.abs(scroller.scrollTop - target) <= 2) return
    programmaticRef.current = target
    if (programmaticTimerRef.current !== null) window.clearTimeout(programmaticTimerRef.current)
    programmaticTimerRef.current = window.setTimeout(() => {
      programmaticTimerRef.current = null
      // 只清自己设的目标：快速连续切页时旧超时不得清掉新目标
      if (programmaticRef.current === target) programmaticRef.current = null
    }, 900)
    scroller.scrollTo({ top: target, behavior: 'smooth' })
    return () => {
      if (programmaticTimerRef.current !== null) {
        window.clearTimeout(programmaticTimerRef.current)
        programmaticTimerRef.current = null
        if (programmaticRef.current === target) programmaticRef.current = null
      }
    }
  }, [activePageId])

  // 滚动：首次下滑展开菜单；首页整屏滑出窗口后才把高亮切到画廊（中间态仍算首页）
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    let raf = 0
    const update = (): void => {
      raf = 0
      const top = scroller.scrollTop
      if (top > 8) revealChrome()
      const target = programmaticRef.current
      if (target !== null) {
        if (Math.abs(top - target) <= 2) programmaticRef.current = null
        return
      }
      const heroHeight = heroRef.current?.offsetHeight ?? scroller.clientHeight
      if (top >= heroHeight - 1) {
        if (activePageId !== 'core:gallery') {
          scrollDrivenRef.current = true
          openPage('core:gallery')
        }
      } else if (activePageId !== 'core:home') {
        scrollDrivenRef.current = true
        openPage('core:home')
      }
    }
    const onScroll = (): void => {
      if (!raf) raf = requestAnimationFrame(update)
    }
    update()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [revealChrome, openPage, activePageId])



  const changeDensity = (next: GalleryDensity): void => {
    setDensity(next)
    try {
      window.localStorage.setItem(DENSITY_KEY, next)
    } catch {
      // 存储不可用时仅当前会话生效
    }
  }

  const detailIndex = detailId === null ? -1 : media.files.findIndex((file) => file.id === detailId)
  const detailFile = detailIndex >= 0 ? media.files[detailIndex] : undefined

  useEffect(() => {
    if (detailId !== null && detailIndex < 0) setDetailId(null)
  }, [detailId, detailIndex])

  useShellStatus(
    useMemo(() => {
      const active = activePageId === 'core:gallery'
      const base = media.loading
        ? '加载中…'
        : media.total !== null
          ? `共 ${media.total} 项 · 图片 ${media.typeCounts?.image ?? 0} · 视频 ${
              media.typeCounts?.video ?? 0
            }`
          : `已加载 ${media.files.length} 项`
      const left = !active ? '' : scanner.running ? `${base} · 扫描中 ${scanner.status?.saved ?? 0}` : base
      const right = active && media.error ? `错误：${media.error}` : ''
      return { left, right }
    }, [
      activePageId,
      media.loading,
      media.total,
      media.typeCounts,
      media.files.length,
      media.error,
      scanner.running,
      scanner.status
    ])
  )

  const handleToggleFavorite = (file: MediaFileDto): void => media.toggleFavorite(file)
  const handleOpen = (file: MediaFileDto): void => setDetailId(file.id)
  /** 移到回收站只标记软删，不碰磁盘文件；先关详情再执行，避免停留在已消失的条目上 */
  const handleTrash = (file: MediaFileDto): void => {
    setDetailId(null)
    void actions.trash([file.id])
  }
  /** 分类赋值：先本地更新，失败回滚（避免整页重载丢失滚动位置） */
  const handleSetCategory = (categoryId: number | null): void => {
    if (!detailFile) return
    const id = detailFile.id
    const previous = detailFile.categoryId
    media.patchFile(id, { categoryId })
    void actions.setCategory(id, categoryId).then((ok) => {
      if (!ok) media.patchFile(id, { categoryId: previous })
    })
  }

  const exitSelection = (): void => {
    setSelecting(false)
    setSelectedIds([])
  }
  const toggleSelecting = (): void => {
    if (selecting) exitSelection()
    else setSelecting(true)
  }
  const toggleSelection = (id: number): void => {
    setSelectedIds((ids) => (ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]))
  }
  const selectedFiles = useMemo(
    () => media.files.filter((file) => selectedIds.includes(file.id)),
    [media.files, selectedIds]
  )
  const allLoadedSelected = media.files.length > 0 && selectedFiles.length >= media.files.length
  const toggleSelectAll = (): void => {
    setSelectedIds(allLoadedSelected ? [] : media.files.map((file) => file.id))
  }
  const trashSelected = (): void => {
    const ids = [...selectedIds]
    exitSelection()
    void actions.trash(ids)
  }

  // 列表刷新/删除后剔除已不存在的选择，避免动作拿到过期条目
  useEffect(() => {
    if (!selecting) return
    setSelectedIds((ids) => {
      const alive = new Set(media.files.map((file) => file.id))
      const next = ids.filter((id) => alive.has(id))
      return next.length === ids.length ? ids : next
    })
  }, [media.files, selecting])

  useEffect(() => {
    if (!selecting) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      setSelecting(false)
      setSelectedIds([])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selecting])

  const toolbarProps = {
    query,
    onChange: (patch: Partial<GalleryQuery>) => setQuery((prev) => ({ ...prev, ...patch })),
    categories: categories.categories,
    facets,
    density,
    onDensityChange: changeDensity,
    selecting,
    onToggleSelecting: toggleSelecting
  }

  return (
    <section className="relative h-full">
      <div ref={scrollRef} data-gallery-scroll className="h-full overflow-y-auto">
        <div ref={heroRef} className="h-full">
          <HeroCarousel files={media.files} scrollRef={scrollRef} />
        </div>
        <div
          style={{ marginLeft: 'calc(var(--shell-inset-left, 0px) + 12px)' }}
          className="msm-surface-glass relative mr-3 mb-10 mt-14 rounded-[22px] p-5"
        >
      <div ref={toolbarRef}>
        <GalleryToolbar {...toolbarProps} />
      </div>
      {(media.error ?? actions.error) && (
        <div className="mb-2 rounded-md border border-danger/40 bg-[var(--danger-bg)] px-3 py-2 text-xs text-danger">
          {media.error ?? actions.error}
        </div>
      )}
      <div>
        {media.loading ? (
          <GridSkeleton />
        ) : views.length === 0 ? (
          <div className="flex h-full items-center justify-center text-sm text-ink-3">
            未注册任何图库视图
          </div>
        ) : (
          views.map((view) => {
            const ViewComponent = view.component
            return (
              <div key={view.id} className={view.id === activeViewId ? '' : 'hidden'}>
                <ViewComponent
                  files={media.files}
                  onOpen={handleOpen}
                  onToggleFavorite={handleToggleFavorite}
                  onLoadMore={media.loadMore}
                  loadingMore={media.loadingMore}
                  density={density}
                  selection={
                    selecting
                      ? { enabled: true, selectedIds, onToggle: toggleSelection }
                      : undefined
                  }
                />
              </div>
            )
          })
        )}
      </div>
        </div>
      </div>
      {toolbarFloating && !selecting && (
        <div
          className="fixed z-40 flex items-center gap-2"
          style={{
            bottom: 44,
            left: 'calc(50vw + var(--shell-inset-left, 0px) * 0.5)',
            transform: 'translateX(-50%)',
            maxWidth: 'calc(100vw - var(--shell-inset-left, 0px) - 36px)'
          }}
        >
          <ImmersiveGlass
            ref={(node) => {
              floatingBarRef.current = node
            }}
            className="relative h-12 shrink-0 overflow-hidden rounded-full"
            style={{
              maxWidth: dockMode === 'filters' ? dockWidths.filters || 800 : 48,
              transition: 'max-width 320ms cubic-bezier(0.2,0,0,1)'
            }}
          >
            <div
              ref={filtersContentRef}
              className={`flex h-12 w-max items-center px-1.5 transition-opacity duration-200 ${
                dockMode === 'filters' ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <GalleryToolbar {...toolbarProps} showLayout={false} variant="floating" />
            </div>
            <button
              type="button"
              title="筛选"
              onClick={() => setDockMode('filters')}
              className={`absolute inset-0 flex items-center justify-center rounded-full text-ink-2 transition-opacity duration-200 hover:text-ink ${
                dockMode === 'filters' ? 'pointer-events-none opacity-0' : 'opacity-100'
              }`}
            >
              <IconList size={17} />
            </button>
          </ImmersiveGlass>
          <ImmersiveGlass
            className="relative h-12 shrink-0 overflow-hidden rounded-full"
            style={{
              maxWidth: dockMode === 'views' ? dockWidths.views || 520 : 48,
              transition: 'max-width 320ms cubic-bezier(0.2,0,0,1)'
            }}
          >
            <div
              ref={viewsContentRef}
              className={`flex h-12 w-max items-center px-2 transition-opacity duration-200 ${
                dockMode === 'views' ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <GalleryViewCapsule
                scanner={scanner}
                onRefresh={media.reload}
                density={density}
                onDensityChange={changeDensity}
              />
            </div>
            <button
              type="button"
              title="扫描与视图"
              onClick={() => setDockMode('views')}
              className={`absolute inset-0 flex items-center justify-center rounded-full text-ink-2 transition-opacity duration-200 hover:text-ink ${
                dockMode === 'views' ? 'pointer-events-none opacity-0' : 'opacity-100'
              }`}
            >
              <IconScan size={17} />
            </button>
          </ImmersiveGlass>
        </div>
      )}
      {selecting && (
        <SelectionBar
          files={selectedFiles}
          loadedCount={media.files.length}
          actions={mediaActions}
          onClear={exitSelection}
          onSelectAll={toggleSelectAll}
          onTrash={trashSelected}
        />
      )}
      {detailFile && (
        <DetailOverlay
          file={detailFile}
          hasPrev={detailIndex > 0}
          hasNext={detailIndex < media.files.length - 1}
          onPrev={() => {
            const prev = media.files[detailIndex - 1]
            if (prev) setDetailId(prev.id)
          }}
          onNext={() => {
            const next = media.files[detailIndex + 1]
            if (next) setDetailId(next.id)
          }}
          onClose={() => setDetailId(null)}
          onToggleFavorite={() => handleToggleFavorite(detailFile)}
          onDelete={() => handleTrash(detailFile)}
          categories={categories.categories}
          onSetCategory={handleSetCategory}
          onPatch={(patch) => media.patchFile(detailFile.id, patch)}
        />
      )}
    </section>
  )
}
