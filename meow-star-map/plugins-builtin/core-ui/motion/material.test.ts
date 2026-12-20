// @core-change: 同步边缘与背景滤镜令牌断言并覆盖折射回退解析。
import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { contactPoint, parseMaterial } from './material'
import { resolveMaterialRefraction } from '../../../src/shared/plugin-ui/liquid-glass'

const css = fs.readFileSync(path.resolve(process.cwd(), 'plugins-builtin/core-ui/motion/material.css'), 'utf-8')

function braceBlock(source: string, start: number): string {
  const open = source.indexOf('{', start)
  if (open < 0) return ''
  let depth = 0
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1)
  }
  return ''
}

function materialBlock(level: 'real' | 'natural' | 'soft'): string {
  const marker = `html[data-msm-material='${level}']`
  const start = css.indexOf(marker)
  return start < 0 ? '' : braceBlock(css, start)
}

function scopeBlock(level: 'real' | 'natural' | 'soft'): string {
  const start = css.indexOf(`@scope (html[data-msm-material='${level}']`)
  return start < 0 ? '' : braceBlock(css, start)
}

function token(block: string, name: string): string {
  return block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1]?.trim() ?? ''
}

const levels = ['real', 'natural', 'soft'] as const

const expected = {
  real: { blur: '0px', fog: '0%', contrast: '1', saturate: '1', refract: '1', stroke: '72%', edge: '36%' },
  natural: { blur: '5px', fog: '3.5%', contrast: '1', saturate: '1', refract: '0.65', stroke: '52%', edge: '26%' },
  soft: { blur: '30px', fog: '10%', contrast: '0.75', saturate: '0.35', refract: '0', stroke: '24%', edge: '12%' }
} as const

describe('高级材质规格', () => {
  it('三档令牌分别匹配真实、自然、柔和定义', () => {
    for (const level of levels) {
      const block = materialBlock(level)
      for (const [name, value] of Object.entries(expected[level])) {
        expect(token(block, `--msm-mat-${name}`), `${level}.${name}`).toBe(value)
      }
    }
    expect(css).not.toContain('--msm-mat-wash')
    expect(css).not.toContain('--msm-mat-veil')
  })

  it('三档模糊与雾面逐级增强，柔和档降低对比度和饱和度并补偿亮度', () => {
    const blur = levels.map(level => Number.parseFloat(expected[level].blur))
    const fog = levels.map(level => Number.parseFloat(expected[level].fog))
    expect(blur).toEqual([0, 5, 30])
    expect(fog[0]).toBe(0)
    expect(fog[1]).toBeGreaterThanOrEqual(3)
    expect(fog[1]).toBeLessThanOrEqual(4)
    expect(fog[2]).toBe(10)

    const real = materialBlock('real')
    const natural = materialBlock('natural')
    const soft = materialBlock('soft')
    expect(token(real, '--msm-mat-backdrop')).toBe('none')
    expect(token(natural, '--msm-mat-backdrop')).toBe('blur(var(--msm-mat-blur))')
    expect(token(soft, '--msm-mat-backdrop')).toBe(
      'blur(var(--msm-mat-blur)) contrast(var(--msm-mat-contrast)) saturate(var(--msm-mat-saturate)) brightness(1.12)'
    )
    expect(token(soft, '--msm-mat-backdrop')).not.toContain('url(')
    expect(css).toContain('backdrop-filter: var(--msm-mat-backdrop);')
    expect(scopeBlock('real')).toContain('backdrop-filter: var(--msm-glass-filter);')
    expect(scopeBlock('natural')).toContain('backdrop-filter: blur(var(--msm-mat-blur)) var(--msm-glass-filter);')
    expect(scopeBlock('soft')).toBe('')
  })

  it('左侧圆角月牙内嵌在阴影令牌首位，柔和档完全移除', () => {
    for (const level of ['real', 'natural'] as const) {
      const shadow = token(materialBlock(level), '--msm-mat-shadow')
      expect(shadow, level).toMatch(/^inset 2px 0 6px -2px rgba\(19, 8, 27, 0\.\d+\)/)
      expect(shadow, level).not.toContain('gradient')
      expect(shadow, level).toContain('inset 0 1px 1px')
    }
    expect(token(materialBlock('real'), '--msm-mat-shadow')).toContain('0.5),')
    expect(token(materialBlock('natural'), '--msm-mat-shadow')).toContain('0.26),')
    expect(token(materialBlock('soft'), '--msm-mat-shadow')).not.toContain('2px 0 6px')
    // 旧实现用拉伸的渐变贴片，会在小控件上叠成沿边灰带。
    expect(css).not.toContain('--msm-mat-arc')
    expect(css).not.toContain('radial-gradient(ellipse')
    expect(css).not.toContain('background-image: var(--msm')
  })

  it('雾面覆盖底色、描边 1px 且上亮下淡，柔和档带软边内晕', () => {
    const surfaceStart = css.indexOf(':is(.msm-sidebar, .msm-surface-glass')
    const surfaceRule = braceBlock(css, surfaceStart)
    expect(surfaceRule).toContain('background-color: color-mix(in srgb, var(--text-on-overlay) var(--msm-mat-fog), transparent)')
    expect(surfaceRule).toContain('border: 1px solid var(--msm-mat-stroke-color)')
    expect(surfaceRule).toContain('border-bottom-color: var(--msm-mat-edge-color)')
    expect(surfaceRule).toContain('box-shadow: var(--msm-mat-shadow)')
    expect(surfaceRule).toContain('backdrop-filter: var(--msm-mat-backdrop)')
    expect(surfaceRule).not.toContain('background-image')
    expect(materialBlock('real')).toContain('0 0 0 1px rgba(84, 34, 69, 0.06)')
    expect(materialBlock('soft')).toContain('inset 0 0 14px')
  })
})

