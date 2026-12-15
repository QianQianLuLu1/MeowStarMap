import { describe, expect, it } from 'vitest'
import { isWheelStep, scrollImpulse } from './scroll-motion'

describe('按实际时间计算滚轮惯性', () => {
  it.each([60, 120, 144, 180])('%i Hz 下相同时间的位移相同，不受帧数影响', hz => {
    const { curve } = scrollImpulse(100, 100, 50, 300)
    for (let t = 0; t < 100; t += 1000 / hz) curve.next(t)
    expect(curve.next(100).value).toBeCloseTo(100 + 50 * (1 - Math.exp(-100 / 82)), 5)
    expect(curve.next(400)).toMatchObject({ value: 150, done: true })
  })

  it('连续滚轮叠加剩余距离，反向时从当前视觉位置开始', () => {
    expect(scrollImpulse(125, 150, 50, 300).target).toBe(200)
    expect(scrollImpulse(125, 150, -50, 300).target).toBe(75)
    expect(scrollImpulse(290, 290, 50, 300).target).toBe(300)
    expect(scrollImpulse(15, 10, -50, 300).target).toBe(0)
  })

  it('连续小步、非整数和有横向分量的滚动交给浏览器', () => {
    expect(isWheelStep(100, 0, 0)).toBe(true)
    expect(isWheelStep(3, 1, 0)).toBe(true)
    for (const value of [0, 4, 70.3, NaN, Infinity]) expect(isWheelStep(value, 0, 0)).toBe(false)
    expect(isWheelStep(120, 0, 3)).toBe(false)
  })
})
