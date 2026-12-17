import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import {
  NAV_INDICATOR_DURATION,
  NAV_INDICATOR_REBOUND,
  NAV_INDICATOR_REBOUND_AT,
  NAV_INDICATOR_SPRING,
  NAV_INDICATOR_STRETCH_AT,
  navIndicatorPeak,
  planNavIndicator,
  snapNavIndicator
} from './nav-indicator'

const iconContainer = { width: 48, height: 420 }
const expandedContainer = { width: 222, height: 420 }
const itemA = { left: 4, top: 40, width: 40, height: 40 }
const itemB = { left: 4, top: 88, width: 40, height: 40 }

describe('任务栏指示器计划器正常场景：300ms 弹簧、胶囊拉伸与回弹', () => {
  it('跨项切换从当前矩形位移到目标，并使用 300ms 过冲弹簧曲线', () => {
    const plan = planNavIndicator({ from: itemA, to: itemB, container: iconContainer, animate: true })
    expect(plan.kind).toBe('animate')
    expect(plan.style).toEqual({
      width: '40px',
      height: '40px',
      translate: '4px 88px',
      scale: '1 1'
    })
    expect(plan.animation?.duration).toBe(NAV_INDICATOR_DURATION)
    expect(plan.animation?.duration).toBe(300)
    expect(plan.animation?.easing).toBe(NAV_INDICATOR_SPRING)
    expect(plan.animation?.easing).toBe('cubic-bezier(0.34, 1.56, 0.64, 1)')
    expect(plan.animation?.translateKeyframes).toEqual([
      { translate: '4px 40px', easing: NAV_INDICATOR_SPRING },
      { translate: '4px 88px' }
    ])
  })

  it('缩放关键帧先横向拉伸为胶囊，再压缩回弹并回到原始尺寸', () => {
    const plan = planNavIndicator({ from: itemA, to: itemB, container: iconContainer, animate: true })
    const frames = plan.animation?.scaleKeyframes ?? []
    expect(frames.map(frame => frame.offset)).toEqual([0, NAV_INDICATOR_STRETCH_AT, NAV_INDICATOR_REBOUND_AT, 1])
    expect(frames[0]).toMatchObject({ offset: 0, scale: '1 1' })
    expect(frames[1]?.scale.endsWith(' 1')).toBe(true)
    expect(Number(frames[1]?.scale.split(' ')[0])).toBeGreaterThan(1.15)
    expect(frames[2]).toMatchObject({ offset: NAV_INDICATOR_REBOUND_AT, scale: `${NAV_INDICATOR_REBOUND} 1` })
    expect(frames[3]).toMatchObject({ offset: 1, scale: '1 1' })
    expect(frames[1]?.easing).toBe(NAV_INDICATOR_SPRING)
    expect(frames[2]?.easing).toBe(NAV_INDICATOR_SPRING)
  })

  it('首次定位、同一位置或关闭动画时只做无动画对齐', () => {
    expect(planNavIndicator({ to: itemB, container: iconContainer, animate: true })).toEqual({
      kind: 'snap',
      style: { width: '40px', height: '40px', translate: '4px 88px', scale: '1 1' }
    })
    expect(planNavIndicator({ from: itemB, to: itemB, container: iconContainer, animate: true }).kind).toBe('snap')
    expect(planNavIndicator({ from: itemA, to: itemB, container: iconContainer, animate: false }).kind).toBe('snap')
  })

  it('不同宽高的任务项仍以中心为轴平移并缩放尺寸差', () => {
    const from = { left: 5, top: 8, width: 120, height: 40 }
    const to = { left: 5, top: 8, width: 212, height: 44 }
    const plan = planNavIndicator({ from, to, container: expandedContainer, animate: true })
    expect(plan.kind).toBe('animate')
    expect(plan.style?.width).toBe('212px')
    expect(plan.style?.height).toBe('44px')
    const start = plan.animation?.scaleKeyframes[0]?.scale.split(' ').map(Number) ?? []
    expect(start[0]).toBeCloseTo(120 / 212, 2)
    expect(start[1]).toBeCloseTo(40 / 44, 2)
    expect(plan.animation?.translateKeyframes[0]?.translate).toBe('-41px 6px')
  })
})

