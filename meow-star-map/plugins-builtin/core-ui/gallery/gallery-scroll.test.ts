import { describe, expect, it } from 'vitest'
import {
  HOME_SCROLL_THRESHOLD,
  isHeroAtTop,
  reanchorGalleryScroll,
  resolveScrollPage
} from './gallery-scroll'

describe('首页与画廊共用滚动面', () => {
  it('首屏阈值统一为 8px：未滚动视为在顶端，滚动后不再提示', () => {
    expect(HOME_SCROLL_THRESHOLD).toBe(8)
    expect(isHeroAtTop(0)).toBe(true)
    expect(isHeroAtTop(7.9)).toBe(true)
    expect(isHeroAtTop(8)).toBe(false)
    expect(isHeroAtTop(800)).toBe(false)
  })

  it('跨过首屏边界切到画廊，两个方向各留回差', () => {
    expect(resolveScrollPage(0, 900, 'core:home')).toBe('core:home')
    expect(resolveScrollPage(898, 900, 'core:home')).toBe('core:home')
    expect(resolveScrollPage(900, 900, 'core:home')).toBe('core:gallery')
    expect(resolveScrollPage(896, 900, 'core:gallery')).toBe('core:gallery')
    expect(resolveScrollPage(894, 900, 'core:gallery')).toBe('core:home')
  })

  it('窗口高度变化时画廊段重新锚定，首页段保持原位', () => {
    expect(reanchorGalleryScroll(700, 700, 900, 'core:gallery')).toBe(900)
    expect(reanchorGalleryScroll(950, 700, 900, 'core:gallery')).toBe(1150)
    expect(reanchorGalleryScroll(950, 900, 700, 'core:gallery')).toBe(750)
    expect(reanchorGalleryScroll(120, 700, 900, 'core:gallery')).toBe(120)
    expect(reanchorGalleryScroll(300, 700, 900, 'core:home')).toBe(300)
    expect(reanchorGalleryScroll(700, 700, 700, 'core:gallery')).toBe(700)
  })
})
