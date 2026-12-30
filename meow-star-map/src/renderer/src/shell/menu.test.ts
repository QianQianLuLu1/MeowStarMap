import { describe, expect, it } from 'vitest'
import type { PageContribution } from '@shared/plugin-sdk'
import { buildMenu, firstPageId } from './menu'
import type { RegisteredPage } from './slot-registry'

function page(
  id: string,
  title: string,
  menu?: PageContribution['menu'],
  plugin = 'test'
): RegisteredPage {
  return {
    id,
    title,
    component: () => null,
    plugin,
    ...(menu ? { menu } : {})
  }
}

describe('buildMenu', () => {
  it('由页面 menu 元数据生成一级项和宿主分组', () => {
    const menu = buildMenu(
      [
        page('core:home', '首页', { order: 10 }),
        page('core:about', '关于', { order: 100 }),
        page('core:settings.general', '通用设置', {
          parent: 'settings',
          label: '通用',
          order: 10
        }),
        page('core:settings.import', '导入', { parent: 'settings', order: 20 })
      ],
      []
    )

    expect(menu.map((node) => node.label)).toEqual(['首页', '设置', '关于'])
    const settings = menu.find((node) => node.label === '设置')
    expect(settings?.children?.map((node) => node.label)).toEqual(['通用', '导入'])
    expect(firstPageId(menu)).toBe('core:home')
  })

  it('隐藏页面不进入菜单，未挂到已知分组的页面保持一级', () => {
    const menu = buildMenu(
      [
        page('core:home', '首页', { order: 10, hidden: true }),
        page('extension:page', '插件页', { parent: 'missing', order: 20 })
      ],
      []
    )
    expect(menu.map((node) => node.label)).toEqual(['插件页'])
  })

  it('菜单黑名单中的插件即使声明 menu 或 sidebar.entry 也不进入菜单', () => {
    const menu = buildMenu(
      [
        page('core:home', '首页', { order: 10 }),
        page('flashgaze:results', 'FlashGaze', { label: 'FlashGaze', order: 180 }, 'flashgaze')
      ],
      [{ plugin: 'meow.editor', pageId: 'editor:page', label: '编辑器', order: 40 }]
    )
    expect(menu.map((node) => node.label)).toEqual(['首页'])
  })

  it('兼容旧 sidebar.entry，并避免与页面 menu 重复', () => {
    const menu = buildMenu(
      [
        page('core:home', '首页', { order: 10 }),
        page('core:settings.general', '通用设置', {
          parent: 'settings',
          label: '通用',
          order: 10
        })
      ],
      [
        { plugin: 'legacy', pageId: 'core:home', label: '重复首页' },
        { plugin: 'legacy', pageId: 'legacy:page', label: '旧页面', order: 50 },
        {
          plugin: 'legacy',
          label: '设置',
          order: 90,
          children: [{ pageId: 'legacy:child', label: '旧设置项', order: 20 }]
        }
      ]
    )

    expect(menu.map((node) => node.label)).toEqual(['首页', '旧页面', '设置'])
    const settings = menu.find((node) => node.label === '设置')
    expect(settings?.children?.map((node) => node.label)).toEqual(['通用', '旧设置项'])
  })
})
