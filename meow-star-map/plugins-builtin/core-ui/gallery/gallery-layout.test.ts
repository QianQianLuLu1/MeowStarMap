import { describe, expect, it } from 'vitest'
import { firstVisible, gridLayout, masonryCache, preloadMargins, timelineLayout } from './gallery-layout'

const files = Array.from({ length: 10_000 }, (_, index) => ({
  id: index + 1,
  width: [100, 90, 160][index % 3]!,
  height: 100,
  createdAt: '2026-01-01',
  fileType: 'image'
}))

describe('图库实时排版', () => {
  it('高负载时收紧静止预载区，保留快速滚动方向的预读距离', () => {
    const normal = preloadMargins(900, 0, 16, true, 0)
    const busy = preloadMargins(900, 0, 16, true, 1)
    const slow = preloadMargins(900, 0, 16, true, 2)
    expect(busy.before).toBeLessThan(normal.before)
    expect(slow.before).toBeLessThan(busy.before)
    expect(slow.before).toBeGreaterThanOrEqual(270)
    expect(preloadMargins(900, 170, 16, true, 2).after).toBeGreaterThan(1100)
    expect(preloadMargins(900, -30000, 16, true, 2)).toEqual({ before: 1800, after: slow.after })
  })

  it('前向预加载跟随滚速，反向、降级和大跨度跳转有界', () => {
    expect(preloadMargins(800, 0, 16, false)).toEqual({ before: 240, after: 240 })
    expect(preloadMargins(800, 0, 16, true)).toEqual({ before: 600, after: 600 })
    expect(preloadMargins(800, 130, 16, true).after).toBeGreaterThan(600)
    expect(preloadMargins(800, -300000, 0, true)).toEqual({ before: 1600, after: 600 })
    expect(preloadMargins(800, 300000, 16, false)).toEqual({ before: 240, after: 800 })
  })

  it('首次使用实际断点，来回调整宽度保留 8px 回差', () => {
    const build = masonryCache()(files.slice(0, 30), new Map(), 'md')
    expect(build(1280).columns).toBe(4)
    let columns = 3
    const actual = [1280, 1287, 1288, 1281, 1279, 1272, 1271, 1600, 650].map(width => {
      columns = build(width, columns).columns
      return columns
    })
    expect(actual).toEqual([3, 3, 4, 4, 4, 4, 3, 5, 2])
  })

  it('跨列来回后保留坐标，删除或重排媒体会使所有旧列缓存失效', () => {
    const cache = masonryCache()
    const ratios = new Map<number, number>()
    const build = cache(files, ratios, 'md')
    const position = build(1350).locate(5001)
    build(1120)
    expect(build(1350).locate(5001)).toEqual(position)
    const changed = cache(files.slice(1), ratios, 'md')
    for (const width of [1350, 1120, 1350]) {
      const layout = changed(width)
      expect(layout.locate(1)).toBeUndefined()
      expect(layout.locate(5001)?.index).toBe(4999)
    }
  })

  it('同列缩放不重分配，列间无重叠，改变行高只扩大对应位置', () => {
    const build = masonryCache()(files, new Map(), 'md')
    const before = build(1000)
    const after = build(1100, before.columns)
    const slice = after.range(200_000, 203_000)
    expect(slice.length).toBeGreaterThan(1)
    for (const tile of slice) {
      const old = before.locate(tile.id)!
      expect(tile.left / (tile.width + 12)).toBeCloseTo(old.left / (old.width + 12))
      const next = slice.find(other => other.left === tile.left && other.top > tile.top)
      if (next) expect(next.top - tile.top - tile.height).toBeCloseTo(12)
    }
  })

  it('万条媒体跨列和切视图按同一 ID 恢复锚点，单日时间线也只渲染邻近行', () => {
    const build = masonryCache()(files, new Map(), 'md')
    const initial = build(1260)
    const top = initial.locate(5001)!.top - 10
    const anchor = firstVisible(initial.range(top - 600, top + 1500), top, 900)!
    expect(anchor.id).toBe(5001)
    for (const layout of [
      build(1290, initial.columns), build(760, 4), gridLayout(files, 168, 12)(910),
      gridLayout(files, 1, 0, 64)(960), timelineLayout(files, 96)(1170)
    ]) {
      const position = layout.locate(anchor.id)!
      const start = position.top - (anchor.top - top)
      const tiles = layout.range(start - 640, start + 1540)
      expect(tiles.filter(tile => tile.id === anchor.id)).toHaveLength(1)
      expect(tiles.length).toBeLessThan(300)
      expect(new Set(tiles.map(tile => tile.id)).size).toBe(tiles.length)
      expect(position.top - start).toBeCloseTo(10)
    }
  })

  it('追加数据、补齐比例、删除及重排与全量计算一致', () => {
    const cache = masonryCache()
    const input = files.slice(0, 120).map(file => ({ ...file, width: 0, height: 0 }))
    const ratios = new Map<number, number>()
    cache(input.slice(0, 45), ratios, 'md')(1050)
    cache(input, ratios, 'md')(1050)
    const corrected = new Map([[24, 1.4], [93, 0.7]])
    for (const batch of [input, input.slice(0, 80), input.slice(20).reverse(), []]) {
      const layout = cache(batch, corrected, 'md')(1050)
      const reference = masonryCache()(batch, corrected, 'md')(1050)
      expect(layout.height).toBeCloseTo(reference.height)
      expect(layout.range(0, Infinity)).toEqual(reference.range(0, Infinity))
      if (!batch.length) expect(layout.locate(1)).toBeUndefined()
    }
  })
})
