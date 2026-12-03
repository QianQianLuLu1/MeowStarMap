import { validateManifest } from '@shared/plugin-kernel/manifest'
import type { RendererPlugin } from '@shared/plugin-sdk'
import { GalleryPage } from './GalleryPage'
import { SettingsPage } from './SettingsPage'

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
    ctx.registerPage({ id: 'core:settings', title: '设置', component: SettingsPage })
    ctx.registerSidebarEntry({ pageId: 'core:gallery', label: '图库', order: 10 })
    ctx.registerSidebarEntry({ pageId: 'core:settings', label: '设置', order: 90 })
  }
}
