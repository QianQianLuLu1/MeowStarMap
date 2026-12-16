// @core-change: 仅向内置视图传递缩略图容器，避免详情动画读取扩展自绘内容。
import { cancelFrame, frame } from 'motion'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useGalleryViews, useShellChrome, useShellStatus } from '@shared/plugin-ui/contexts'
import type { GalleryDensity } from '@shared/plugin-sdk'
import { ImmersiveGlass } from '@shared/plugin-ui/immersive-glass'
import { IconClose, IconList, IconScan } from '@shared/plugin-ui/icons'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { Feedback, MotionPresence, MotionSurface, useMotionSettings } from '@plugins/core-ui/motion'
import { DetailOverlay } from './gallery/DetailOverlay'
import { SelectionBar } from './gallery/SelectionBar'
import { FloatingDock } from './gallery/FloatingDock'
import { GalleryToolbar, GalleryViewCapsule } from './gallery/GalleryToolbar'
import { isHeroAtTop, reanchorGalleryScroll, resolveScrollPage } from './gallery/gallery-scroll'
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
type GalleryNotice = { kind: 'error' | 'success'; message: string }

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
    <div
      role="status"
      aria-label="正在加载图库"
      className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-3"
    >
      {Array.from({ length: 12 }, (_, index) => (
        <div
          key={index}
          data-msm-motion="feedback"
          className="aspect-square rounded-2xl bg-hover-strong [html[data-motion-feedback=full]_&]:animate-pulse"
        />
      ))}
    </div>
  )
}

