// Adapted from MeowStarMap nikki-photostudio-plugin, a1c5a90b (MIT).
// Copyright (c) 2026 QianLu. See licenses/MeowStarMap.txt.
export type LayoutId =
  | 'single'
  | 'grid3'
  | 'grid2'
  | 'grid6'
  | 'strip'
  | 'stack2'
  | 'cols2'
  | 'rows3'
  | 'cols3'
  | 'oneTwo'
  | 'oneTwoReverse'

export const LAYOUTS: Array<{ id: LayoutId; label: string; cols: number; rows: number | null; max: number }> = [
  { id: 'single', label: '单图', cols: 1, rows: 1, max: 1 },
  { id: 'grid2', label: '四宫格', cols: 2, rows: null, max: 4 },
  { id: 'grid6', label: '六宫格', cols: 2, rows: 3, max: 6 },
  { id: 'grid3', label: '九宫格', cols: 3, rows: null, max: 9 },
  { id: 'strip', label: '长图', cols: 1, rows: null, max: 9 },
  { id: 'stack2', label: '上下两格', cols: 1, rows: 2, max: 2 },
  { id: 'cols2', label: '左右两格', cols: 2, rows: 1, max: 2 },
  { id: 'rows3', label: '三行', cols: 1, rows: 3, max: 3 },
  { id: 'cols3', label: '三列', cols: 3, rows: 1, max: 3 },
  { id: 'oneTwo', label: '上一下二', cols: 2, rows: null, max: 3 },
  { id: 'oneTwoReverse', label: '上二下一', cols: 2, rows: null, max: 3 }
]

/** 同一张数下可选的版式；只有一项时界面不显示版式选择 */
const LAYOUT_OPTIONS: Record<number, LayoutId[]> = {
  2: ['cols2', 'stack2', 'strip'],
  3: ['oneTwo', 'oneTwoReverse', 'rows3', 'cols3', 'strip'],
  4: ['grid2', 'strip'],
  5: ['grid3', 'strip'],
  6: ['grid6', 'grid3', 'strip'],
  7: ['grid3', 'strip'],
  8: ['grid3', 'strip'],
  9: ['grid3', 'strip']
}

export function layoutOptionsFor(count: number): LayoutId[] {
  return LAYOUT_OPTIONS[count] ?? ['single']
}

export function autoLayoutFor(count: number): LayoutId {
  if (count <= 1) return 'single'
  if (count === 2) return 'cols2'
  if (count === 3) return 'oneTwo'
  if (count === 4) return 'grid2'
  if (count === 6) return 'grid6'
  return 'grid3'
}
