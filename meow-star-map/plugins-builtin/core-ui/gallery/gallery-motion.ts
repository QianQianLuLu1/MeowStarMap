// @core-change: 按换列距离调整起步速度，并在缩略图展开时保留原图比例。
import type { Tile } from './gallery-layout'
import { motionMs } from '../motion/policy'

export type GalleryKind = 'masonry' | 'grid' | 'list' | 'timeline'
export type Box = Pick<Tile, 'left' | 'top' | 'width' | 'height'>
export interface Presented extends Box {
  moving: boolean
  opacity: number
}

const compactDuration = 300
export const listInfoDelay = Math.max(0, compactDuration - motionMs.load)
export const photoFadeOutStart = .45
export const photoFadeInEnd = .62

/** 连续切图时按关键帧的实际不透明度选出仍主导画面的一层。 */
export function dominantPhoto<T>(progress: number, from: T, to: T) {
  const at = Math.min(1, Math.max(0, progress))
  const fromOpacity = at <= photoFadeOutStart ? 1 : 1 - (at - photoFadeOutStart) / (1 - photoFadeOutStart)
  const toOpacity = Math.min(1, at / photoFadeInEnd)
  return fromOpacity >= toOpacity ? from : to
}

export function layoutTiming(kind: GalleryKind, position: number, continuing: boolean, travel?: number) {
  const masonry = kind === 'masonry'
  const distance = travel ?? 0
  // 同列补位必须尽快落定。大跨度切换要留出减速距离，不能把单帧位移全压在开头。
  const min = kind === 'list' ? compactDuration : motionMs.release
  const duration = travel === undefined ? (masonry ? 480 : compactDuration)
    : Math.round(Math.min(masonry ? 480 : 420, Math.max(min, 155 + 13 * Math.sqrt(distance))))
  const stagger = travel === undefined ? 10 : Math.min(10, distance / 50)
  return {
    duration,
    delay: masonry && !continuing ? Math.round(Math.min(position, 8) * stagger) : 0,
    easing: distance < 240 ? 'cubic-bezier(.2,.75,.28,1)' : continuing
      ? 'cubic-bezier(.25,.48,.3,1)' : 'cubic-bezier(.3,.27,.32,1)'
  }
}

// 先让卡片补齐左侧空位，再移动右行卡片，避免反向的两组同时挤在中间。
// 仅改变启动顺序，不改变媒体顺序和最终坐标。
export function orderMoves(tiles: Tile[], from: Map<number, Presented>, left: number) {
  const dx = (t: Tile) => (from.get(t.id)?.left ?? t.left + left) - t.left - left
  return [...tiles].sort((a, b) => dx(b) - dx(a))
}

/** 文件元数据刷新（收藏、备注、分页追加）不能打断仍在途中的布局动效。 */
export function geometryChanged(previous: Tile[], next: Tile[]) {
  const lookup = new Map(previous.map(tile => [tile.id, tile]))
  return next.some(tile => {
    const prior = lookup.get(tile.id)
    return prior && (tile.top !== prior.top || tile.left !== prior.left ||
      tile.width !== prior.width || tile.height !== prior.height)
  })
}

export function inViewport(box: Box, height: number) {
  return box.top + box.height > 0 && box.top < height
}

export function viewportBox(tile: Tile, left: number, top: number): Box {
  return { left: left + tile.left, top: top + tile.top, width: tile.width, height: tile.height }
}

/** 用同一缩放系数还原缩略图的 object-fit: cover，展开时只放开裁切。 */
export function photoOrigin(tile: Box, stage: Box, width: number, height: number) {
  if (Math.min(width, height, tile.width, tile.height, stage.width, stage.height) <= 0 ||
    tile.left + tile.width <= stage.left || tile.top + tile.height <= stage.top ||
    tile.left >= stage.left + stage.width || tile.top >= stage.top + stage.height) return null
  const scale = Math.max(tile.width / width, tile.height / height)
  return {
    x: tile.left - stage.left + (tile.width - stage.width) / 2,
    y: tile.top - stage.top + (tile.height - stage.height) / 2,
    scale,
    cropX: Math.max(0, 50 * (1 - tile.width / (scale * width))),
    cropY: Math.max(0, 50 * (1 - tile.height / (scale * height)))
  }
}

/** 加在实时定位之后的相对变换，同列连续变化时无需中止并重建动画。 */
export function displacement(from: Box, to: Box) {
  const x = from.left - to.left
  const y = from.top - to.top
  const sx = from.width / to.width
  const sy = from.height / to.height
  return { x, y, sx, sy }
}

/** 切换视图时组件可能已经脱离文档，按其合成进度还原此时可见的矩形。 */
export function presentedBox(to: Box, offset: ReturnType<typeof displacement>, progress: number): Box {
  const remain = 1 - progress
  return {
    left: to.left + offset.x * remain, top: to.top + offset.y * remain,
    width: to.width * (1 + (offset.sx - 1) * remain),
    height: to.height * (1 + (offset.sy - 1) * remain)
  }
}

/** 只将新出现的屏外卡片分批挂载，可见项和已存在项同步更新。 */
export function firstBatch(
  tiles: Tile[], previous: Tile[], start: number, height: number, pressure: number
) {
  const budget = pressure >= 2 ? 4 : pressure === 1 ? 8 : 16
  if (tiles.length <= budget) return tiles
  const mounted = new Set(previous.map(tile => tile.id))
  let extra = 0
  const batch = tiles.filter(tile =>
    (tile.top < start + height && tile.top + tile.height > start) || mounted.has(tile.id) || extra++ < budget)
  return batch.length === tiles.length ? tiles : batch
}