describe('材质降级与边界保护', () => {
  it('系统不透明回退与强制色仍禁用背景滤镜', () => {
    expect(css).toContain('@scope (html[data-glass=\'opaque\'])')
    expect(css).toContain('@media (forced-colors: active)')
    expect(css).toContain('backdrop-filter: none !important;')
    expect(css).toContain('background: Canvas !important;')
  })

  it('材质规则只作用于允许降级的模式，并隔离第三方扩展', () => {
    expect(scopeBlock('soft')).toBe('')
    expect(scopeBlock('real')).toContain('to ([data-msm-extension])')
    expect(scopeBlock('natural')).toContain('to ([data-msm-extension])')
    expect(css.match(/@scope \(html\[data-msm-material\]:not\(\[data-glass='opaque'\]\)\) to \(\[data-msm-extension\]\)/g)).toHaveLength(1)
    expect(css).toContain('@scope (html[data-msm-material=\'real\']:not([data-glass=\'opaque\'])) to ([data-msm-extension])')
    expect(css).toContain('@scope (html[data-msm-material=\'natural\']:not([data-glass=\'opaque\'])) to ([data-msm-extension])')
    expect(css).not.toContain("html[data-msm-material='real'] [data-msm-extension]")
  })

  it('无 SVG 折射时真实档退为无滤镜，自然与柔和仍保留各自模糊', () => {
    const realFallback = scopeBlock('real')
    expect(realFallback).toContain('backdrop-filter: none;')
    expect(realFallback.indexOf('backdrop-filter: none;')).toBeLessThan(
      realFallback.indexOf('backdrop-filter: var(--msm-glass-filter);')
    )
    expect(scopeBlock('natural')).toContain('blur(var(--msm-mat-blur)) var(--msm-glass-filter)')
    expect(materialBlock('natural')).toContain('--msm-mat-backdrop: blur(var(--msm-mat-blur))')
    expect(materialBlock('soft')).toContain(
      '--msm-mat-backdrop: blur(var(--msm-mat-blur)) contrast(var(--msm-mat-contrast)) saturate(var(--msm-mat-saturate)) brightness(1.12)'
    )
  })

  it('折射倍率只接受三档令牌，非法值按档位回退并夹紧范围', () => {
    expect(resolveMaterialRefraction('real', '1')).toBe(1)
    expect(resolveMaterialRefraction('natural', '0.65')).toBeCloseTo(0.65)
    expect(resolveMaterialRefraction('soft', '0')).toBe(0)
    expect(resolveMaterialRefraction('natural', '')).toBeCloseTo(0.65)
    expect(resolveMaterialRefraction('real', undefined)).toBe(1)
    expect(resolveMaterialRefraction('soft', null)).toBe(0)
    expect(resolveMaterialRefraction('natural', '4')).toBe(1)
    expect(resolveMaterialRefraction('real', '-2')).toBe(0)
    expect(resolveMaterialRefraction('natural', 'bad')).toBeCloseTo(0.65)
    expect(resolveMaterialRefraction('unknown', 'bad')).toBeCloseTo(0.65)
  })

  it('按缩放后的可见尺寸定位，边缘触点不会越界，隐藏控件不发光', () => {
    const box = { left: 80, top: 30, width: 160, height: 40 }
    expect(contactPoint(box, 120, 60)).toEqual({ x: 25, y: 75 })
    expect(contactPoint(box, 75, 71)).toEqual({ x: 0, y: 100 })
    expect(contactPoint({ ...box, width: 0 }, 90, 35)).toBeNull()
  })

  it('首次使用自然档并开启光感，损坏或旧数据不影响可用字段', () => {
    for (const raw of [null, 'not-json', 'null', '{"level":"unknown","light":1}']) {
      expect(parseMaterial(raw)).toEqual({ level: 'natural', light: true })
    }
    expect(parseMaterial('{"level":"soft","light":false}')).toEqual({ level: 'soft', light: false })
    expect(parseMaterial('{"level":"real"}')).toEqual({ level: 'real', light: true })
    expect(parseMaterial('{"level":false,"light":false}')).toEqual({ level: 'natural', light: false })
  })
})