// 侧栏只改变可用宽度，视口观察器独立更新布局，避免重建整页。
export const GalleryPage = memo(function GalleryPage() {
  const [query, setQuery] = useState<GalleryQuery>(DEFAULT_GALLERY_QUERY)
  const [detailId, setDetailId] = useState<number | null>(null)
  const [density, setDensity] = useState<GalleryDensity>(readDensity)
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [notice, setNotice] = useState<GalleryNotice | null>(null)
  const media = useGalleryMedia(query)
  const scanner = useScanner()
  const actions = useMediaActions()
  const categories = useCategories()
  const facets = useGalleryFacets()
  const { views, activeViewId } = useGalleryViews()
  const { revealChrome, openPage, activePageId, mediaActions } = useShellChrome()
  const galleryMotion = useMotionSettings().level('gallery')
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const scroll = useWheelScroll(scrollRef)
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const [toolbarFloating, setToolbarFloating] = useState(false)
  const [dockMode, setDockMode] = useState<'filters' | 'views'>('filters')
  const filtersContentRef = useRef<HTMLDivElement | null>(null)
  const viewsContentRef = useRef<HTMLDivElement | null>(null)
  const [dockWidths, setDockWidths] = useState({ filters: 0, views: 0 })
  /** 页面切换由滚动触发时置位：此时不能再补一次程序化滚动，否则会和用户滚动打架 */
  const scrollDrivenRef = useRef(false)

  // 工具栏完全滚出视口上方后收进悬浮菜单；回到原位（或还在首屏下方）时自动收起
  useEffect(() => {
    const scroller = scrollRef.current
    const toolbar = toolbarRef.current
    if (!scroller || !toolbar) return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1)
        if (!entry) return
        const rootTop = entry.rootBounds?.top ?? scroller.getBoundingClientRect().top
        setToolbarFloating(!entry.isIntersecting && entry.boundingClientRect.bottom <= rootTop)
      },
      { root: scroller, threshold: 0 }
    )
    observer.observe(toolbar)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (!toolbarFloating) setDockMode('filters')
  }, [toolbarFloating])

  useLayoutEffect(() => {
    const filters = filtersContentRef.current
    const views = viewsContentRef.current
    if (!toolbarFloating || selecting || !filters || !views) return
    const measure = () => {
      const next = { filters: filters.scrollWidth, views: views.scrollWidth }
      setDockWidths(prev => prev.filters === next.filters && prev.views === next.views ? prev : next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(filters)
    observer.observe(views)
    return () => observer.disconnect()
  }, [toolbarFloating, selecting])

  const mounted = useRef(false)
  useLayoutEffect(() => {
    if (scrollDrivenRef.current) {
      scrollDrivenRef.current = false
      return
    }
    // 从其他页面进入画廊时首帧就在画廊，避免先显示首页再滑过整屏。
    if (!mounted.current && scrollRef.current) {
      mounted.current = true
      scrollRef.current.scrollTop = activePageId === 'core:gallery' ? scrollRef.current.clientHeight : 0
      return
    }
    scroll.current?.go(activePageId === 'core:gallery')
  }, [activePageId, scroll])

  // 同一滚动面上的两个菜单入口只在越过边界时切换，保留少量回差。
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    let lastHeight = scroller.clientHeight
    const update = () => {
      const height = scroller.clientHeight
      const page = activePageId === 'core:gallery' ? 'core:gallery' : 'core:home'
      // 窗口高度变化时画廊段跟着段首重新锚定；否则停在段首会被新边界误判回首页
      if (height !== lastHeight) {
        const next = reanchorGalleryScroll(scroller.scrollTop, lastHeight, height, page)
        lastHeight = height
        if (next !== scroller.scrollTop) scroller.scrollTop = next
      }
      const top = scroller.scrollTop
      if (scroll.current?.navigating) return
      if (!isHeroAtTop(top)) revealChrome()
      const next = resolveScrollPage(top, height, page)
      if (activePageId !== next) {
        scrollDrivenRef.current = true
        openPage(next, { fromScroll: true })
      }
    }
    const request = () => frame.read(update)
    scroller.addEventListener('scroll', request, { passive: true })
    const observer = new ResizeObserver(request)
    observer.observe(scroller)
    request()
    return () => {
      observer.disconnect()
      scroller.removeEventListener('scroll', request)
      cancelFrame(update)
    }
  }, [revealChrome, openPage, activePageId, scroll])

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

  useEffect(() => {
    const result = scanner.lastResult
    if (!result) return
    setNotice({
      kind: result.success ? 'success' : 'error',
      message: result.message || (result.success ? `扫描完成，已保存 ${result.saved} 项` : '扫描失败')
    })
  }, [scanner.lastResult])

  useEffect(() => {
    if (media.error) setNotice({ kind: 'error', message: media.error })
  }, [media.error])

  useEffect(() => {
    if (actions.error) setNotice({ kind: 'error', message: actions.error })
  }, [actions.error])

  useEffect(() => {
    if (notice?.kind !== 'success') return
    const timer = window.setTimeout(() => setNotice(null), 3200)
    return () => window.clearTimeout(timer)
  }, [notice])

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
      const right = active && actions.busy ? '正在处理…' : ''
      return { left, right }
    }, [
      activePageId,
      media.loading,
      media.total,
      media.typeCounts,
      media.files.length,
      actions.busy,
      scanner.running,
      scanner.status
    ])
  )

  const handleToggleFavorite = media.toggleFavorite
  const handleOpen = useCallback((file: MediaFileDto) => setDetailId(file.id), [])
  const trash = async (ids: number[]): Promise<void> => {
    const affected = await actions.trash(ids)
    if (affected > 0) setNotice({ kind: 'success', message: `已将 ${affected} 项移到回收站` })
  }
  /** 移到回收站只标记软删，不碰磁盘文件；先关详情再执行，避免停留在已消失的条目上 */
  const handleTrash = (file: MediaFileDto): void => {
    setDetailId(null)
    void trash([file.id])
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
  const toggleSelection = useCallback((id: number) => {
    setSelectedIds((ids) => (ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]))
  }, [])
  const selection = useMemo(() => selecting
    ? { enabled: true, selectedIds, onToggle: toggleSelection } : undefined,
  [selecting, selectedIds, toggleSelection])
  const selectedFiles = useMemo(() => {
    if (!selectedIds.length) return []
    const selected = new Set(selectedIds)
    return media.files.filter(file => selected.has(file.id))
  }, [media.files, selectedIds])
  const allLoadedSelected = media.files.length > 0 && selectedFiles.length >= media.files.length
  const toggleSelectAll = (): void => {
    setSelectedIds(allLoadedSelected ? [] : media.files.map((file) => file.id))
  }
  const trashSelected = (): void => {
    const ids = [...selectedIds]
    exitSelection()
    void trash(ids)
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
      if (event.key !== 'Escape' || event.defaultPrevented) return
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

  const dockTransition =
    galleryMotion === 'full' ? 'max-width 320ms var(--msm-ease)' : 'none'

  return (
    <section className="relative h-full">
      <div ref={scrollRef} data-gallery-scroll className="h-full overflow-y-auto [overflow-anchor:none]">
        <div className="h-full">
          <HeroCarousel files={media.files} scrollRef={scrollRef} />
        </div>
        <div
          data-msm-inset=""
          style={{ marginLeft: 'calc(var(--msm-local-inset, 0px) + 12px)' }}
          className="msm-surface-glass relative mr-3 mb-10 mt-14 min-h-full rounded-[22px] p-5"
        >
          <div ref={toolbarRef} data-gallery-toolbar="">
            <GalleryToolbar {...toolbarProps} />
          </div>
          <div aria-busy={media.loading || media.loadingMore}>
            {media.loading && media.files.length === 0 ? (
              <GridSkeleton />
            ) : views.length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-ink-3">
                未注册任何图库视图
              </div>
            ) : (
              views.map((view) => {
                const ViewComponent = view.component
                return (
                  <div
                    key={view.id}
                    inert={media.loading}
                    data-msm-motion="gallery"
                    data-msm-extension={view.plugin !== 'meow-star-map.core-ui' ? '' : undefined}
                    className={
                      view.id !== activeViewId ? 'hidden' : view.plugin === 'meow-star-map.core-ui'
                        ? undefined
                        : 'transition-opacity duration-[var(--msm-load)] ease-[var(--msm-ease)] [@starting-style]:opacity-0'
                    }
                  >
                    <ViewComponent
                      files={media.files}
                      onOpen={handleOpen}
                      onToggleFavorite={handleToggleFavorite}
                      onLoadMore={media.loadMore}
                      loadingMore={media.loadingMore}
                      density={density}
                      selection={selection}
                    />
                  </div>
                )
              })
            )}
          </div>
        </div>
      </div>
      <MotionPresence>
        {toolbarFloating && !selecting && (
          <FloatingDock toolbar={toolbarRef}>
            <ImmersiveGlass
              className="relative h-12 shrink-0 overflow-hidden rounded-full"
              style={{
                maxWidth: dockMode === 'filters' ? dockWidths.filters || 800 : 48,
                transition: dockTransition
              }}
            >
              <div
                ref={filtersContentRef}
                data-msm-motion="gallery"
                inert={dockMode !== 'filters'}
                className={`flex h-12 w-max items-center px-1.5 transition-opacity duration-[var(--msm-quick)] ${
                  dockMode === 'filters' ? 'opacity-100' : 'opacity-0'
                }`}
              >
                <GalleryToolbar {...toolbarProps} showLayout={false} variant="floating" />
              </div>
              <button
                type="button"
                title="筛选"
                data-msm-motion="gallery"
                inert={dockMode === 'filters'}
                onClick={() => setDockMode('filters')}
                className={`absolute inset-0 flex items-center justify-center rounded-full text-ink-2 transition-opacity duration-[var(--msm-quick)] hover:text-ink ${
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
                transition: dockTransition
              }}
            >
              <div
                ref={viewsContentRef}
                data-msm-motion="gallery"
                inert={dockMode !== 'views'}
                className={`flex h-12 w-max items-center px-2 transition-opacity duration-[var(--msm-quick)] ${
                  dockMode === 'views' ? 'opacity-100' : 'opacity-0'
                }`}
              >
                <GalleryViewCapsule
                  scanner={scanner}
                  refreshing={media.loading}
                  onRefresh={media.reload}
                  density={density}
                  onDensityChange={changeDensity}
                />
              </div>
              <button
                type="button"
                title="扫描与视图"
                data-msm-motion="gallery"
                inert={dockMode === 'views'}
                onClick={() => setDockMode('views')}
                className={`absolute inset-0 flex items-center justify-center rounded-full text-ink-2 transition-opacity duration-[var(--msm-quick)] hover:text-ink ${
                  dockMode === 'views' ? 'pointer-events-none opacity-0' : 'opacity-100'
                }`}
              >
                <IconScan size={17} />
              </button>
            </ImmersiveGlass>
          </FloatingDock>
        )}
      </MotionPresence>
      <MotionPresence>
        {selecting && (
          <SelectionBar
            files={selectedFiles}
            loadedCount={media.files.length}
            actions={mediaActions}
            onClear={exitSelection}
            onSelectAll={toggleSelectAll}
            onTrash={trashSelected}
            onError={(message) => setNotice({ kind: 'error', message })}
          />
        )}
      </MotionPresence>
      <MotionPresence>
        {detailFile && (
          <DetailOverlay
            file={detailFile}
            gallery={views.find(view => view.id === activeViewId)?.plugin === 'meow-star-map.core-ui' ? scrollRef : undefined}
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
      </MotionPresence>
      <MotionPresence>
        {notice && (
          <MotionSurface
            group="feedback"
            preset="toast"
            className="app-no-drag fixed left-1/2 top-16 z-[65] flex max-w-[70vw] items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-2 shadow-lg"
            style={{ translate: '-50%' }}
          >
            <Feedback kind={notice.kind} className="min-w-0">{notice.message}</Feedback>
            <button
              type="button"
              title="关闭提示"
              onClick={() => setNotice(null)}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-hover"
            >
              <IconClose size={14} />
            </button>
          </MotionSurface>
        )}
      </MotionPresence>
    </section>
  )
})
