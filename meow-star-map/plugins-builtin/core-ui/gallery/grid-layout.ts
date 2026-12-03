export interface GridLayout {
  columns: number
  /** 卡片边长（正方形） */
  cardWidth: number
  /** 单行占高 = 卡片边长 + 行间距 */
  rowHeight: number
}

export const DEFAULT_MIN_CARD_WIDTH = 168
export const DEFAULT_GRID_GAP = 12

/** 按容器宽度计算等宽正方形网格列数；宽度不足时至少 1 列 */
export function computeGridLayout(
  containerWidth: number,
  minCardWidth = DEFAULT_MIN_CARD_WIDTH,
  gap = DEFAULT_GRID_GAP
): GridLayout {
  const width = Math.max(0, Math.floor(containerWidth))
  const columns = Math.max(1, Math.floor((width + gap) / (minCardWidth + gap)))
  const cardWidth = Math.max(
    minCardWidth,
    Math.floor((width - gap * (columns - 1)) / columns)
  )
  return { columns, cardWidth, rowHeight: cardWidth + gap }
}
