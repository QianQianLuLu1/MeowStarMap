import { validateManifest } from '@shared/plugin-kernel/manifest'
import type { RendererPlugin } from '@shared/plugin-sdk'
import { AboutPage } from './AboutPage'
import { AiModelsPage } from './AiModelsPage'
import { AppearancePage } from './AppearancePage'
import { CategoriesPage } from './CategoriesPage'
import { DiagnosticsPage } from './DiagnosticsPage'
import { GalleryPage } from './GalleryPage'
import { GridGalleryView } from './gallery/GridGalleryView'
import { HistoryPage } from './HistoryPage'
import { ListGalleryView } from './gallery/ListGalleryView'
import { MasonryGalleryView } from './gallery/MasonryGalleryView'
import { TimelineGalleryView } from './gallery/TimelineGalleryView'
import { PluginSettingsPage } from './PluginSettingsPage'
import { PluginsPage } from './PluginsPage'
import { ImportPage } from './ImportPage'
import { SyncPage } from './SyncPage'
import { TasksPage } from './TasksPage'
import { ProfilesPage } from './ProfilesPage'
import { RecycleBinPage } from './RecycleBinPage'
import { SettingsPage } from './SettingsPage'

export const plugin: RendererPlugin = {
  manifest: validateManifest({
    name: 'meow-star-map.core-ui',
    version: '3.0.0',
    kind: 'core-ui',
    type: 'renderer',
    description: '内置默认界面：图库默认 UI（内置插件，不可禁用）',
    engines: { meowStarMap: '^3.0.0' },
    slots: ['page', 'settings.section', 'gallery.view']
  }),
  activate(ctx) {
    // 首页与画廊是同一个滚动面的两段：页面组件一致，切换时 React 不重建、滚动位置不丢
    ctx.registerPage({
      id: 'core:home',
      title: '首页',
      component: GalleryPage,
      edgeToEdge: true,
      menu: { order: 10 }
    })
    ctx.registerPage({
      id: 'core:gallery',
      title: '画廊',
      component: GalleryPage,
      edgeToEdge: true,
      menu: { order: 12 }
    })
    ctx.registerPage({
      id: 'core:categories',
      title: '分类',
      component: CategoriesPage,
      menu: { order: 15 }
    })
    ctx.registerPage({
      id: 'core:trash',
      title: '回收站',
      component: RecycleBinPage,
      menu: { order: 20 }
    })
    ctx.registerPage({
      id: 'core:settings.general',
      title: '通用设置',
      component: SettingsPage,
      menu: { parent: 'settings', label: '通用', order: 10 }
    })
    ctx.registerPage({
      id: 'core:settings.import',
      title: '导入',
      component: ImportPage,
      menu: { parent: 'settings', order: 20 }
    })
    ctx.registerPage({
      id: 'core:settings.profiles',
      title: '游戏档案',
      component: ProfilesPage,
      menu: { order: 25 }
    })
    ctx.registerPage({
      id: 'core:sync',
      title: '同步',
      component: SyncPage,
      menu: { order: 28 }
    })
    ctx.registerPage({
      id: 'core:tasks',
      title: '任务',
      component: TasksPage,
      menu: { order: 29 }
    })
    ctx.registerPage({
      id: 'core:settings.history',
      title: '操作历史',
      component: HistoryPage,
      menu: { parent: 'settings', order: 30 }
    })
    ctx.registerPage({
      id: 'core:settings.diagnostics',
      title: '诊断',
      component: DiagnosticsPage,
      menu: { parent: 'settings', order: 40 }
    })
    ctx.registerPage({
      id: 'core:settings.ai',
      title: 'AI 模型',
      component: AiModelsPage,
      menu: { parent: 'settings', order: 45 }
    })
    ctx.registerPage({
      id: 'core:settings.appearance',
      title: '外观',
      component: AppearancePage,
      menu: { parent: 'settings', order: 50 }
    })
    ctx.registerPage({
      id: 'core:settings.plugin-settings',
      title: '插件设置',
      component: PluginSettingsPage,
      menu: { parent: 'settings', order: 55 }
    })
    ctx.registerPage({
      id: 'core:settings.plugins',
      title: '插件管理',
      component: PluginsPage,
      menu: { parent: 'settings', order: 60 }
    })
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
    ctx.registerPage({
      id: 'core:about',
      title: '关于',
      component: AboutPage,
      menu: { parent: 'settings', order: 70 }
    })
  }
}
