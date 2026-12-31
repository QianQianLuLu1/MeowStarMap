// @core-change: 工作台快捷入口候选项，供设置页配置与工作台首页渲染共用。
import type { WorkspaceShortcutId } from '@shared/contracts/domains/settings'
import type { MenuNode } from '@shared/plugin-sdk'
import type { ShellPageEntry } from '@shared/plugin-ui/contexts'
import {
  IconCamera,
  IconChart,
  IconFolder,
  IconGallery,
  IconMapPin,
  IconPulse,
  IconRefresh,
  IconSettings,
  IconShield,
  IconSparkles,
  IconStore,
  IconTag,
  IconTask,
  IconTrash,
  IconUndo
} from '@shared/plugin-ui/icons'

export interface WorkspaceShortcutOption {
  id: WorkspaceShortcutId
  label: string
  Icon: typeof IconGallery
}

const CORE_UI_PLUGIN = 'meow-star-map.core-ui'

const MENU_ICON_BY_NAME: Record<string, typeof IconGallery> = {
  chart: IconChart,
  map: IconMapPin,
  store: IconStore,
  shield: IconShield,
  settings: IconSettings,
  camera: IconCamera,
  gallery: IconGallery,
  folder: IconFolder,
  tag: IconTag,
  task: IconTask,
  pulse: IconPulse,
  sparkles: IconSparkles
}

export const WORKSPACE_SHORTCUT_OPTIONS: WorkspaceShortcutOption[] = [
  { id: 'core:gallery', label: '图库', Icon: IconGallery },
  { id: 'core:categories', label: '分类', Icon: IconTag },
  { id: 'core:settings.profiles', label: '游戏档案', Icon: IconFolder },
  { id: 'core:tasks', label: '任务', Icon: IconTask },
  { id: 'core:sync', label: '同步', Icon: IconRefresh },
  { id: 'core:trash', label: '回收站', Icon: IconTrash },
  { id: 'core:settings.history', label: '操作历史', Icon: IconUndo },
  { id: 'core:settings.diagnostics', label: '诊断', Icon: IconPulse },
  { id: 'core:settings.ai', label: 'AI 模型', Icon: IconSparkles }
]

const CORE_SHORTCUT_IDS = new Set(WORKSPACE_SHORTCUT_OPTIONS.map((option) => option.id))

function iconForName(name: string | undefined): typeof IconGallery {
  return (name && MENU_ICON_BY_NAME[name]) || IconSparkles
}

function collectMenuLabels(menu: MenuNode[]): Map<string, { label: string; icon?: string }> {
  const labels = new Map<string, { label: string; icon?: string }>()
  const walk = (nodes: MenuNode[]): void => {
    for (const node of nodes) {
      if (node.pageId) labels.set(node.pageId, { label: node.label, ...(node.icon ? { icon: node.icon } : {}) })
      if (node.children) walk(node.children)
    }
  }
  walk(menu)
  return labels
}

/** 已注册的插件页面（含侧栏黑名单/隐藏页面），按注册顺序返回可配置项 */
export function getPluginWorkspaceShortcutOptions(
  pages: ShellPageEntry[],
  menu: MenuNode[]
): WorkspaceShortcutOption[] {
  const labels = collectMenuLabels(menu)
  const seen = new Set<string>()
  const options: WorkspaceShortcutOption[] = []
  for (const page of pages) {
    if (page.plugin === CORE_UI_PLUGIN || CORE_SHORTCUT_IDS.has(page.id) || seen.has(page.id)) continue
    seen.add(page.id)
    const menuEntry = labels.get(page.id)
    options.push({
      id: page.id,
      label: menuEntry?.label ?? page.title,
      Icon: iconForName(menuEntry?.icon ?? page.icon)
    })
  }
  return options
}

export function getAllWorkspaceShortcutOptions(
  pages: ShellPageEntry[],
  menu: MenuNode[]
): WorkspaceShortcutOption[] {
  return [...WORKSPACE_SHORTCUT_OPTIONS, ...getPluginWorkspaceShortcutOptions(pages, menu)]
}

export function getWorkspaceShortcutOption(id: WorkspaceShortcutId): WorkspaceShortcutOption | undefined {
  return WORKSPACE_SHORTCUT_OPTIONS.find((option) => option.id === id)
}
