/** 首页与画廊共用滚动面的判定：滚过该像素即视为离开首屏顶端（展开壳层、隐藏下滑提示） */
export const HOME_SCROLL_THRESHOLD = 8

export function isHeroAtTop(scrollTop: number): boolean {
  return scrollTop < HOME_SCROLL_THRESHOLD
}

/** 跨过首屏边界进入画廊；从画廊回首页只留 1px 回差，从首页进画廊留 5px 防止抖动 */
export function resolveScrollPage(
  scrollTop: number,
  viewportHeight: number,
  current: 'core:home' | 'core:gallery'
): 'core:home' | 'core:gallery' {
  const slack = current === 'core:gallery' ? 5 : 1
  return scrollTop >= viewportHeight - slack ? 'core:gallery' : 'core:home'
}

/** 窗口高度变化时，画廊段按距段首的偏移重新锚定，避免停在段首时被误判回首页 */
export function reanchorGalleryScroll(
  scrollTop: number,
  previousHeight: number,
  nextHeight: number,
  page: 'core:home' | 'core:gallery'
): number {
  if (page !== 'core:gallery' || previousHeight === nextHeight) return scrollTop
  // 只有处于画廊段（含段首回差）才跟着段首移动；停留在首屏内的滚动位置保持原样
  if (scrollTop < previousHeight - 5) return scrollTop
  return Math.max(0, scrollTop + (nextHeight - previousHeight))
}
