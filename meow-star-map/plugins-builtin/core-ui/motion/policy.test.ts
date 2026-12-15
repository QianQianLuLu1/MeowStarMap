import { describe, expect, it } from 'vitest'
import { defaults, FrameBudget, groups, modes, parsePreferences, resolveMotion, slowSample } from './policy'

const normal = { systemReduced: false }

describe('动效偏好', () => {
  it.each([null, '', 'not-json', '{}', 'null', '{"mode":"slow","groups":false}'])(
    '缺失或无效的配置回退到自动模式 %s', value => {
      expect(parsePreferences(value)).toEqual(defaults)
    }
  )

  it('只使用已知的布尔分组，读坏配置不会覆盖其他选项', () => {
    const prefs = parsePreferences('{"mode":"full","groups":{"gallery":false,"controls":0,"foo":true}}')
    expect(prefs).toEqual({ mode: 'full', groups: { ...defaults.groups, gallery: false } })
    expect(defaults.groups.gallery).toBe(true)
  })

  it.each(modes)('在 %s 模式中各组独立，仅自动模式跟随系统偏好', mode => {
    const expected = mode === 'auto' ? 'full' : mode
    for (const group of groups) {
      const prefs = { mode, groups: { ...defaults.groups, [group]: false } }
      const snapshot = resolveMotion(prefs, normal)
      expect(snapshot.effective).toBe(expected)
      for (const key of groups) expect(snapshot.level(key)).toBe(key === group ? 'off' : expected)
      expect(resolveMotion(prefs, { ...normal, systemReduced: true }).effective)
        .toBe(mode === 'auto' ? 'reduced' : mode)
    }
  })

  it('忽略样本过短与单帧抖动，识别持续掉帧', () => {
    expect(slowSample([40, 40])).toBe(false)
    expect(slowSample([16, 16, 50, 16])).toBe(false)
    expect(slowSample([16, 40, 16, 60])).toBe(true)
  })
})

describe('自适应帧预算', () => {
  it('高刷新率下检测相对掉帧，稳定五轮且间隔三秒才逐级恢复', () => {
    const budget = new FrameBudget()
    const frames = (period: number) => Array(24).fill(period)
    budget.record(frames(5.56), 0)
    budget.record(frames(11.1), 200)
    expect(budget.pressure).toBe(0)
    expect(budget.record(frames(11.1), 400)).toBe(true)
    expect(budget.pressure).toBe(1)
    budget.record(frames(40), 600)
    budget.record(frames(40), 800)
    expect(budget.pressure).toBe(2)
    for (let i = 1; i <= 5; i++) budget.record(frames(5.56), 800 + i * 200)
    expect(budget.pressure).toBe(2)
    budget.record(frames(5.56), 3800)
    expect(budget.pressure).toBe(1)
    for (let i = 1; i <= 4; i++) budget.record(frames(5.56), 6800 + i * 200)
    expect(budget.pressure).toBe(1)
    budget.record(frames(5.56), 7800)
    expect(budget.pressure).toBe(0)
  })
})
