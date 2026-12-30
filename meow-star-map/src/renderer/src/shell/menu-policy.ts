/** 左侧菜单黑名单：这些插件即使声明了 menu 或 sidebar.entry，也不进入侧边栏 */
export const BLOCKED_MENU_PLUGINS: ReadonlySet<string> = new Set([
  'meow.album-dedupe',
  'local.damiaocamera',
  'meow.editor',
  'local.c-drive-cleaner',
  'flashgaze'
])

export function isMenuBlocked(plugin: string): boolean {
  return BLOCKED_MENU_PLUGINS.has(plugin)
}