describe('任务栏指示器计划器边界场景：最小/最大尺寸与中断续接', () => {
  it('折叠栏最小尺寸与展开栏最大尺寸的峰值都受容器宽度约束', () => {
    expect(navIndicatorPeak(itemA, iconContainer)).toBe(1.2)
    const wide = { left: 5, top: 12, width: 212, height: 40 }
    const peak = navIndicatorPeak(wide, expandedContainer)
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThan(1.1)
    expect(wide.width * peak).toBeLessThanOrEqual(expandedContainer.width)
    const huge = { left: 5, top: 12, width: 212, height: 40 }
    expect(huge.width * navIndicatorPeak(huge, { width: 222, height: 800 })).toBeLessThanOrEqual(222)
  })

  it('贴近容器边缘时不再放大，避免胶囊超出可见区域', () => {
    const edge = { left: 0, top: 0, width: 40, height: 40 }
    expect(navIndicatorPeak(edge, { width: 40, height: 400 })).toBe(1)
    const plan = planNavIndicator({ from: { ...edge, top: 40 }, to: edge, container: { width: 40, height: 400 }, animate: true })
    expect(plan.animation?.peak).toBe(1)
    expect(plan.animation?.scaleKeyframes.every(frame => frame.scale.endsWith(' 1'))).toBe(true)
  })

  it('动画中途再次点击时从当前拉伸矩形续接，不回到原始圆形', () => {
    const stretched = { left: -4, top: 60, width: 48, height: 40 }
    const plan = planNavIndicator({ from: stretched, to: itemB, container: iconContainer, animate: true })
    expect(plan.kind).toBe('animate')
    expect(plan.animation?.scaleKeyframes[0]?.scale).toBe('1.2 1')
    expect(plan.animation?.peak).toBeLessThanOrEqual(1.2)
    expect(plan.animation?.translateKeyframes[0]?.translate).toBe('0px 60px')
    expect(plan.animation?.translateKeyframes[1]?.translate).toBe('4px 88px')
  })

  it('仅有微小位移时不播放动画', () => {
    const nearlySame = { ...itemA, top: itemA.top + 0.005 }
    expect(planNavIndicator({ from: itemA, to: nearlySame, container: iconContainer, animate: true }).kind).toBe('snap')
  })
})

describe('任务栏指示器计划器异常场景：空目标、非法尺寸与容器缺失', () => {
  it('目标缺失或为零尺寸时隐藏指示器', () => {
    expect(planNavIndicator({ to: null, container: iconContainer, animate: true })).toEqual({ kind: 'hide' })
    expect(planNavIndicator({ to: { ...itemA, width: 0 }, container: iconContainer, animate: true })).toEqual({ kind: 'hide' })
    expect(snapNavIndicator(undefined)).toEqual({ kind: 'hide' })
  })

  it('容器缺失或非法时安全降级且不产生 NaN', () => {
    expect(planNavIndicator({ from: itemA, to: itemB, container: null, animate: true })).toEqual({ kind: 'hide' })
    expect(planNavIndicator({ from: itemA, to: itemB, container: { width: 0, height: 420 }, animate: true })).toEqual({ kind: 'hide' })
    const invalid = planNavIndicator({
      from: { left: Number.NaN, top: 0, width: 40, height: 40 },
      to: itemB,
      container: iconContainer,
      animate: true
    })
    expect(invalid.kind).toBe('snap')
    expect(JSON.stringify(invalid)).not.toContain('NaN')
  })

  it('当前矩形为非法或零宽时不抛异常并直接对齐目标', () => {
    for (const from of [
      { left: 4, top: 40, width: Number.POSITIVE_INFINITY, height: 40 },
      { left: 4, top: 40, width: 0, height: 40 },
      null
    ]) {
      expect(() => planNavIndicator({ from, to: itemB, container: iconContainer, animate: true })).not.toThrow()
      expect(planNavIndicator({ from, to: itemB, container: iconContainer, animate: true }).kind).toBe('snap')
    }
  })
})

describe('任务栏接线契约：仅内置 UI 插件与 Shell 指示器挂载点', () => {
  const root = process.cwd()
  const read = (relative: string): string => fs.readFileSync(path.resolve(root, relative), 'utf-8')
  const app = read('src/renderer/src/App.tsx')
  const interactions = read('plugins-builtin/core-ui/motion/interactions.css')

  it('Sidebar 通过计划器驱动 translate 与 scale，不再使用旧位移缓动', () => {
    expect(app).toContain('planNavIndicator')
    expect(app).toContain('pill.style.translate = plan.style.translate')
    expect(app).toContain('pill.style.scale = plan.style.scale')
    expect(app).toContain('translateKeyframes')
    expect(app).toContain('scaleKeyframes')
    expect(app).not.toContain('cubic-bezier(.22,1.15,.36,1)')
    expect(app).toContain('animate: move && animateNavigation')
  })

  it('指示器样式限定在内置作用域并保持中心拉伸原点', () => {
    expect(interactions).toMatch(/\.msm-nav-indicator\s*\{[^}]*transform-origin:\s*center/)
    expect(interactions).toMatch(/\.msm-nav-indicator\s*\{[^}]*will-change:\s*translate,\s*scale/)
    expect(interactions).toContain('to ([data-msm-extension])')
  })

  it('精简与关闭模式由 JS 取消动画并直接显示终态', () => {
    expect(app).toContain('const animateNavigation = useMotionSettings().level(\'navigation\') === \'full\'')
    expect(app).toContain('cancelIndicatorAnimations')
    expect(app).toContain('observer.disconnect()')
  })
})