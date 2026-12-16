import type { GalleryDensity } from '@shared/plugin-sdk'

export interface Tile {
  id: number
  index: number
  left: number
  top: number
  width: number
  height: number
  backingWidth?: number
  day?: string
  count?: number
}

export interface GalleryLayout {
  columns: number
  height: number
  locate(id: number): Tile | undefined
  range(top: number, bottom: number): Tile[]
}

export type LayoutFactory = (width: number, lastColumns?: number) => GalleryLayout

/** 前向多准备约 100ms 的滚动量，跳到远处时也不把整段间隔加入 DOM。 */
export function preloadMargins(height: number, delta: number, elapsed: number, full: boolean, pressure = 0) {
  // @core-change: 压力升高时只缩短两侧静态预载距离，继续为滚动前方预留约 100ms。
  const base = !full || pressure >= 2 ? Math.max(150, height * 0.3)
    : pressure === 1 ? Math.max(240, height * 0.5) : Math.max(480, height * 0.75)
  const speed = Math.abs(delta) / Math.max(8, Math.min(50, elapsed))
  const limit = Math.max(base, height * (full ? 2 : 1))
  const ahead = Math.min(limit, base + Math.floor(speed * 100 / 128) * 128)
  return { before: delta < 0 ? ahead : base, after: delta > 0 ? ahead : base }
}

/** 首次直接用断点，后续沿变化方向多走 8px 才换列。 */
export function stableColumns(width: number, last: number | undefined, count: (width: number) => number) {
  if (!last) return count(width)
  return Math.min(count(width + 8), Math.max(last, count(width - 8)))
}

function firstAfter<T>(items: T[], before: (value: T) => boolean): number {
  let lo = 0
  let hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (before(items[mid]!)) lo = mid + 1
    else hi = mid
  }
  return lo
}

interface Photo {
  id: number
  width?: number | null
  height?: number | null
  fileType: string
}

interface Slot {
  id: number
  index: number
  column: number
  row: number
  units: number
  ratio: number
}

export function boundedRatio(width: number, height: number) {
  return Math.min(1.7, Math.max(0.6, width / height))
}

// 固定列数时只缩放每列累积的相对高度。追加和补齐比例仅从首个变化项重排。
export function masonryCache() {
  // 密度或侧栏往返切换时复用最近的列分配。限制额外缓存，超大图库只保留当前布局。
  type Distribution = { columns: Slot[][]; order: Slot[]; byId: Map<number, Slot> }
  const recent = new Map<number, Distribution>()
  let current: Distribution | undefined
  let lastFiles: Photo[] | undefined
  let lastRatios: ReadonlyMap<number, number> | undefined
  return (files: Photo[], ratios: ReadonlyMap<number, number>, density: GalleryDensity): LayoutFactory =>
    (width, previous) => {
      const gap = density === 'sm' ? 8 : 12
      const count = stableColumns(width, previous, (w) => {
        const base = w >= 1536 ? 5 : w >= 1280 ? 4 : w >= 768 ? 3 : 2
        return density === 'sm' ? base + 1 : density === 'lg' ? Math.max(2, base - 1) : base
      })
      const size = Math.max(1, (width - gap * (count - 1)) / count)
      const changed = files !== lastFiles || ratios !== lastRatios
      if (changed) recent.clear()
      const saved = recent.get(count)
      const reuse = saved ?? (current?.columns.length === count ? current : undefined)
      const data: Distribution = reuse ?? {
        columns: Array.from({ length: count }, () => []), order: [], byId: new Map()
      }
      const { columns, order, byId } = data
      const end = (column: Slot[]) => {
        const tail = column.at(-1)
        return tail ? (tail.units + 1 / tail.ratio) * size + column.length * gap : 0
      }
      if (!reuse || changed) {
        const ratioAt = (file: Photo) => file.width && file.height
          ? boundedRatio(file.width, file.height)
          : ratios.get(file.id) ?? (file.fileType === 'video' ? 16 / 9 : 1)
        let start = 0
        if (reuse) {
          while (start < order.length && start < files.length &&
            order[start]!.id === files[start]!.id && order[start]!.ratio === ratioAt(files[start]!)) start++
          for (const column of columns) column.length = firstAfter(column, item => item.index < start)
          for (let i = start; i < order.length; i++) byId.delete(order[i]!.id)
          order.length = start
        }
        const heights = columns.map(end)
        for (let i = start; i < files.length; i++) {
          const file = files[i]!
          let col = 0
          for (let j = 1; j < count; j++) if (heights[j]! < heights[col]!) col = j
          const column = columns[col]!
          const tail = column.at(-1)
          const slot = {
            id: file.id, index: i, column: col, row: column.length,
            units: tail ? tail.units + 1 / tail.ratio : 0, ratio: ratioAt(file)
          }
          order.push(slot)
          column.push(slot)
          byId.set(file.id, slot)
          heights[col] = end(column)
        }
        lastFiles = files
        lastRatios = ratios
      }

      if (current !== data || changed) {
        current = data
        recent.delete(count)
        recent.set(count, data)
        const capacity = files.length <= 10_000 ? 3 : 1
        if (recent.size > capacity) recent.delete(recent.keys().next().value!)
      }

      const y = (s: Slot) => size * s.units + s.row * gap
      const tile = (s: Slot): Tile => ({
        id: s.id, index: s.index, top: y(s), left: s.column * (size + gap),
        width: size, height: size / s.ratio
      })
      return {
        columns: count,
        height: Math.max(0, ...columns.map(end)) - (files.length ? gap : 0),
        locate(id) {
          const slot = byId.get(id)
          return slot && tile(slot)
        },
        range(top, bottom) {
          const result: Tile[] = []
          for (const column of columns) {
            let i = firstAfter(column, s => y(s) + size / s.ratio <= top)
            for (; i < column.length && y(column[i]!) < bottom; i++) result.push(tile(column[i]!))
          }
          return result.sort((a, b) => a.index - b.index)
        }
      }
    }
}

