// @core-change: 网格为空时淡入图库状态，保留扫描入口的位置。
import { IconScan } from '@shared/plugin-ui/icons'
import type { GalleryViewProps } from '@shared/plugin-sdk'
import { useGalleryViews } from '@shared/plugin-ui/contexts'
import { GalleryTile, selectedIds } from './GalleryTile'
import { VirtualGrid } from './VirtualGrid'

/** 内置默认图库视图：行虚拟化正方形网格 */
export function GridGalleryView({
  files,
  onOpen,
  onToggleFavorite,
  onLoadMore,
  loadingMore,
  selection
}: GalleryViewProps) {
  if (useGalleryViews().activeViewId !== 'grid') return null
  const selected = selectedIds(selection)
  if (files.length === 0) {
    return (
      <div role="status" className="msm-empty flex h-full flex-col items-center justify-center gap-3 text-ink-3">
        <IconScan size={40} />
        <p className="text-sm">图库为空</p>
        <p className="text-xs">点击上方「扫描」从游戏目录导入照片与视频</p>
      </div>
    )
  }

  return (
    <div>
      <VirtualGrid
        sharedScroll
        items={files}
        onNearEnd={onLoadMore}
        renderItem={(file, size) => (
          <GalleryTile
            file={file}
            size={size}
            selected={selected?.has(file.id) ?? false}
            onOpen={onOpen}
            onToggleFavorite={onToggleFavorite}
            onToggle={selected && selection?.onToggle}
          />
        )}
      />
      <div role="status" className="h-8 py-2 text-center text-xs text-ink-3">
        {loadingMore && <span data-msm-motion="feedback" className="msm-feedback">加载更多…</span>}
      </div>
    </div>
  )
}
