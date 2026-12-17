import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const read = (relative: string): string => fs.readFileSync(path.resolve(root, relative), 'utf-8')
const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '')

const cssSource = read('plugins-builtin/core-ui/motion/jelly-switch.css')
const css = stripComments(cssSource)
const flat = css.replace(/\s+/g, ' ')
const ui = stripComments(read('plugins-builtin/core-ui/components/ui.tsx'))
const interactions = stripComments(read('plugins-builtin/core-ui/motion/interactions.css'))
const material = stripComments(read('plugins-builtin/core-ui/motion/material.css'))
const globalMotion = stripComments(read('src/renderer/src/theme/motion.css'))

function keyframesBlockOf(name: string): string {
  const start = css.indexOf(`@keyframes ${name} {`)
  if (start < 0) return ''
  let depth = 0
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1)
  }
  return ''
}

function scaleFrames(name: string): Array<{ x: number; y: number }> {
  return [...keyframesBlockOf(name).matchAll(/scale:\s*([\d.]+)\s+([\d.]+)/g)].map(match => ({
    x: Number(match[1]),
    y: Number(match[2])
  }))
}

describe('果冻开关正常场景：300ms 弹簧、胶囊回弹与灰绿轨道', () => {
  it('使用 300ms 与带回弹的弹簧曲线，并带有令牌缺失兜底', () => {
    expect(css).toContain('--msm-jelly-duration: 300ms')
    expect(css).toContain('--msm-jelly-spring: cubic-bezier(0.34, 1.56, 0.64, 1)')
    expect(flat).toContain('var(--msm-jelly-duration, 300ms)')
    expect(flat).toContain('var(--msm-jelly-spring, cubic-bezier(0.34, 1.56, 0.64, 1))')
  })

  it('关闭态轨道为中性灰，开启态为绿色且不再引用粉色强调色', () => {
    const baseRule = css.match(/\.msm-jelly-switch\s*\{[^}]*\}/)?.[0] ?? ''
    const checkedRule = css.match(/\.msm-jelly-switch\[aria-checked='true'\]\s*\{[^}]*\}/)?.[0] ?? ''
    expect(baseRule).toContain('background-color: var(--hover-bg-strong)')
    expect(checkedRule).toContain('background-color: var(--success)')
    expect(checkedRule).not.toContain('--accent')
  })

  it('位移与拉伸分属 translate 和 scale 两个属性，避免过渡与关键帧互相覆盖', () => {
    const fullScope = flat.slice(flat.indexOf("@scope (html[data-motion-controls='full']"))
    expect(fullScope).toContain('button.msm-jelly-switch > span')
    expect(fullScope).toContain('transition: translate var(--msm-jelly-duration, 300ms)')
    expect(css).toContain('translate: calc(var(--msm-switch-width) - var(--msm-switch-height)) -50%')
    expect(fullScope).toContain('animation: msm-jelly-switch-on')
    expect(fullScope).toContain('animation: msm-jelly-switch-off')
  })

  it('开关方向各有独立关键帧：中途横向拉长、抵达后压缩再恢复圆形', () => {
    for (const name of ['msm-jelly-switch-on', 'msm-jelly-switch-off']) {
      const frames = scaleFrames(name)
      expect(frames.length, `${name} 帧数不足`).toBeGreaterThanOrEqual(4)
      expect(frames[0]).toEqual({ x: 1, y: 1 })
      expect(frames[frames.length - 1]).toEqual({ x: 1, y: 1 })
      expect(frames.some(frame => frame.x > 1.2 && frame.y === 1)).toBe(true)
      expect(frames.some(frame => frame.x < 1 && frame.y === 1)).toBe(true)
    }
  })

  it('组件提供 sm / md / lg 三种尺寸，圆点和行程由 CSS 变量自动推导', () => {
    expect(css).toContain('--msm-switch-width: 40px')
    expect(css).toContain('--msm-switch-height: 24px')
    expect(css).toContain('--msm-switch-width: 32px')
    expect(css).toContain('--msm-switch-height: 18px')
    expect(css).toContain('--msm-switch-width: 48px')
    expect(css).toContain('--msm-switch-height: 28px')
    expect(css).toContain('width: calc(var(--msm-switch-height) - var(--msm-switch-pad) * 2)')
    expect(ui).toContain('size?: SwitchSize')
    expect(ui).toContain('data-size={normalizeSwitchSize(size)}')
  })

  it('保留原生按钮语义与键盘能力，点击后才调用受控回调', () => {
    expect(ui).toContain('type="button"')
    expect(ui).toContain('role="switch"')
    expect(ui).toContain('aria-checked={isChecked}')
    expect(ui).toContain('data-msm-motion="controls"')
    expect(ui).toContain('if (!disabled) onChange?.(!isChecked)')
    expect(ui).not.toContain('setChecked(')
  })
})