export function gridLayout(items: { id: number }[], min: number, gap: number, rowHeight?: number): LayoutFactory {
  const indices = new Map<number, number>()
  items.forEach((item, i) => indices.set(item.id, i))
  return (width, previous) => {
    const columns = rowHeight ? 1 : stableColumns(width, previous, w =>
      Math.max(1, Math.floor((w + gap) / (min + gap))))
    const size = Math.max(1, (width + gap) / columns - gap)
    const pitch = rowHeight ?? size + gap
    const tile = (index: number): Tile => ({
      id: items[index]!.id, index, left: (index % columns) * (size + gap),
      top: Math.floor(index / columns) * pitch, width: size, height: pitch - gap
    })
    return {
      columns, height: Math.max(0, Math.ceil(items.length / columns) * pitch - gap),
      locate(id) {
        const index = indices.get(id)
        return index === undefined ? undefined : tile(index)
      },
      range(top, bottom) {
        const first = Math.max(0, Math.floor(top / pitch) * columns)
        const end = Math.min(items.length, Math.ceil(bottom / pitch) * columns)
        return Array.from({ length: Math.max(0, end - first) }, (_, i) => tile(first + i))
      }
    }
  }
}

export function timelineLayout(files: { id: number; createdAt: string }[], size: number): LayoutFactory {
  const groups = new Map<string, number[]>()
  const indices = new Map<number, { day: string; index: number }>()
  files.forEach((file, i) => {
    const day = file.createdAt.slice(0, 10)
    const group = groups.get(day) ?? []
    indices.set(file.id, { day, index: group.length })
    group.push(i)
    groups.set(day, group)
  })
  const days = [...groups.keys()].sort().reverse()
  const pitch = size + 8
  let cached: GalleryLayout | undefined
  return (width, previous) => {
    const columns = stableColumns(width, previous, w => Math.max(1, Math.floor((w + 8) / pitch)))
    if (cached?.columns === columns) return cached
    let offset = 0
    const blocks = days.map(day => {
      const items = groups.get(day)!
      const top = offset + 24
      offset = top + Math.ceil(items.length / columns) * pitch + 12
      return { day, items, top, end: offset }
    })
    const byDay = new Map(blocks.map(block => [block.day, block]))
    const tile = (block: typeof blocks[number], i: number): Tile => {
      const index = block.items[i]!
      return {
        id: files[index]!.id, index,
        top: block.top + Math.floor(i / columns) * pitch, left: (i % columns) * pitch,
        width: size, height: size,
        day: i === 0 ? block.day : undefined, count: block.items.length
      }
    }
    cached = {
      columns, height: Math.max(0, offset - 20),
      locate(id) {
        const item = indices.get(id)
        return item && tile(byDay.get(item.day)!, item.index)
      },
      range(top, bottom) {
        const result: Tile[] = []
        let b = firstAfter(blocks, block => block.end <= top)
        for (; b < blocks.length && blocks[b]!.top - 24 < bottom; b++) {
          const block = blocks[b]!
          const first = Math.max(0, Math.floor((top - block.top) / pitch) * columns)
          const end = Math.min(block.items.length, Math.max(1, Math.ceil((bottom - block.top) / pitch)) * columns)
          for (let i = first; i < end; i++) result.push(tile(block, i))
        }
        return result
      }
    }
    return cached
  }
}

export function firstVisible(tiles: Tile[], top: number, height: number) {
  let anchor: Tile | undefined
  for (const tile of tiles) {
    if (tile.top < top || tile.top >= top + height) continue
    if (!anchor || tile.top < anchor.top || (tile.top === anchor.top && tile.left < anchor.left)) anchor = tile
  }
  return anchor ?? tiles.find(item => item.top <= top && item.top + item.height > top)
}
