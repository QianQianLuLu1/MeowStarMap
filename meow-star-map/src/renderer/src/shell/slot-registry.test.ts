import { describe, expect, it } from 'vitest'
import type { PluginInfo } from '@shared/contracts/domains/plugins'
import type { GalleryViewContribution, PageContribution } from '@shared/plugin-sdk'
import { SlotRegistry } from './slot-registry'

const Page = () => null

function page(id: string): PageContribution {
  return { id, title: id, component: Page }
}

function view(id: string, order?: number): GalleryViewContribution {
  return { id, label: id, component: Page, order }
}

function plugin(overrides: Partial<PluginInfo> = {}): PluginInfo {
  return {
    name: 'meow-star-map.core-ui',
    version: '0.1.0',
    kind: 'core-ui',
    type: 'renderer',
    enabled: true,
    builtin: true,
    slots: ['page', 'sidebar.entry'],
    ...overrides
  }
}

const ext = (overrides: Partial<PluginInfo> = {}): PluginInfo =>
  plugin({ name: 'meow-star-map.example-extension', kind: 'extension', ...overrides })

describe('SlotRegistry', () => {
  it('commit 页面与侧边栏入口', () => {
    const registry = new SlotRegistry()
    registry.commit(plugin(), [page('core:gallery')], [
      { pageId: 'core:gallery', label: '图库', order: 10 }
    ])
    expect(registry.getPages().map((p) => p.id)).toEqual(['core:gallery'])
    expect(registry.getPage('core:gallery')?.plugin).toBe('meow-star-map.core-ui')
    expect(registry.getSidebar()).toHaveLength(1)
  })

  it('侧边栏按 order 排序', () => {
    const registry = new SlotRegistry()
    registry.commit(plugin(), [page('core:a'), page('core:b')], [
      { pageId: 'core:b', label: 'B', order: 90 },
      { pageId: 'core:a', label: 'A', order: 10 }
    ])
    expect(registry.getSidebar().map((e) => e.label)).toEqual(['A', 'B'])
  })

  it('页面 id 冲突整体拒绝', () => {
    const registry = new SlotRegistry()
    registry.commit(plugin(), [page('core:gallery')], [])
    expect(() => registry.commit(plugin(), [page('core:gallery')], [])).toThrow('页面 id 冲突')
  })

  it('core: 前缀对扩展插件保留', () => {
    const registry = new SlotRegistry()
    expect(() => registry.commit(ext(), [page('core:gallery')], [])).toThrow('为内置 UI 插件保留')
  })

  it('未声明 page 插槽不能注册页面', () => {
    const registry = new SlotRegistry()
    expect(() =>
      registry.commit(ext({ slots: ['sidebar.entry'] }), [page('extension:demo')], [])
    ).toThrow('未声明 page 插槽')
  })

  it('侧边栏入口必须引用已注册页面', () => {
    const registry = new SlotRegistry()
    expect(() =>
      registry.commit(ext(), [], [{ pageId: 'extension:missing', label: 'x' }])
    ).toThrow('引用了未注册页面')
  })

  it('同批贡献内页面可被侧边栏引用', () => {
    const registry = new SlotRegistry()
    registry.commit(ext(), [page('extension:demo')], [
      { pageId: 'extension:demo', label: '扩展示例' }
    ])
    expect(registry.getSidebar()).toHaveLength(1)
  })

  it('校验失败不落地任何贡献', () => {
    const registry = new SlotRegistry()
    expect(() =>
      registry.commit(ext(), [page('extension:ok'), page('core:bad')], [])
    ).toThrow()
    expect(registry.getPages()).toHaveLength(0)
  })

  it('分组入口的子页面须已注册', () => {
    const registry = new SlotRegistry()
    registry.commit(plugin(), [page('core:settings.plugins')], [
      {
        label: '设置',
        order: 90,
        children: [{ pageId: 'core:settings.plugins', label: '插件管理' }]
      }
    ])
    expect(registry.getSidebar()).toHaveLength(1)
  })

  it('空分组被拒绝', () => {
    const registry = new SlotRegistry()
    expect(() =>
      registry.commit(ext(), [], [{ label: '设置', children: [] }])
    ).toThrow('侧边栏分组不能为空')
  })

  it('分组引用未注册页面被拒绝', () => {
    const registry = new SlotRegistry()
    expect(() =>
      registry.commit(ext(), [], [
        { label: '设置', children: [{ pageId: 'extension:missing', label: '插件管理' }] }
      ])
    ).toThrow('引用了未注册页面')
  })

  it('图库视图按 order 排序并可被扩展插件注册', () => {
    const registry = new SlotRegistry()
    registry.commit(
      ext({ slots: ['gallery.view'] }),
      [],
      [],
      [view('timeline', 50), view('masonry', 10)]
    )
    expect(registry.getGalleryViews().map((item) => item.id)).toEqual(['masonry', 'timeline'])
    expect(registry.getGalleryViews()[0]?.plugin).toBe('meow-star-map.example-extension')
  })

  it('图库视图需声明插槽且 id 不冲突', () => {
    const registry = new SlotRegistry()
    expect(() => registry.commit(ext(), [], [], [view('grid')])).toThrow('未声明 gallery.view 插槽')
    registry.commit(plugin({ slots: ['gallery.view'] }), [], [], [view('grid')])
    expect(() => registry.commit(plugin({ slots: ['gallery.view'] }), [], [], [view('grid')])).toThrow(
      '图库视图 id 冲突'
    )
  })

  it('页面小组件需声明插槽并挂到指定页面', () => {
    const registry = new SlotRegistry()
    registry.commit(plugin(), [page('core:sync')], [])
    const widget = { id: 'ext:panel', pageId: 'core:sync', component: Page }
    expect(() => registry.commit(ext(), [], [], [], [], [], [widget])).toThrow(
      '未声明 page.widget 插槽'
    )
    registry.commit(ext({ slots: ['page.widget'] }), [], [], [], [], [], [widget])
    expect(registry.getPageWidgets()).toEqual([
      { id: 'ext:panel', pageId: 'core:sync', component: Page, plugin: 'meow-star-map.example-extension' }
    ])
    expect(() =>
      registry.commit(ext({ slots: ['page.widget'] }), [], [], [], [], [], [widget])
    ).toThrow('页面小组件 id 冲突')
  })

  it('core: 前缀视图 id 对扩展插件保留', () => {
    const registry = new SlotRegistry()
    expect(() => registry.commit(ext({ slots: ['gallery.view'] }), [], [], [view('core:grid')])).toThrow(
      '为内置 UI 插件保留'
    )
  })
})
