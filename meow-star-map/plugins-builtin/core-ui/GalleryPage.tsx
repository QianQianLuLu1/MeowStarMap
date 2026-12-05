import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useGalleryViews, useShellChrome, useShellStatus } from '@shared/plugin-ui/contexts'
import { invoke, type GalleryDensity } from '@shared/plugin-sdk'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { DetailOverlay } from './gallery/DetailOverlay'
import { GalleryToolbar } from './gallery/GalleryToolbar'
import { HeroCarousel } from './gallery/HeroCarousel'
import { useCategories } from './gallery/use-categories'
import { useInertialScroll } from './gallery/use-inertial-scroll'
import {
  DEFAULT_GALLERY_QUERY,
  useGalleryMedia,
  type GalleryQuery
} from './gallery/use-gallery-media'
import { useMediaActions } from './gallery/use-media-actions'
import { useGalleryFacets } from './gallery/use-gallery-facets'
import { useProfiles } from './use-profiles'
import { useScanner } from './gallery/use-scanner'
import { Select } from './components/Select'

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
  const [searchDraft, setSearchDraft] = useState('')
  const [detailId, setDetailId] = useState<number | null>(null)
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set())
  const [batchNotice, setBatchNotice] = useState<string | null>(null)
  const [density, setDensity] = useState<GalleryDensity>(readDensity)
  const media = useGalleryMedia(query)
  const scanner = useScanner()
  const actions = useMediaActions()
  const categories = useCategories()
  const facets = useGalleryFacets()
  const { profiles, reload: reloadProfiles } = useProfiles()
  const { views, activeViewId } = useGalleryViews()
  const { revealChrome, openPage, activePageId } = useShellChrome()
  const scrollRef = useRef<HTMLDivElement | null>(null)
  useInertialScroll(scrollRef)
  const heroRef = useRef<HTMLDivElement | null>(null)
  const programmaticRef = useRef<number | null>(null)
  /** 页面切换由滚动触发时置位：此时不能再补一次程序化滚动，否则会和用户滚动打架 */
  const scrollDrivenRef = useRef(false)

  useLayoutEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
  }, [])

  // 搜索输入防抖，避免每敲一个字都整页重查
  useEffect(() => {
    const keyword = searchDraft.trim()
    const timer = window.setTimeout(() => {
      setQuery((prev) => (prev.keyword === keyword ? prev : { ...prev, keyword }))
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchDraft])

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
    window.setTimeout(() => {
      if (programmaticRef.current !== null) programmaticRef.current = null
    }, 900)
    scroller.scrollTo({ top: target, behavior: 'smooth' })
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

  const activeView = views.find((view) => view.id === activeViewId) ?? views[0]
  const ViewComponent = activeView?.component

  const selection = useMemo(
    () => ({
      enabled: selectionMode,
      selectedIds: [...selectedIds],
      onToggle: (id: number): void => {
        setSelectedIds((prev) => {
          const next = new Set(prev)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }
    }),
    [selectionMode, selectedIds]
  )

  const exitSelection = (): void => {
    setSelectionMode(false)
    setSelectedIds(new Set())
  }

  const changeDensity = (next: GalleryDensity): void => {
    setDensity(next)
    try {
      window.localStorage.setItem(DENSITY_KEY, next)
    } catch {
      // 存储不可用时仅当前会话生效
    }
  }

  const selectedList = [...selectedIds]

  const handleBatchTrash = (): void => {
    if (selectedList.length === 0) return
    exitSelection()
    void actions.trash(selectedList)
  }

  const handleBatchFavorite = (favorite: boolean): void => {
    if (selectedList.length === 0) return
    void actions.setFavorite(selectedList, favorite).then((ok) => {
      if (ok) {
        for (const id of selectedList) media.patchFile(id, { isFavorite: favorite })
      }
      exitSelection()
    })
  }

  const handleBatchCategory = (categoryId: number | null): void => {
    if (selectedList.length === 0) return
    void (async () => {
      let ok = true
      for (const id of selectedList) {
        ok = (await actions.setCategory(id, categoryId)) && ok
      }
      if (ok) {
        for (const id of selectedList) media.patchFile(id, { categoryId })
      }
      exitSelection()
    })()
  }

  const handleBatchAccount = (accountUid: string): void => {
    if (!accountUid || selectedList.length === 0) return
    void (async () => {
      try {
        const result = await invoke('media:set-account', {
          ids: selectedList,
          accountUid
        })
        for (const id of selectedList) media.patchFile(id, { accountUid })
        setBatchNotice(`已转移 ${result.affected} 项到档案 ${accountUid}`)
        reloadProfiles()
        exitSelection()
      } catch (err) {
        setBatchNotice(err instanceof Error ? err.message : String(err))
      }
    })()
  }

  const handleBatchExport = (): void => {
    if (selectedList.length === 0) return
    void (async () => {
      try {
        const result = await invoke('media:export', { ids: selectedList })
        if (result.cancelled) return
        setBatchNotice(
          `已导出 ${result.exported} 项${result.failed.length ? `，失败 ${result.failed.length} 项` : ''}`
        )
        if (result.exported > 0) exitSelection()
      } catch (err) {
        setBatchNotice(err instanceof Error ? err.message : String(err))
      }
    })()
  }

  const handleBatchTransfer = (mode: 'copy' | 'move'): void => {
    if (selectedList.length === 0) return
    void (async () => {
      try {
        const result = await invoke('media:transfer', { ids: selectedList, mode })
        if (result.cancelled) return
        setBatchNotice(
          `${mode === 'move' ? '已移动' : '已复制'} ${result.affected} 项${
            result.failed.length ? `，失败 ${result.failed.length} 项` : ''
          }`
        )
        if (result.affected > 0 && mode === 'move') media.reload()
        exitSelection()
      } catch (err) {
        setBatchNotice(err instanceof Error ? err.message : String(err))
      }
    })()
  }

  const detailIndex = detailId === null ? -1 : media.files.findIndex((file) => file.id === detailId)
  const detailFile = detailIndex >= 0 ? media.files[detailIndex] : undefined

  useEffect(() => {
    if (detailId !== null && detailIndex < 0) setDetailId(null)
  }, [detailId, detailIndex])

  useShellStatus(
    useMemo(() => {
      const left = media.loading
        ? '加载中…'
        : media.total !== null
          ? `共 ${media.total} 项 · 图片 ${media.typeCounts?.image ?? 0} · 视频 ${
              media.typeCounts?.video ?? 0
            }`
          : `已加载 ${media.files.length} 项`
      const right = scanner.running
        ? `扫描中 · 已入库 ${scanner.status?.saved ?? 0}`
        : media.error
          ? `错误：${media.error}`
          : `${activeView?.label ?? '网格'}视图`
      return { left, right }
    }, [
      media.loading,
      media.total,
      media.typeCounts,
      media.files.length,
      media.error,
      scanner.running,
      scanner.status,
      activeView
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
      <GalleryToolbar
        query={query}
        onChange={(patch) => setQuery((prev) => ({ ...prev, ...patch }))}
        searchValue={searchDraft}
        onSearchChange={setSearchDraft}
        loadedCount={media.files.length}
        total={media.total}
        onRefresh={media.reload}
        scanner={scanner}
        categories={categories.categories}
        facets={facets}
        density={density}
        onDensityChange={changeDensity}
      />
      {(media.error ?? actions.error) && (
        <div className="mb-2 rounded-md border border-danger/40 bg-[var(--danger-bg)] px-3 py-2 text-xs text-danger">
          {media.error ?? actions.error}
        </div>
      )}
      {batchNotice && (
        <div className="mb-2 rounded-md border border-line bg-surface px-3 py-2 text-xs text-ink-2">
          {batchNotice}
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          onClick={() => (selectionMode ? exitSelection() : setSelectionMode(true))}
          className={`h-8 rounded-full border px-3 ${
            selectionMode
              ? 'border-accent bg-accent-soft text-accent-deep'
              : 'border-[var(--border-strong)] text-ink-2 hover:bg-hover'
          }`}
        >
          {selectionMode ? '退出选择' : '批量选择'}
        </button>
        {selectionMode && (
          <>
            <span className="text-ink-3">已选 {selectedIds.size} 项</span>
            <button
              type="button"
              disabled={selectedIds.size === 0 || actions.busy}
              onClick={handleBatchTrash}
              className="h-7 rounded-md border border-[var(--border-strong)] px-2.5 text-ink-2 hover:bg-hover disabled:opacity-40"
            >
              移到回收站
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0 || actions.busy}
              onClick={() => handleBatchFavorite(true)}
              className="h-7 rounded-md border border-[var(--border-strong)] px-2.5 text-ink-2 hover:bg-hover disabled:opacity-40"
            >
              收藏
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0 || actions.busy}
              onClick={() => handleBatchFavorite(false)}
              className="h-7 rounded-md border border-[var(--border-strong)] px-2.5 text-ink-2 hover:bg-hover disabled:opacity-40"
            >
              取消收藏
            </button>
            <Select
              aria-label="批量设置分类"
              value=""
              disabled={selectedIds.size === 0 || actions.busy}
              onChange={(event) => {
                const value = event.target.value
                if (value === '') return
                handleBatchCategory(value === '0' ? null : Number(value))
              }}
              className="h-8 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] px-3 text-xs text-ink-2 shadow-xs outline-none disabled:opacity-40"
            >
              <option value="">设置分类…</option>
              <option value="0">未分类</option>
              {categories.categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </Select>
            <button
              type="button"
              disabled={selectedIds.size === 0 || actions.busy}
              onClick={handleBatchExport}
              className="h-7 rounded-md border border-[var(--border-strong)] px-2.5 text-ink-2 hover:bg-hover disabled:opacity-40"
            >
              导出…
            </button>
            <Select
              aria-label="转移到档案"
              value=""
              disabled={selectedIds.size === 0 || actions.busy}
              onChange={(event) => {
                const value = event.target.value
                if (value) handleBatchAccount(value)
              }}
              className="h-8 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] px-3 text-xs text-ink-2 shadow-xs outline-none disabled:opacity-40"
            >
              <option value="">转移到档案…</option>
              {profiles.map((profile) => (
                <option key={profile.uid} value={profile.uid}>
                  {profile.nickname || profile.uid}
                </option>
              ))}
            </Select>
            <button
              type="button"
              disabled={selectedIds.size === 0 || actions.busy}
              onClick={() => handleBatchTransfer('copy')}
              className="h-7 rounded-md border border-[var(--border-strong)] px-2.5 text-ink-2 hover:bg-hover disabled:opacity-40"
            >
              复制到…
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0 || actions.busy}
              onClick={() => handleBatchTransfer('move')}
              className="h-7 rounded-md border border-[var(--border-strong)] px-2.5 text-ink-2 hover:bg-hover disabled:opacity-40"
            >
              移动到…
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set(media.files.map((file) => file.id)))}
              className="h-8 rounded-full px-3 text-ink-3 hover:bg-hover"
            >
              全选本页
            </button>
            <button
              type="button"
              onClick={() =>
                setSelectedIds(
                  new Set(
                    media.files.filter((file) => !selectedIds.has(file.id)).map((file) => file.id)
                  )
                )
              }
              className="h-8 rounded-full px-3 text-ink-3 hover:bg-hover"
            >
              反选
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="h-8 rounded-full px-3 text-ink-3 hover:bg-hover"
            >
              清空选择
            </button>
          </>
        )}
      </div>
      <div>
        {media.loading ? (
          <GridSkeleton />
        ) : ViewComponent ? (
          <ViewComponent
            files={media.files}
            onOpen={handleOpen}
            onToggleFavorite={handleToggleFavorite}
            onLoadMore={media.loadMore}
            loadingMore={media.loadingMore}
            density={density}
            selection={selection}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-ink-3">
            未注册任何图库视图
          </div>
        )}
      </div>
        </div>
      </div>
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
