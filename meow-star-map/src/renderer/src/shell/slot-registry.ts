import type { PluginInfo } from '@shared/contracts/domains/plugins'
import { CORE_SLOT_PREFIX, isCoreSlotId } from '@shared/plugin-kernel/manifest'
import { isMenuBlocked } from './menu-policy'
import {
  isSidebarGroup,
  type GalleryViewContribution,
  type MediaActionContribution,
  type PageContribution,
  type PageWidgetContribution,
  type RegisteredMediaAction,
  type RegisteredPageWidget,
  type RegisteredSettingsSection,
  type SettingsSectionContribution,
  type SidebarEntryContribution
} from '@shared/plugin-sdk'

export interface RegisteredPage extends PageContribution {
  plugin: string
}

export type RegisteredSidebarEntry = SidebarEntryContribution & { plugin: string }

export type RegisteredGalleryView = GalleryViewContribution & { plugin: string }

const DEFAULT_ORDER = 100

/**
 * 界面贡献注册表：页面 + 侧边栏入口。
 * 插件激活期间贡献先暂存，激活成功后才 commit 落地；校验失败整体拒绝。
 */
export class SlotRegistry {
  private readonly pages = new Map<string, RegisteredPage>()
  private readonly sidebar: RegisteredSidebarEntry[] = []
  private readonly galleryViews = new Map<string, RegisteredGalleryView>()
  private readonly settingsSections = new Map<string, RegisteredSettingsSection>()
  private readonly mediaActions = new Map<string, RegisteredMediaAction>()
  private readonly pageWidgets = new Map<string, RegisteredPageWidget>()

