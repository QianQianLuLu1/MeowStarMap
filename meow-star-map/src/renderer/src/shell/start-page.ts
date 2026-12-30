import type { MenuNode, PageMenuMeta } from '@shared/plugin-sdk'
import { firstPageId } from './menu'

interface StartupPage {
  id: string
  menu?: PageMenuMeta
}

/** 启动默认落在画廊；画廊被隐藏或不存在时回落菜单第一个可导航页 */
export function resolveStartupPageId(
  pages: ReadonlyArray<StartupPage>,
  menu: MenuNode[]
): string | null {
  const gallery = pages.find((page) => page.id === 'core:gallery')
  if (gallery && !gallery.menu?.hidden) return 'core:gallery'
  return firstPageId(menu) ?? pages[0]?.id ?? null
}

/** 壳层可见性由当前页决定：画廊等页面展开，大屏首页恢复沉浸隐藏，下滑后再由滚动展开 */
export function shouldRevealChrome(
  pageId: string | null,
  homeMode: 'bigscreen' | 'workspace' = 'bigscreen'
): boolean {
  if (pageId === null) return false
  if (pageId === 'core:home') return homeMode === 'workspace'
  return true
}
