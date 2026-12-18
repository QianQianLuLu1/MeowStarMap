import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { contactPoint, parseMaterial } from './material'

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
  real: { blur: '0px', fog: '0%', contrast: '1', saturate: '1', refract: '1', stroke: '72%' },
  natural: { blur: '5px', fog: '3.5%', contrast: '1', saturate: '1', refract: '0.65', stroke: '52%' },
  soft: { blur: '40px', fog: '20%', contrast: '0.8', saturate: '0.4', refract: '0', stroke: '24%' }
} as const

describe('高级材质规格', () => {
  it('三档令牌分别匹配真实、自然、柔和定义', () => {
    for (const level of levels) {
      const block = materialBlock(level)
      for (const [name, value] of Object.entries(expected[level])) {
        expect(token(block, `--msm-mat-${name}`), `${level}.${name}`).toBe(value)
      }
    }
    for (const level of levels) {
      const block = materialBlock(level)
      expect(block).not.toContain('--msm-mat-arc')
      expect(block).not.toContain('radial-gradient')
    }
    expect(css).not.toContain('--msm-mat-wash')
    expect(css).not.toContain('--msm-mat-veil')
  })

  it('三档滤镜与雾面严格递进，柔和档命中 contrast(0.8) 与 saturate(0.4)', () => {
    const blur = levels.map(level => parseFloat(expected[level].blur))
    const fog = levels.map(level => parseFloat(expected[level].fog))
    const [realBlur, naturalBlur, softBlur] = blur
    const [realFog, naturalFog, softFog] = fog
    expect(realBlur).toBe(0)
    expect(realBlur!).toBeLessThan(naturalBlur!)
    expect(naturalBlur!).toBeLessThan(softBlur!)
    expect(realFog).toBe(0)
    expect(naturalFog!).toBeGreaterThanOrEqual(3)
    expect(naturalFog!).toBeLessThanOrEqual(4)
    expect(naturalFog!).toBeLessThan(softFog!)

    const realScope = scopeBlock('real')
    const naturalScope = scopeBlock('natural')
    const softScope = scopeBlock('soft')
    expect(realScope).not.toContain('blur(')
    expect(realScope).toContain('backdrop-filter: var(--msm-glass-filter)')
    expect(naturalScope).toContain('backdrop-filter: blur(5px) var(--msm-glass-filter)')
    expect(softScope).toContain('backdrop-filter: blur(40px) contrast(0.8) saturate(0.4)')
    expect(softScope).not.toContain('var(--msm-glass-filter)')
  })

  it('雾面覆盖底色且不保留装饰图像，亮描边固定为 1px', () => {
    const surfaceStart = css.indexOf(':is(.msm-sidebar, .msm-surface-glass')
    const surfaceRule = braceBlock(css, surfaceStart)
    expect(surfaceRule).toContain('background-color: color-mix(in srgb, var(--text-on-overlay) var(--msm-mat-fog), transparent)')
    expect(surfaceRule).toContain('background-image: none;')
    expect(surfaceRule).toContain('border: 1px solid var(--msm-mat-stroke-color)')
    expect(surfaceRule).toContain('box-shadow: var(--msm-mat-shadow)')
    expect(surfaceRule).not.toContain('background-position')
    expect(css).not.toContain('background-image: var(--msm-mat-arc-image)')
    expect(materialBlock('real')).toContain('--msm-mat-shadow: none')
    expect(materialBlock('soft')).toContain('--msm-mat-shadow: inset')
  })

  it('三档材质均不绘制圆角暗弧或装饰背景图像', () => {
    expect(css).not.toContain('--msm-mat-arc')
    expect(css).not.toContain('--msm-mat-arc-image')
    expect(css).not.toContain('circle at 22px 22px')
    expect(css).not.toContain('circle at 22px 6px')
    expect(css).not.toContain('left top, left bottom')
    expect(css).not.toContain('28px 28px')
    for (const level of levels) {
      expect(materialBlock(level)).not.toContain('radial-gradient')
      expect(materialBlock(level)).not.toContain('background-image')
    }
    expect(css).toContain('background: radial-gradient(circle var(--msm-glow) at var(--msm-contact),')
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
    for (const level of ['real', 'natural', 'soft'] as const) {
      expect(scopeBlock(level)).toContain('to ([data-msm-extension])')
    }
    expect(css).toContain(':not([data-glass=\'opaque\'])')
    expect(css).not.toContain("html[data-msm-material='real'] [data-msm-extension]")
  })

  it('无 SVG 折射时真实档退为无滤镜，自然与柔和仍保留各自模糊', () => {
    const realScope = scopeBlock('real')
    expect(realScope).toMatch(/backdrop-filter: none;/)
    expect(realScope.indexOf('backdrop-filter: none;')).toBeLessThan(
      realScope.indexOf('backdrop-filter: var(--msm-glass-filter);')
    )
    expect(scopeBlock('natural')).toContain('backdrop-filter: blur(5px);')
    expect(scopeBlock('soft')).toContain('backdrop-filter: blur(40px) contrast(0.8) saturate(0.4);')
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