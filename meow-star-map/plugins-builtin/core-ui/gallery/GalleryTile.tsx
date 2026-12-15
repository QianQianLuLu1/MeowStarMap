import { memo } from 'react'
import type { GalleryViewProps } from '@shared/plugin-sdk'
import { boundedRatio } from './gallery-layout'
import { MediaCard } from './MediaCard'

export type GalleryTileProps = Pick<GalleryViewProps, 'onOpen' | 'onToggleFavorite'> & {
  file: GalleryViewProps['files'][number]
  selected: boolean
  onToggle?: (id: number) => void
}

// 同一批选择在各个视图间复用索引，保留扩展使用的原始数组。
const selections = new WeakMap<readonly number[], Set<number>>()
export function selectedIds(selection: GalleryViewProps['selection']) {
  if (!selection?.enabled) return
  const ids = selection.selectedIds
  let index = selections.get(ids)
  if (!index) {
    index = new Set(ids)
    selections.set(ids, index)
  }
  return index
}

type CardProps = GalleryTileProps & {
  size: number | 'fill'
  onRatio?(id: number, ratio: number): void
}

// 外层负责定位。稳定传递回调及单张卡片的选中态，避免重排时重绘未变动的媒体。
export const GalleryTile = memo(function GalleryTile({
  file, size, onRatio, onOpen, onToggleFavorite, selected, onToggle
}: CardProps) {
  return (
    <MediaCard
      file={file}
      size={size}
      onSize={onRatio && (!file.width || !file.height) ? (w, h) => {
        if (w > 0 && h > 0) onRatio(file.id, boundedRatio(w, h))
      } : undefined}
      selectable={!!onToggle}
      selected={selected}
      onOpen={() => onOpen(file)}
      onToggleFavorite={() => onToggleFavorite(file)}
      onToggleSelect={onToggle ? () => onToggle(file.id) : undefined}
    />
  )
})