  commit(
    plugin: PluginInfo,
    pages: PageContribution[],
    entries: SidebarEntryContribution[],
    views: GalleryViewContribution[] = [],
    settingsSections: SettingsSectionContribution[] = [],
    mediaActions: MediaActionContribution[] = [],
    widgets: PageWidgetContribution[] = []
  ): void {
    for (const page of pages) {
      if (!plugin.slots.includes('page')) {
        throw new Error(`插件 ${plugin.name} 未声明 page 插槽，不能注册页面`)
      }
      if (page.id.length === 0) throw new Error('页面 id 不能为空')
      if (isCoreSlotId(page.id) && plugin.kind !== 'core-ui') {
        throw new Error(`页面 id 前缀 "${CORE_SLOT_PREFIX}" 为内置 UI 插件保留: ${page.id}`)
      }
      if (this.pages.has(page.id)) throw new Error(`页面 id 冲突: ${page.id}`)
    }
    for (const entry of entries) {
      if (!plugin.slots.includes('sidebar.entry')) {
        throw new Error(`插件 ${plugin.name} 未声明 sidebar.entry 插槽，不能注册侧边栏入口`)
      }
      const known = (pageId: string): boolean =>
        this.pages.has(pageId) || pages.some((page) => page.id === pageId)
      if (isSidebarGroup(entry)) {
        if (entry.children.length === 0) {
          throw new Error(`侧边栏分组不能为空: ${entry.label}`)
        }
        for (const child of entry.children) {
          if (!known(child.pageId)) {
            throw new Error(`侧边栏入口引用了未注册页面: ${child.pageId}`)
          }
        }
      } else if (!known(entry.pageId)) {
        throw new Error(`侧边栏入口引用了未注册页面: ${entry.pageId}`)
      }
    }

    for (const view of views) {
      if (!plugin.slots.includes('gallery.view')) {
        throw new Error(`插件 ${plugin.name} 未声明 gallery.view 插槽，不能注册图库视图`)
      }
      if (view.id.length === 0) throw new Error('图库视图 id 不能为空')
      if (isCoreSlotId(view.id) && plugin.kind !== 'core-ui') {
        throw new Error(`图库视图 id 前缀 "${CORE_SLOT_PREFIX}" 为内置 UI 插件保留: ${view.id}`)
      }
      if (this.galleryViews.has(view.id)) throw new Error(`图库视图 id 冲突: ${view.id}`)
    }
    for (const section of settingsSections) {
      if (!plugin.slots.includes('settings.section')) {
        throw new Error(`插件 ${plugin.name} 未声明 settings.section 插槽，不能注册设置分区`)
      }
      if (!section.id) throw new Error('设置分区 id 不能为空')
      if (this.settingsSections.has(section.id)) throw new Error(`设置分区 id 冲突: ${section.id}`)
    }
    for (const action of mediaActions) {
      if (!plugin.slots.includes('media.actions')) {
        throw new Error(`插件 ${plugin.name} 未声明 media.actions 插槽，不能注册媒体动作`)
      }
      if (!action.id) throw new Error('媒体动作 id 不能为空')
      if (this.mediaActions.has(action.id)) throw new Error(`媒体动作 id 冲突: ${action.id}`)
    }
    for (const widget of widgets) {
      if (!plugin.slots.includes('page.widget')) {
        throw new Error(`插件 ${plugin.name} 未声明 page.widget 插槽，不能注册页面小组件`)
      }
      if (!widget.id) throw new Error('页面小组件 id 不能为空')
      if (isCoreSlotId(widget.id) && plugin.kind !== 'core-ui') {
        throw new Error(`页面小组件 id 前缀 "${CORE_SLOT_PREFIX}" 为内置 UI 插件保留: ${widget.id}`)
      }
      if (!widget.pageId) throw new Error('页面小组件必须指定 pageId')
      if (this.pageWidgets.has(widget.id)) {
        throw new Error(`页面小组件 id 冲突: ${widget.id}`)
      }
    }

    const menuBlocked = isMenuBlocked(plugin.name)
    for (const page of pages) {
      const registered: RegisteredPage = { ...page, plugin: plugin.name }
      if (menuBlocked) delete registered.menu
      this.pages.set(registered.id, registered)
    }
    if (!menuBlocked) {
      for (const entry of entries) {
        this.sidebar.push({ ...entry, plugin: plugin.name })
      }
    }
    for (const view of views) {
      this.galleryViews.set(view.id, { ...view, plugin: plugin.name })
    }
    for (const section of settingsSections) {
      // 过渡期宿主接管：丢弃自绘组件，只保留标题/描述元信息用于占位展示
      const registered: RegisteredSettingsSection = { ...section, plugin: plugin.name }
      delete registered.component
      this.settingsSections.set(section.id, registered)
    }
    for (const action of mediaActions) {
      this.mediaActions.set(action.id, { ...action, plugin: plugin.name })
    }
    for (const widget of widgets) {
      const registered: RegisteredPageWidget = { ...widget, plugin: plugin.name }
      if (registered.size !== 'full') delete registered.size
      this.pageWidgets.set(widget.id, registered)
    }
  }

  getPages(): RegisteredPage[] {
    return [...this.pages.values()]
  }

  getPage(id: string): RegisteredPage | undefined {
    return this.pages.get(id)
  }

  getSidebar(): RegisteredSidebarEntry[] {
    return [...this.sidebar].sort(
      (a, b) => (a.order ?? DEFAULT_ORDER) - (b.order ?? DEFAULT_ORDER)
    )
  }

  getGalleryViews(): RegisteredGalleryView[] {
    return [...this.galleryViews.values()].sort(
      (a, b) => (a.order ?? DEFAULT_ORDER) - (b.order ?? DEFAULT_ORDER)
    )
  }

  getSettingsSections(): RegisteredSettingsSection[] {
    return [...this.settingsSections.values()].sort(
      (a, b) => (a.order ?? DEFAULT_ORDER) - (b.order ?? DEFAULT_ORDER)
    )
  }

  getMediaActions(): RegisteredMediaAction[] {
    return [...this.mediaActions.values()].sort(
      (a, b) => (a.order ?? DEFAULT_ORDER) - (b.order ?? DEFAULT_ORDER)
    )
  }

  getPageWidgets(): RegisteredPageWidget[] {
    return [...this.pageWidgets.values()].sort(
      (a, b) => (a.order ?? DEFAULT_ORDER) - (b.order ?? DEFAULT_ORDER)
    )
  }
}
