import { validateManifest } from '@shared/plugin-kernel/manifest'
import type { RendererPlugin } from '@shared/plugin-sdk'
import { AboutPage } from './AboutPage'
import { AppearancePage } from './AppearancePage'
import { CategoriesPage } from './CategoriesPage'
import { DiagnosticsPage } from './DiagnosticsPage'
import { GalleryPage } from './GalleryPage'
import { GridGalleryView } from './gallery/GridGalleryView'
import { HistoryPage } from './HistoryPage'
import { ListGalleryView } from './gallery/ListGalleryView'
import { MasonryGalleryView } from './gallery/MasonryGalleryView'
import { TimelineGalleryView } from './gallery/TimelineGalleryView'
import { PluginsPage } from './PluginsPage'
import { ProfilesPage } from './ProfilesPage'
import { RecycleBinPage } from './RecycleBinPage'
import { SettingsPage } from './SettingsPage'

export const plugin: RendererPlugin = {
  manifest: validateManifest({
    name: 'meow-star-map.core-ui',
    version: '3.0.0',
    kind: 'core-ui',
    type: 'renderer',
    description: '内置默认界面：图库核心 UI（保底插件，不可禁用）',
    engines: { meowStarMap: '^3.0.0' },
    slots: ['page', 'sidebar.entry', 'settings.section', 'gallery.view']
  }),
  activate(ctx) {
    // 首页与画廊是同一个滚动面的两段：页面组件一致，切换时 React 不重建、滚动位置不丢
    ctx.registerPage({
      id: 'core:home',
      title: '首页',
      component: GalleryPage,
      edgeToEdge: true
    })
    ctx.registerPage({
      id: 'core:gallery',
      title: '画廊',
      component: GalleryPage,
      edgeToEdge: true
    })
    ctx.registerPage({ id: 'core:categories', title: '分类', component: CategoriesPage })
    ctx.registerPage({ id: 'core:trash', title: '回收站', component: RecycleBinPage })
    ctx.registerPage({ id: 'core:settings.general', title: '通用设置', component: SettingsPage })
    ctx.registerPage({ id: 'core:settings.profiles', title: '游戏档案', component: ProfilesPage })
    ctx.registerPage({ id: 'core:settings.history', title: '操作历史', component: HistoryPage })
    ctx.registerPage({ id: 'core:settings.diagnostics', title: '诊断', component: DiagnosticsPage })
    ctx.registerPage({ id: 'core:settings.appearance', title: '外观', component: AppearancePage })
    ctx.registerPage({ id: 'core:settings.plugins', title: '插件管理', component: PluginsPage })
    ctx.registerGalleryView({
      id: 'waterfall',
      label: '瀑布流',
      component: MasonryGalleryView,
      order: 5
    })
    ctx.registerGalleryView({ id: 'grid', label: '网格', component: GridGalleryView, order: 10 })
    ctx.registerGalleryView({ id: 'list', label: '列表', component: ListGalleryView, order: 20 })
    ctx.registerGalleryView({
      id: 'timeline',
      label: '时间线',
      component: TimelineGalleryView,
      order: 30
    })
    ctx.registerSidebarEntry({ pageId: 'core:home', label: '首页', order: 10 })
    ctx.registerSidebarEntry({ pageId: 'core:gallery', label: '画廊', order: 12 })
    ctx.registerSidebarEntry({ pageId: 'core:categories', label: '分类', order: 15 })
    ctx.registerSidebarEntry({ pageId: 'core:trash', label: '回收站', order: 20 })
    ctx.registerPage({ id: 'core:about', title: '关于', component: AboutPage })
    ctx.registerSidebarEntry({ pageId: 'core:about', label: '关于', order: 100 })
    ctx.registerSidebarEntry({
      label: '设置',
      order: 90,
      children: [
        { pageId: 'core:settings.general', label: '通用' },
        { pageId: 'core:settings.profiles', label: '游戏档案' },
        { pageId: 'core:settings.history', label: '操作历史' },
        { pageId: 'core:settings.diagnostics', label: '诊断' },
        { pageId: 'core:settings.appearance', label: '外观' },
        { pageId: 'core:settings.plugins', label: '插件管理' }
      ]
    })
  }
}
