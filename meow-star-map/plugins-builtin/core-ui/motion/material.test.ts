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
  real: { blur: '0px', fog: '0%', contrast: '1', saturate: '1', refract: '1', stroke: '72%', arc: '24%' },
  natural: { blur: '5px', fog: '3.5%', contrast: '1', saturate: '1', refract: '0.65', stroke: '52%', arc: '14%' },
  soft: { blur: '40px', fog: '20%', contrast: '0.8', saturate: '0.4', refract: '0', stroke: '24%', arc: '0%' }
} as const

describe('高级材质规格', () => {
  it('三档令牌分别匹配真实、自然、柔和定义', () => {
    for (const level of levels) {
      const block = materialBlock(level)
      for (const [name, value] of Object.entries(expected[level])) {
        expect(token(block, `--msm-mat-${name}`), `${level}.${name}`).toBe(value)
      }
    }
    expect(token(materialBlock('soft'), '--msm-mat-arc-image')).toBe('none')
    expect(css).not.toContain('--msm-mat-wash')
    expect(css).not.toContain('--msm-mat-veil')
  })

  it('三档滤镜与雾面严格递进，柔和档命中 contrast(0.8) 与 saturate(0.4)', () => {
    const blur = levels.map(level => parseFloat(expected[level].blur))
    const fog = levels.map(level => parseFloat(expected[level].fog))
    const arc = levels.map(level => parseFloat(expected[level].arc))
    const [realBlur, naturalBlur, softBlur] = blur
    const [realFog, naturalFog, softFog] = fog
    const [realArc, naturalArc, softArc] = arc
    expect(realBlur).toBe(0)
    expect(realBlur!).toBeLessThan(naturalBlur!)
    expect(naturalBlur!).toBeLessThan(softBlur!)
    expect(realFog).toBe(0)
    expect(naturalFog!).toBeGreaterThanOrEqual(3)
    expect(naturalFog!).toBeLessThanOrEqual(4)
    expect(naturalFog!).toBeLessThan(softFog!)
    expect(realArc!).toBeGreaterThan(naturalArc!)
    expect(naturalArc!).toBeGreaterThan(softArc!)

    const realScope = scopeBlock('real')
    const naturalScope = scopeBlock('natural')
    const softScope = scopeBlock('soft')
    expect(realScope).not.toContain('blur(')
    expect(realScope).toContain('backdrop-filter: var(--msm-glass-filter)')
    expect(naturalScope).toContain('backdrop-filter: blur(5px) var(--msm-glass-filter)')
    expect(softScope).toContain('backdrop-filter: blur(40px) contrast(0.8) saturate(0.4)')
    expect(softScope).not.toContain('var(--msm-glass-filter)')
  })

  it('雾面完整覆盖底色与图像层，亮描边固定为 1px', () => {
    expect(css).toContain('background-color: color-mix(in srgb, var(--text-on-overlay) var(--msm-mat-fog), transparent)')
    expect(css).toContain('background-image: var(--msm-mat-arc-image)')
    expect(css).toContain('border: 1px solid var(--msm-mat-stroke-color)')
    expect(materialBlock('real')).toContain('--msm-mat-shadow: none')
    expect(materialBlock('soft')).toContain('--msm-mat-shadow: inset')
  })

  it('真实与自然保留圆角暗弧层，柔和档完全消失', () => {
    expect(materialBlock('real')).toContain('radial-gradient(circle at 22px 22px')
    expect(materialBlock('real')).toContain('radial-gradient(circle at 22px 6px')
    expect(materialBlock('natural')).toContain('radial-gradient(circle at 22px 22px')
    expect(materialBlock('soft')).toContain('--msm-mat-arc: 0%')
    expect(materialBlock('soft')).toContain('--msm-mat-arc-image: none')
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