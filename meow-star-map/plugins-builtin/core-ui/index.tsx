import { validateManifest } from '@shared/plugin-kernel/manifest'
import type { RendererPlugin } from '@shared/plugin-sdk'
import { GalleryPage } from './GalleryPage'
import { PluginsPage } from './PluginsPage'

export const plugin: RendererPlugin = {
  manifest: validateManifest({
    name: 'meow-star-map.core-ui',
    version: '0.1.0',
    kind: 'core-ui',
    type: 'renderer',
    description: '内置默认界面：图库核心 UI（保底插件，不可禁用）',
    engines: { meowStarMap: '^0.1.0' },
    slots: ['page', 'sidebar.entry', 'settings.section']
  }),
  activate(ctx) {
    ctx.registerPage({ id: 'core:gallery', title: '图库', component: GalleryPage })
    ctx.registerPage({ id: 'core:settings.plugins', title: '插件管理', component: PluginsPage })
    ctx.registerSidebarEntry({ pageId: 'core:gallery', label: '图库', order: 10 })
    ctx.registerSidebarEntry({
      label: '设置',
      order: 90,
      children: [{ pageId: 'core:settings.plugins', label: '插件管理' }]
    })
  }
}
