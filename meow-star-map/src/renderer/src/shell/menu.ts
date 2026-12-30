import {
  isSidebarGroup,
  type MenuNode,
  type SidebarEntryContribution
} from '@shared/plugin-sdk'
import { isMenuBlocked } from './menu-policy'
import type { RegisteredPage, RegisteredSidebarEntry } from './slot-registry'

const DEFAULT_ORDER = 100

interface HostGroup {
  id: string
  label: string
  order: number
  icon?: string
}

/** 菜单骨架由宿主维护；插件只在页面 menu 元数据里声明挂载位置 */
const HOST_GROUPS: HostGroup[] = [
  { id: 'settings', label: '设置', order: 90, icon: 'settings' }
]

function byOrder(a: MenuNode, b: MenuNode): number {
  return a.order - b.order || a.label.localeCompare(b.label, 'zh-CN')
}

function leafNode(
  key: string,
  label: string,
  pageId: string,
  order: number | undefined,
  icon?: string,
  plugin?: string
): MenuNode {
  return {
    id: key,
    label,
    pageId,
    order: order ?? DEFAULT_ORDER,
    ...(icon ? { icon } : {}),
    ...(plugin ? { plugin } : {})
  }
}

function legacyNode(
  plugin: string,
  entry: SidebarEntryContribution,
  index: number,
  pageIds: ReadonlySet<string>
): MenuNode | null {
  if (isSidebarGroup(entry)) {
    const children = entry.children
      .filter((child) => !pageIds.has(child.pageId))
      .map((child) =>
        leafNode(
          `legacy:${plugin}:${entry.label}:${child.pageId}`,
          child.label,
          child.pageId,
          child.order,
          undefined,
          plugin
        )
      )
    if (children.length === 0) return null
    return {
      id: `legacy-group:${plugin}:${entry.label}:${index}`,
      label: entry.label,
      order: entry.order ?? DEFAULT_ORDER,
      ...(entry.label === '设置' ? { icon: 'settings' } : {}),
      children: children.sort(byOrder)
    }
  }
  if (pageIds.has(entry.pageId)) return null
  return leafNode(
    `legacy:${plugin}:${entry.pageId}`,
    entry.label,
    entry.pageId,
    entry.order,
    undefined,
    plugin
  )
}

/** 宿主菜单解析：页面 menu 元数据 + 宿主分组 + 旧 sidebar.entry 兼容合并 */
export function buildMenu(
  pages: RegisteredPage[],
  legacy: RegisteredSidebarEntry[]
): MenuNode[] {
  const top: MenuNode[] = []
  const groups = new Map<string, MenuNode>()
  for (const group of HOST_GROUPS) {
    const node: MenuNode = {
      id: `group:${group.id}`,
      label: group.label,
      order: group.order,
      ...(group.icon ? { icon: group.icon } : {}),
      children: []
    }
    groups.set(group.id, node)
    top.push(node)
  }

  const pageIds = new Set<string>()
  for (const page of pages) {
    if (isMenuBlocked(page.plugin)) continue
    const meta = page.menu
    if (meta) pageIds.add(page.id)
    if (!meta || meta.hidden) continue
    const node = leafNode(
      `page:${page.id}`,
      meta.label ?? page.title,
      page.id,
      meta.order,
      meta.icon,
      page.plugin
    )
    const group = meta.parent ? groups.get(meta.parent) : undefined
    if (group) group.children?.push(node)
    else top.push(node)
  }

  legacy.forEach((entry, index) => {
    if (isMenuBlocked(entry.plugin)) return
    const node = legacyNode(entry.plugin, entry, index, pageIds)
    if (!node) return
    if (node.label === '设置' && node.children) {
      const settings = groups.get('settings')
      if (settings) {
        settings.children?.push(...node.children)
        return
      }
    }
    top.push(node)
  })

  for (const node of top) {
    if (node.children) node.children.sort(byOrder)
  }
  return top
    .filter((node) => !node.children || node.children.length > 0)
    .sort(byOrder)
}

/** 默认打开第一个可导航叶子 */
export function firstPageId(menu: MenuNode[]): string | null {
  for (const node of menu) {
    if (node.pageId) return node.pageId
    const child = node.children?.find((item) => item.pageId)
    if (child?.pageId) return child.pageId
  }
  return null
}