describe('果冻开关边界场景：峰值、禁用、动效降级与隔离', () => {
  it('拉伸峰值限制在 1.2–1.4，首尾严格恢复圆形', () => {
    for (const name of ['msm-jelly-switch-on', 'msm-jelly-switch-off']) {
      const peak = Math.max(...scaleFrames(name).map(frame => frame.x))
      expect(peak).toBeGreaterThan(1.2)
      expect(peak).toBeLessThanOrEqual(1.4)
    }
  })

  it('禁用时立即取消关键帧并收敛为圆形，不残留拉伸', () => {
    const disabledRule = css.match(/\.msm-jelly-switch:disabled > span\s*\{[^}]*\}/)?.[0] ?? ''
    expect(disabledRule).toContain('animation: none !important')
    expect(disabledRule).toContain('scale: 1 1 !important')
    expect(ui).toContain('disabled={disabled}')
  })

  it('仅完整动效启用位移与关键帧；精简/关闭沿用宿主 100ms 颜色与立即终态规则', () => {
    expect(css).toContain("@scope (html[data-motion-controls='full'] [data-msm-scope])")
    expect(ui).toContain('data-jelly-dir={animate ? jellyDir ?? undefined : undefined}')
    expect(globalMotion).toContain('html[data-motion-controls="reduced"] [data-msm-motion="controls"]')
    expect(globalMotion).toContain('html[data-motion-controls="off"] [data-msm-motion="controls"]')
    expect(globalMotion).toContain('transition-duration: 100ms !important')
    expect(globalMotion).toContain('animation: none !important')
  })

  it('移除原有按压缩放，避免和胶囊关键帧竞争 scale', () => {
    expect(interactions).not.toContain("[role='switch']:enabled:active > span")
    expect(interactions).not.toContain("[role='switch'][aria-checked='true'] > span")
  })

  it('保持扩展边界并保留高对比度下的开关色彩覆盖', () => {
    expect(css.match(/to \(\[data-msm-extension\]\)/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
    expect(material).toContain("button[role='switch'] > span { background: CanvasText; }")
    expect(material).toContain("button[role='switch'][aria-checked='true'] > span { background: HighlightText; }")
  })
})

describe('果冻开关异常场景：受控异常输入与中断安全', () => {
  it('非法 size 回退 md，不抛异常', () => {
    expect(ui).toContain("return size === 'sm' || size === 'lg' ? size : 'md'")
    expect(ui).toContain("size = 'md'")
  })

  it('onChange 缺省或父组件不更新 checked 时不会误播动画', () => {
    expect(ui).toContain('onChange?.(!isChecked)')
    expect(ui).toMatch(/const changed = previousChecked\.current !== isChecked/)
    expect(ui).toMatch(/if \(jellyRunning\.current\) return/)
    expect(ui).toMatch(/jellyRunning\.current = true\s*setJellyDir\(isChecked \? 'on' : 'off'\)/)
    expect(ui).toMatch(/if \(!animate \|\| disabled\) \{\s*jellyRunning\.current = false\s*setJellyDir\(null\)\s*return\s*\}/)
  })

  it('卸载与中断不依赖计时器或监听器', () => {
    expect(ui).not.toMatch(/set(?:Timeout|Interval)\s*\(/)
    expect(css).not.toContain('animation-fill-mode: forwards')
    expect(css).toMatch(/scale:\s*1 1;/)
  })
})

describe('果冻开关状态一致性：悬停、禁用、快速连点与生命周期', () => {
  it('启用态悬停分别加深未选中与选中轨道，禁用态不响应悬停', () => {
    expect(css).toMatch(/\.msm-jelly-switch:enabled:hover\s*\{[^}]*color-mix\(in srgb, var\(--hover-bg-strong\)/)
    expect(css).toMatch(/\.msm-jelly-switch\[aria-checked='true'\]:enabled:hover\s*\{[^}]*color-mix\(in srgb, var\(--success\)/)
    expect(css).not.toMatch(/\.msm-jelly-switch:hover\s*\{/)
    expect(css).not.toMatch(/\.msm-jelly-switch\[aria-checked='true'\]:hover\s*\{/)
  })

  it('禁用态停止颜色、位移过渡并弱化饱和度，保持清晰选中色', () => {
    const disabledRule = css.match(/\.msm-jelly-switch:disabled\s*\{[^}]*\}/)?.[0] ?? ''
    expect(disabledRule).toContain('cursor: not-allowed')
    expect(disabledRule).toContain('filter: saturate(0.72)')
    expect(disabledRule).toContain('transition: none !important')
    expect(css).toContain("background-color: var(--success)")
  })

  it('快速连点期间不重播拉伸关键帧，结束后再复位动画状态', () => {
    expect(ui).toMatch(/if \(jellyRunning\.current\) return/)
    expect(ui).toContain('onAnimationEnd={finishJelly}')
    expect(ui).toContain("addEventListener('animationcancel', finishJelly)")
    expect(ui).toContain("removeEventListener('animationcancel', finishJelly)")
    expect(ui).toMatch(/jellyRunning\.current = false\s*setJellyDir\(null\)/)
  })

  it('禁用或动效关闭时清空方向状态，重新启用不会重播旧动画', () => {
    expect(ui).toMatch(/if \(!animate \|\| disabled\) \{\s*jellyRunning\.current = false\s*setJellyDir\(null\)/)
    expect(ui).toContain('data-jelly-dir={animate ? jellyDir ?? undefined : undefined}')
    expect(css).toContain('.msm-jelly-switch:disabled > span')
  })
})