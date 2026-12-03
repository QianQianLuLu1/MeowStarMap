import { describe, expect, it } from 'vitest'
import { computeGridLayout } from './grid-layout'

describe('computeGridLayout', () => {
  it('按容器宽度计算列数与卡片边长', () => {
    const layout = computeGridLayout(1000, 168, 12)
    expect(layout.columns).toBe(5)
    expect(layout.cardWidth).toBe(190)
    expect(layout.rowHeight).toBe(202)
  })

  it('窄容器至少一列且不小于最小边长', () => {
    const layout = computeGridLayout(100, 168, 12)
    expect(layout.columns).toBe(1)
    expect(layout.cardWidth).toBe(168)
  })

  it('非正宽度回退到最小边长', () => {
    const layout = computeGridLayout(0, 168, 12)
    expect(layout.columns).toBe(1)
    expect(layout.cardWidth).toBe(168)
    expect(layout.rowHeight).toBe(180)
  })
})
