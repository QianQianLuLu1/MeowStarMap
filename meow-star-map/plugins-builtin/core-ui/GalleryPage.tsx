import { useEffect, useMemo, useState } from 'react'
import { useGalleryViews, useShellStatus } from '@shared/plugin-ui/contexts'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { DetailOverlay } from './gallery/DetailOverlay'
import { GalleryToolbar } from './gallery/GalleryToolbar'
import { useCategories } from './gallery/use-categories'
import { useGalleryMedia, type GalleryQuery } from './gallery/use-gallery-media'
import { useMediaActions } from './gallery/use-media-actions'
import { useScanner } from './gallery/use-scanner'

const INITIAL_QUERY: GalleryQuery = {
  mediaSource: 'gallery',
  albumKey: 'all',
  sortBy: 'createdAt',
  sortOrder: 'desc',
  favoriteOnly: false,
  categoryId: null
}

function GridSkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-3">
      {Array.from({ length: 12 }, (_, index) => (
        <div
          key={index}
          className="aspect-square animate-pulse rounded-md bg-hover-strong"
        />
      ))}
    </div>
  )
}

export function GalleryPage() {
  const [query, setQuery] = useState<GalleryQuery>(INITIAL_QUERY)
  const [detailId, setDetailId] = useState<number | null>(null)
  const media = useGalleryMedia(query)
  const scanner = useScanner()
  const actions = useMediaActions()
  const categories = useCategories()
  const { views, activeViewId } = useGalleryViews()

  const activeView = views.find((view) => view.id === activeViewId) ?? views[0]
  const ViewComponent = activeView?.component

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
    <section className="flex h-full flex-col">
      <GalleryToolbar
        query={query}
        onChange={(patch) => setQuery((prev) => ({ ...prev, ...patch }))}
        loadedCount={media.files.length}
        total={media.total}
        onRefresh={media.reload}
        scanner={scanner}
        categories={categories.categories}
      />
      {(media.error ?? actions.error) && (
        <div className="mb-2 rounded-md border border-danger/40 bg-[var(--danger-bg)] px-3 py-2 text-xs text-danger">
          {media.error ?? actions.error}
        </div>
      )}
      <div className="min-h-0 flex-1">
        {media.loading ? (
          <GridSkeleton />
        ) : ViewComponent ? (
          <ViewComponent
            files={media.files}
            onOpen={handleOpen}
            onToggleFavorite={handleToggleFavorite}
            onLoadMore={media.loadMore}
            loadingMore={media.loadingMore}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-ink-3">
            未注册任何图库视图
          </div>
        )}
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
        />
      )}
    </section>
  )
}
