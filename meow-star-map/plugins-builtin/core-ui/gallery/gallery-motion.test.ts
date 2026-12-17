import { describe, expect, it } from 'vitest'
import { displacement, dominantPhoto, firstBatch, geometryChanged, layoutTiming, listInfoDelay, photoOrigin, presentedBox, viewportBox } from './gallery-motion'
import { motionMs } from '../motion/policy'
import { gridLayout, masonryCache } from './gallery-layout'

const photos = Array.from({ length: 1000 }, (_, i) => ({
  id: i + 1, width: 100, height: 60 + i % 80, fileType: 'image'
}))

describe('图库跨布局动效', () => {
  it('缩略图到原图保持比例，用居中裁切对齐方形封面，离屏时退回淡入淡出', () => {
    const tile = { left: 100, top: 50, width: 200, height: 200 }
    const stage = { left: 0, top: 0, width: 1000, height: 800 }
    expect(photoOrigin(tile, stage, 1000, 500)).toEqual({ x: -300, y: -250, scale: 0.4, cropX: 25, cropY: 0 })
    expect(photoOrigin(tile, stage, 400, 800)).toMatchObject({ scale: 0.5, cropX: 0, cropY: 25 })
    expect(photoOrigin({ ...tile, top: -201 }, stage, 400, 800)).toBeNull()
    expect(photoOrigin(tile, stage, 0, 0)).toBeNull()
  })

  it('连续切图按关键帧实际透明度保留更明显的一层，进度越界仍落在有效层', () => {
    expect(dominantPhoto(0, 'from', 'to')).toBe('from')
    expect(dominantPhoto(.31, 'from', 'to')).toBe('from')
    expect(dominantPhoto(.45, 'from', 'to')).toBe('from')
    expect(dominantPhoto(.5, 'from', 'to')).toBe('from')
    expect(dominantPhoto(.54, 'from', 'to')).toBe('to')
    expect(dominantPhoto(.62, 'from', 'to')).toBe('to')
    expect(dominantPhoto(1, 'from', 'to')).toBe('to')
    expect(dominantPhoto(-1, 'from', 'to')).toBe('from')
    expect(dominantPhoto(2, 'from', 'to')).toBe('to')
  })

  it('瀑布流错峰有上界，连续重定向不叠加延迟，网格保留 300ms', () => {
    expect(layoutTiming('masonry', 2, false)).toMatchObject({ duration: 480, delay: 20 })
    expect(layoutTiming('masonry', 300, false).delay).toBe(80)
    expect(layoutTiming('masonry', 30, true).delay).toBe(0)
    expect(layoutTiming('grid', 2, false)).toMatchObject({ duration: 300, delay: 0 })
  })

  it('长距离换列放缓起步，连按接续时不再从静止启动，列表文字与位置一起就位', () => {
    const short = layoutTiming('grid', 0, false, 32)
    const long = layoutTiming('grid', 0, false, 900)
    const resume = layoutTiming('grid', 0, true, 650)
    expect(long.easing).not.toBe(short.easing)
    expect(resume.easing).not.toBe(long.easing)
    const list = layoutTiming('list', 0, false)
    expect(listInfoDelay + motionMs.load).toBeLessThanOrEqual(list.duration)
  })

  it('小幅补位提前停稳，跨屏移动留出减速距离，快速反向不重复等待', () => {
    const nearby = layoutTiming('masonry', 8, false, 36)
    const far = layoutTiming('masonry', 8, false, 1100)
    const back = layoutTiming('masonry', 8, true, 36)
    expect(nearby.duration + nearby.delay).toBeLessThanOrEqual(280)
    expect(far.duration).toBeGreaterThan(nearby.duration)
    expect(far.duration + far.delay).toBeLessThanOrEqual(560)
    expect(back.delay).toBe(0)
    expect(back.duration).toBeLessThanOrEqual(nearby.duration)
    expect(layoutTiming('timeline', 0, false, 1200).duration).toBeGreaterThan(300)
    expect(layoutTiming('list', 0, true, 20).duration).toBeGreaterThanOrEqual(listInfoDelay + motionMs.load)
  })

  it('宽度、列数、密度和视图改变都从当前画面接续，反向不跳到原起点', () => {
    const waterfall = masonryCache()(photos, new Map(), 'md')
    const id = 146
    const source = viewportBox(waterfall(1350).locate(id)!, 80, -8600)
    const crossed = viewportBox(waterfall(1100).locate(id)!, 250, -11900)
    const move = displacement(source, crossed)
    expect(presentedBox(crossed, move, 0)).toEqual(source)
    expect(presentedBox(crossed, move, 1)).toEqual(crossed)
    const displayed = presentedBox(crossed, move, 0.43)
    for (const layout of [waterfall(1350), masonryCache()(photos, new Map(), 'sm')(1100), gridLayout(photos, 128, 8)(1100)]) {
      const tile = layout.locate(id)!
      const target = viewportBox(tile, 120, -tile.top + 15)
      const next = presentedBox(target, displacement(displayed, target), 0)
      expect(next.left).toBeCloseTo(displayed.left)
      expect(next.top).toBeCloseTo(displayed.top)
      expect(next.width).toBeCloseTo(displayed.width)
      expect(next.height).toBeCloseTo(displayed.height)
    }
  })

  it('收藏、重绘及同序追加不触发二次动效，补齐图片比例仍触发', () => {
    const before = gridLayout(photos, 112, 8)(1440).range(0, 600)
    const after = gridLayout(photos, 112, 8)(1440).range(0, 900)
    expect(geometryChanged(before, after)).toBe(false)
    expect(geometryChanged(before, before.map(item => ({ ...item })))).toBe(false)
    expect(geometryChanged(before, [{ ...before[0]!, height: 120 }])).toBe(true)
  })

  it('压力调度只推迟未挂载的屏外项，不影响任何可见卡片', () => {
    const range = gridLayout(photos, 112, 8)(1440).range(0, 2000)
    const visible = range.filter(item => item.top < 1200 && item.top + item.height > 650)
    for (const pressure of [0, 1, 2]) {
      let batch = firstBatch(range, [], 650, 550, pressure)
      expect(batch).toEqual(expect.arrayContaining(visible))
      expect(batch.length).toBeLessThanOrEqual(visible.length + 16)
      for (let i = 0; i < 100 && batch !== range; i++) {
        const next = firstBatch(range, batch, 650, 550, pressure)
        expect(next).toEqual(expect.arrayContaining(batch))
        batch = next
      }
      expect(batch).toBe(range)
    }
  })
})
