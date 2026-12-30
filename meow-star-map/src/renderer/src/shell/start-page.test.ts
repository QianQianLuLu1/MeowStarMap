import { describe, expect, it } from 'vitest'
import type { PageContribution } from '@shared/plugin-sdk'
import { buildMenu } from './menu'
import type { RegisteredPage } from './slot-registry'
import { resolveStartupPageId, shouldRevealChrome } from './start-page'

function page(id: string, title: string, menu?: PageContribution['menu']): RegisteredPage {
  return {
    id,
    title,
    component: () => null,
    plugin: 'test',
    ...(menu ? { menu } : {})
  }
}

describe('启动落点与壳层可见性', () => {
  it('默认落在画廊，即使首页排在最前', () => {
    const pages = [
      page('core:home', '首页', { order: 10 }),
      page('core:gallery', '画廊', { order: 20 })
    ]
    expect(resolveStartupPageId(pages, buildMenu(pages, []))).toBe('core:gallery')
  })

  it('画廊被隐藏或不存在时回落菜单首页', () => {
    const hidden = [
      page('core:home', '首页', { order: 10 }),
      page('core:gallery', '画廊', { order: 20, hidden: true })
    ]
    expect(resolveStartupPageId(hidden, buildMenu(hidden, []))).toBe('core:home')

    const missing = [page('core:home', '首页', { order: 10 })]
    expect(resolveStartupPageId(missing, buildMenu(missing, []))).toBe('core:home')
  })

  it('非首页展开壳层，大屏首页保持沉浸隐藏', () => {
    expect(shouldRevealChrome(null)).toBe(false)
    expect(shouldRevealChrome('core:home')).toBe(false)
    expect(shouldRevealChrome('core:gallery')).toBe(true)
  })

  it('工作台模式的首页按普通页面展开壳层', () => {
    expect(shouldRevealChrome('core:home', 'workspace')).toBe(true)
    expect(shouldRevealChrome('core:gallery', 'workspace')).toBe(true)
  })
})
