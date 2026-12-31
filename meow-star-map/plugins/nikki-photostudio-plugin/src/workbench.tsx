import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react'
import {
  EXPORT_EXT,
  EXPORT_MIME,
  clamp,
  coverOffsetLimit,
  drawCover,
  ensureStyle,
  exportPng,
  formatClock,
  formatDate,
  loadImage,
  loadVideoFrame,
  sourceHeight,
  sourceWidth,
  type DecodedPhoto,
  type ExportFormat,
  type ImageAdjustment,
  type MediaFile,
  type PhotoExif,
  type PhotoMeta,
  type PhotoSource,
  type PluginContext
} from './shared'
import {
  DEFAULT_EDIT,
  EditCache,
  editFor,
  editedDimensions,
  hasImageEdit,
  patchEdit,
  renderEdited,
  renderEditedCached,
  type EditCrop,
  type PhotoEdit
} from './photo-edit'
import {
  EditPanel,
  ExportDialog,
  type EditTab,
  type MaskBrush,
  type MaskTool,
  type RegionUi
} from './edit-panel'
import {
  blurMask,
  outputToSource,
  rasterBrushMask,
  rasterLocalMask,
  rasterMatteMatte,
  rasterPolygonMask,
  referenceSize,
  sourceToOutput,
  type HealPatch,
  type MaskStroke
} from './mask'
import { encodeBase64, inpaintRegion, segmentSubject } from './photo-ai'
import { BLENDS, DECORATIONS, decorationCanvas, decorationById } from './decorations'
import type { CaptionField } from './photo-edit'
import { detectFaces, newPortrait, clampBox, type FaceBox, type PortraitLayer, type PortraitPart } from './portrait'
import { fitCanvas, type ShareOutput } from './share'
import {
  createTemplate,
  loadFavoriteFilters,
  loadTemplates,
  parseTemplateText,
  portableTemplate,
  saveFavoriteFilters,
  saveTemplates,
  type LibraryTemplate,
  type WorkbenchTemplateParams
} from './library'
import { buildCardData, cameraPartItems, renderCard, type CameraPart } from './infocard'
import {
  matchTemplates,
  renderTemplateCard,
  templateById,
  type MediaLike,
  type TemplateMatch
} from './templates'
import {
  VIDEO_TEMPLATES,
  videoAssetsReady,
  videoTemplateById
} from './video-templates'
import { gameCaptionDefaults, type GameCaption } from './game-templates'
import { VIDEO_STYLES, renderVideoStyle } from './video-styles'
import { AnimationStudio } from './animation-studio'
import { TimelineStudio } from './timeline-studio'

declare const MSM_HOST: {
  sdk: {
    photoUrl(filePath: string): string
    thumbnailUrl(filePath: string, quality?: 'low' | 'standard' | 'high'): string
  }
}

type StepId = 'edit' | 'collage' | 'watermark' | 'template' | 'animation' | 'video' | 'timeline'

/** 编辑步骤预览最长边：兼顾流畅度与观察细节；拖动时先用低分辨率快速预览，停手后再补全 */
const EDIT_PREVIEW_EDGE = 1280
const EDIT_FAST_EDGE = 720
const EDIT_COMPOSE_EDGE = 2400
const MASK_ACCENT = '#ff3862'
const PROTECT_ACCENT = '#74f2ce'
const round4 = (value: number): number => Math.round(value * 10000) / 10000
const clamp01 = (value: number): number => clamp(value, 0, 1)

type LayoutId =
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
  | 'justified'
  | 'contact'
  | 'compare'
  | 'compareY'

const LAYOUTS: Array<{ id: LayoutId; label: string; cols: number; rows: number | null; max: number }> = [
  { id: 'single', label: '单图', cols: 1, rows: 1, max: 1 },
  { id: 'grid2', label: '四宫格', cols: 2, rows: null, max: 4 },
  { id: 'grid6', label: '六宫格', cols: 2, rows: 3, max: 6 },
  { id: 'grid3', label: '九宫格', cols: 3, rows: null, max: 9 },
  { id: 'strip', label: '长图', cols: 1, rows: null, max: 36 },
  { id: 'stack2', label: '上下两格', cols: 1, rows: 2, max: 2 },
  { id: 'cols2', label: '左右两格', cols: 2, rows: 1, max: 2 },
  { id: 'rows3', label: '三行', cols: 1, rows: 3, max: 3 },
  { id: 'cols3', label: '三列', cols: 3, rows: 1, max: 3 },
  { id: 'oneTwo', label: '上一下二', cols: 2, rows: null, max: 3 },
  { id: 'oneTwoReverse', label: '上二下一', cols: 2, rows: null, max: 3 },
  { id: 'justified', label: '自适应排版', cols: 0, rows: null, max: 36 },
  { id: 'contact', label: '接触印样', cols: 0, rows: null, max: 36 },
  { id: 'compare', label: '左右对照', cols: 2, rows: 1, max: 2 },
  { id: 'compareY', label: '上下对照', cols: 1, rows: 2, max: 2 }
]

const MAX_IMAGES = 36

/** 同一张数下可选的版式；只有一项时界面不显示版式选择 */
const LAYOUT_OPTIONS: Record<number, LayoutId[]> = {
  2: ['cols2', 'stack2', 'strip', 'compare', 'compareY'],
  3: ['oneTwo', 'oneTwoReverse', 'rows3', 'cols3', 'strip'],
  4: ['grid2', 'strip'],
  5: ['grid3', 'strip'],
  6: ['grid6', 'grid3', 'strip'],
  7: ['grid3', 'strip'],
  8: ['grid3', 'strip'],
  9: ['grid3', 'strip']
}

function layoutOptionsFor(count: number): LayoutId[] {
  if (count <= 1) return ['single']
  if (count > 9) return ['justified', 'contact', 'strip']
  return [...(LAYOUT_OPTIONS[count] ?? []), 'justified', 'contact']
}

const BACKGROUNDS = ['#ffffff', '#0f0f12', '#f5efe6', 'transparent']
const WATERMARK_COLORS = ['#ffffff', '#111111', '#f3d19c', '#8fd0ff', '#ff9ec4', '#b6f2c8']
const WATERMARK_MAX = 12
/** 开启水印时默认添加的喵星图文字水印 */
const BRAND_WATERMARK_TEXT = 'INFINITY NIKKI · 喵星图'
const DEFAULT_FONT_STACK = '"HarmonyOS Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif'

interface WatermarkItem {
  id: number
  /** image 为图库图片水印，text 为文字水印，sticker/light 为装饰素材 */
  kind: 'text' | 'image' | 'sticker' | 'light'
  text: string
  src?: string
  label?: string
  /** 归一化位置：文字/图片水印 x 为右边缘、y 为中线；装饰素材为图层中心 */
  x: number
  y: number
  rotation: number
  scale: number
  color: string
  fontFamily: string
  opacity?: number
  blend?: GlobalCompositeOperation
  shadow?: boolean
  locked?: boolean
  hidden?: boolean
  asset?: string
}

interface CellRect {
  x: number
  y: number
  w: number
  h: number
  id: number
}

interface WatermarkRect {
  id: number
  x: number
  y: number
  w: number
  h: number
}

interface CollageSettings {
  layoutId: LayoutId
  gap: number
  padding: number
  radius: number
  background: string
  adjustments: Record<number, ImageAdjustment>
}

interface FfmpegStatus {
  state: 'missing' | 'downloading' | 'ready' | 'error'
  path: string | null
  progress: number
  message: string | null
}

function autoLayoutFor(count: number): LayoutId {
  if (count <= 1) return 'single'
  if (count === 2) return 'cols2'
  if (count === 3) return 'oneTwo'
  if (count === 4) return 'grid2'
  if (count === 6) return 'grid6'
  if (count > 9) return 'justified'
  return 'grid3'
}

/** 与 renderCollage 相同的几何推算合成画布尺寸，供模板推荐判断画幅 */
function collageCanvasSize(
  layout: { id: LayoutId; cols: number; rows: number | null },
  count: number,
  gap: number,
  padding: number
): { width: number; height: number } {
  const cell = 1080
  if (layout.id === 'oneTwo' || layout.id === 'oneTwoReverse') {
    const width = cell * 2 + gap + padding * 2
    const short = Math.round(cell * 0.85)
    const height = padding * 2 + cell + gap + short
    return { width, height }
  }
  if (layout.id === 'compare') {
    return { width: cell * 2 + gap + padding * 2, height: cell + padding * 2 }
  }
  if (layout.id === 'compareY') {
    return { width: cell + padding * 2, height: cell * 2 + gap + padding * 2 }
  }
  if (layout.id === 'justified' || layout.id === 'contact') {
    const cols = Math.max(1, Math.ceil(Math.sqrt(count)))
    const rows = Math.max(1, Math.ceil(count / cols))
    const cellSize = layout.id === 'contact' ? Math.round(cell * 0.62) : cell
    return {
      width: cols * cellSize + gap * (cols - 1) + padding * 2,
      height: rows * cellSize + gap * (rows - 1) + padding * 2
    }
  }
  const cellH = layout.id === 'rows3' ? Math.round((cell * 9) / 16) : cell
  const cols = Math.max(1, layout.cols)
  const rows = layout.rows ?? Math.max(1, Math.ceil(count / cols))
  return {
    width: cols * cell + gap * (cols - 1) + padding * 2,
    height: rows * cellH + gap * (rows - 1) + padding * 2
  }
}

function watermarkFont(family: string): string {
  return family ? `"${family}", ${DEFAULT_FONT_STACK}` : DEFAULT_FONT_STACK
}

function rotatedBounds(
  cx: number,
  cy: number,
  left: number,
  right: number,
  top: number,
  bottom: number,
  rotation: number
): { x: number; y: number; w: number; h: number } {
  const rad = (rotation * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  const corners = [
    [left, top],
    [right, top],
    [left, bottom],
    [right, bottom]
  ] as const
  for (const [px, py] of corners) {
    const x = cx + px * cos - py * sin
    const y = cy + px * sin + py * cos
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

function adjustFor(settings: CollageSettings, id: number): ImageAdjustment {
  return settings.adjustments[id] ?? { zoom: 1, dx: 0, dy: 0 }
}

function normalizeAngle(value: number): number {
  return ((((value + 180) % 360) + 360) % 360) - 180
}

/** 数值输入：输入过程中保留 "-" 等中间态，失焦后回显实际值 */
function NumberInput({
  value,
  min = -180,
  max = 180,
  suffix,
  disabled = false,
  onChange
}: {
  value: number
  min?: number
  max?: number
  suffix?: string
  disabled?: boolean
  onChange(value: number): void
}) {
  const [text, setText] = useState(() => String(value))
  const editing = useRef(false)
  useEffect(() => {
    if (!editing.current) setText(String(value))
  }, [value])
  return (
    <span className="psc-num-wrap">
      <input
        type="number"
        className="psc-input psc-degree"
        min={min}
        max={max}
        disabled={disabled}
        value={text}
        onFocus={() => {
          editing.current = true
        }}
        onBlur={() => {
          editing.current = false
          setText(String(value))
        }}
        onChange={(event) => {
          setText(event.target.value)
          const parsed = Number(event.target.value)
          if (event.target.value.trim() !== '' && !Number.isNaN(parsed)) {
            onChange(clamp(Math.round(parsed), min, max))
          }
        }}
      />
      {suffix && <span className="psc-num-unit">{suffix}</span>}
    </span>
  )
}

/** 鸿蒙风格下拉：胶囊触发器 + 圆角浮层菜单，避免系统原生下拉外观 */
function FontSelect({
  value,
  fonts,
  onChange
}: {
  value: string
  fonts: string[]
  onChange(family: string): void
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="psc-menu-wrap">
      <button
        type="button"
        className="psc-input psc-select"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {value || '默认字体'}
      </button>
      {open && (
        <>
          <div className="psc-menu-mask" onClick={() => setOpen(false)} />
          <div className="psc-menu" role="listbox">
            {['', ...fonts].map((family) => (
              <button
                key={family || '__default__'}
                type="button"
                role="option"
                aria-selected={family === value}
                className={family === value ? 'on' : ''}
                onClick={() => {
                  onChange(family)
                  setOpen(false)
                }}
              >
                {family || '默认字体'}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/** 第 1 步：把照片排成拼图底图（关闭拼图时直接用原图） */
function renderCollage(
  images: PhotoSource[],
  files: MediaFile[],
  settings: CollageSettings
): { canvas: HTMLCanvasElement; cells: CellRect[] } {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  const layout = LAYOUTS.find((item) => item.id === settings.layoutId) ?? LAYOUTS[0]
  const used = files.slice(0, layout.max)
  const cells: CellRect[] = []
  const { gap, padding, radius, background } = settings

  if (layout.id === 'strip') {
    const baseWidth = 1440
    const innerWidth = baseWidth - padding * 2
    const heights = images.map((image) => Math.round((innerWidth * sourceHeight(image)) / sourceWidth(image)))
    const total = padding * 2 + heights.reduce((sum, value) => sum + value, 0) + gap * (images.length - 1)
    const scale = total > 20000 ? 20000 / total : 1
    const width = Math.round(baseWidth * scale)
    const height = Math.round(total * scale)
    const p = Math.round(padding * scale)
    const g = Math.round(gap * scale)
    canvas.width = width
    canvas.height = height
    if (background !== 'transparent') {
      ctx.fillStyle = background
      ctx.fillRect(0, 0, width, height)
    }
    let y = p
    images.forEach((image, index) => {
      const h = Math.round(heights[index] * scale)
      const cellWidth = width - p * 2
      drawCover(ctx, image, p, y, cellWidth, h, radius, adjustFor(settings, used[index].id))
      cells.push({ x: p, y, w: cellWidth, h, id: used[index].id })
      y += h + g
    })
    return { canvas, cells }
  }

  if (layout.id === 'single') {
    const image = images[0]
    const file = used[0]
    if (image && file) {
      const width = Math.min(2400, sourceWidth(image))
      const height = Math.max(1, Math.round((width * sourceHeight(image)) / sourceWidth(image)))
      canvas.width = width
      canvas.height = height
      drawCover(ctx, image, 0, 0, width, height, 0, adjustFor(settings, file.id))
      cells.push({ x: 0, y: 0, w: width, h: height, id: file.id })
      return { canvas, cells }
    }
  }

  if (layout.id === 'compare' || layout.id === 'compareY') {
    const baseWidth = 1440
    const inner = baseWidth - padding * 2
    const firstImage = images[0]
    const ratio = firstImage ? sourceWidth(firstImage) / sourceHeight(firstImage) : 1
    let width: number
    let height: number
    let rects: Array<{ x: number; y: number; w: number; h: number }>
    if (layout.id === 'compare') {
      const cellW = Math.floor((inner - gap) / 2)
      const cellH = Math.max(1, Math.round(cellW / ratio))
      width = padding * 2 + cellW * 2 + gap
      height = padding * 2 + cellH
      rects = [
        { x: padding, y: padding, w: cellW, h: cellH },
        { x: padding + cellW + gap, y: padding, w: cellW, h: cellH }
      ]
    } else {
      const cellW = inner
      const cellH = Math.max(1, Math.round(inner / ratio))
      width = baseWidth
      height = padding * 2 + cellH * 2 + gap
      rects = [
        { x: padding, y: padding, w: cellW, h: cellH },
        { x: padding, y: padding + cellH + gap, w: cellW, h: cellH }
      ]
    }
    canvas.width = width
    canvas.height = height
    if (background !== 'transparent') {
      ctx.fillStyle = background
      ctx.fillRect(0, 0, width, height)
    }
    images.forEach((image, index) => {
      const rect = rects[index]
      if (!rect) return
      drawCover(ctx, image, rect.x, rect.y, rect.w, rect.h, radius, adjustFor(settings, used[index].id))
      cells.push({ ...rect, id: used[index].id })
    })
    return { canvas, cells }
  }

  if (layout.id === 'justified') {
    const baseWidth = 1440
    const inner = baseWidth - padding * 2
    const ratios = images.map((image, index) => {
      const rotation = Math.abs(normalizeAngle(adjustFor(settings, used[index].id).rotation ?? 0))
      const raw = sourceWidth(image) / sourceHeight(image)
      return clamp(rotation % 180 === 90 ? 1 / raw : raw, 0.04, 25)
    })
    const targetCols = Math.max(1, Math.ceil(Math.sqrt(images.length)))
    const targetH = inner / targetCols
    const rows: number[][] = []
    let current: number[] = []
    let sum = 0
    ratios.forEach((ratio, index) => {
      current.push(index)
      sum += ratio
      if (sum * targetH >= inner) {
        rows.push(current)
        current = []
        sum = 0
      }
    })
    if (current.length > 0) rows.push(current)
    const heightEstimate = rows.reduce((total, row) => {
      const gaps = gap * (row.length - 1)
      const ratioSum = row.reduce((acc, index) => acc + ratios[index], 0)
      let rowHeight = (inner - gaps) / ratioSum
      if (row === rows[rows.length - 1] && row.length < targetCols) {
        rowHeight = Math.min(rowHeight, targetH * 1.6)
      }
      return total + rowHeight + gap
    }, padding)
    canvas.width = baseWidth
    canvas.height = Math.max(1, Math.round(heightEstimate - gap + padding))
    if (background !== 'transparent') {
      ctx.fillStyle = background
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    let y = padding
    rows.forEach((row, rowIndex) => {
      const gaps = gap * (row.length - 1)
      const ratioSum = row.reduce((acc, index) => acc + ratios[index], 0)
      let rowHeight = (inner - gaps) / ratioSum
      let rowWidth = inner
      if (rowIndex === rows.length - 1 && row.length < targetCols) {
        rowHeight = Math.min(rowHeight, targetH * 1.6)
        rowWidth = ratioSum * rowHeight + gaps
      }
      let x = padding + Math.max(0, (inner - rowWidth) / 2)
      for (const index of row) {
        const w = ratios[index] * rowHeight
        const image = images[index]
        const file = used[index]
        if (image && file) {
          drawCover(ctx, image, x, y, w, rowHeight, radius, adjustFor(settings, file.id))
          cells.push({ x, y, w, h: rowHeight, id: file.id })
        }
        x += w + gap
      }
      y += rowHeight + gap
    })
    return { canvas, cells }
  }

  if (layout.id === 'contact') {
    const cols = Math.max(1, Math.ceil(Math.sqrt(images.length)))
    const rows = Math.max(1, Math.ceil(images.length / cols))
    const baseWidth = 1440
    const inner = baseWidth - padding * 2
    const cellSize = Math.max(1, Math.floor((inner - gap * (cols - 1)) / cols))
    canvas.width = Math.max(1, padding * 2 + cols * cellSize + gap * (cols - 1))
    canvas.height = Math.max(1, padding * 2 + rows * cellSize + gap * (rows - 1))
    if (background !== 'transparent') {
      ctx.fillStyle = background
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    images.forEach((image, index) => {
      const col = index % cols
      const row = Math.floor(index / cols)
      const x = padding + col * (cellSize + gap)
      const y = padding + row * (cellSize + gap)
      drawCover(ctx, image, x, y, cellSize, cellSize, radius, adjustFor(settings, used[index].id))
      cells.push({ x, y, w: cellSize, h: cellSize, id: used[index].id })
    })
    return { canvas, cells }
  }

  if (layout.id === 'oneTwoReverse') {
    const cell = 1080
    const width = cell * 2 + gap + padding * 2
    const bottomH = Math.round(cell * 0.85)
    const height = padding * 2 + cell + gap + bottomH
    canvas.width = width
    canvas.height = height
    if (background !== 'transparent') {
      ctx.fillStyle = background
      ctx.fillRect(0, 0, width, height)
    }
    const rects = [
      { x: padding, y: padding, w: cell, h: cell },
      { x: padding + cell + gap, y: padding, w: cell, h: cell },
      { x: padding, y: padding + cell + gap, w: cell * 2 + gap, h: bottomH }
    ]
    images.forEach((image, index) => {
      const rect = rects[index]
      if (!rect) return
      drawCover(ctx, image, rect.x, rect.y, rect.w, rect.h, radius, adjustFor(settings, used[index].id))
      cells.push({ ...rect, id: used[index].id })
    })
    return { canvas, cells }
  }

  if (layout.id === 'oneTwo') {
    const cell = 1080
    const width = cell * 2 + gap + padding * 2
    const topH = Math.round(cell * 0.85)
    const height = padding * 2 + topH + gap + cell
    canvas.width = width
    canvas.height = height
    if (background !== 'transparent') {
      ctx.fillStyle = background
      ctx.fillRect(0, 0, width, height)
    }
    const rects = [
      { x: padding, y: padding, w: cell * 2 + gap, h: topH },
      { x: padding, y: padding + topH + gap, w: cell, h: cell },
      { x: padding + cell + gap, y: padding + topH + gap, w: cell, h: cell }
    ]
    images.forEach((image, index) => {
      const rect = rects[index]
      if (!rect) return
      drawCover(ctx, image, rect.x, rect.y, rect.w, rect.h, radius, adjustFor(settings, used[index].id))
      cells.push({ ...rect, id: used[index].id })
    })
    return { canvas, cells }
  }

  const cellW = 1080
  // 三行做成 16:9，避免三张竖图叠起来过高
  const cellH = layout.id === 'rows3' ? Math.round((cellW * 9) / 16) : cellW
  const cols = layout.cols
  const rows = layout.rows ?? Math.ceil(images.length / cols)
  const width = cols * cellW + gap * (cols - 1) + padding * 2
  const height = rows * cellH + gap * (rows - 1) + padding * 2
  canvas.width = width
  canvas.height = height
  if (background !== 'transparent') {
    ctx.fillStyle = background
    ctx.fillRect(0, 0, width, height)
  }
  images.forEach((image, index) => {
    const col = index % cols
    const row = Math.floor(index / cols)
    const x = padding + col * (cellW + gap)
    const y = padding + row * (cellH + gap)
    drawCover(ctx, image, x, y, cellW, cellH, radius, adjustFor(settings, used[index].id))
    cells.push({ x, y, w: cellW, h: cellH, id: used[index].id })
  })
  return { canvas, cells }
}

/** 第 2 步：在底图上绘制水印/装饰图层（预览时描出当前选中项） */
function drawWatermarks(
  canvas: HTMLCanvasElement,
  watermarks: WatermarkItem[],
  activeId: number | null,
  images: Map<number, HTMLImageElement>,
  decorCache: Map<string, HTMLCanvasElement>
): WatermarkRect[] {
  const ctx = canvas.getContext('2d')
  if (!ctx) return []
  const rects: WatermarkRect[] = []
  const active = watermarks.filter(
    (item) => !item.hidden && (item.kind !== 'text' || item.text.trim())
  )
  if (active.length === 0) return rects
  const baseFontSize = Math.max(18, Math.round(Math.min(canvas.width, canvas.height) / 28))
  const line = Math.max(2, canvas.width / 500)
  for (const item of active) {
    const x = clamp(item.x, 0, 1) * canvas.width
    const y = clamp(item.y, 0, 1) * canvas.height
    let left = 0
    let right = 0
    let top = 0
    let bottom = 0
    let drawn = true
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate((item.rotation * Math.PI) / 180)
    const opacity = clamp((item.opacity ?? 100) / 100, 0, 1)
    ctx.globalAlpha = opacity
    ctx.globalCompositeOperation = item.blend || 'source-over'
    if (item.kind === 'text') {
      ctx.save()
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      const text = item.text.trim()
      const setFont = (size: number): number => {
        ctx.font = `700 ${size}px ${watermarkFont(item.fontFamily)}`
        if ('letterSpacing' in ctx) {
          ;(ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${Math.round(
            size * 0.08
          )}px`
        }
        return ctx.measureText(text).width
      }
      const maxWidth = canvas.width * 0.86
      let fontSize = Math.max(10, Math.round(baseFontSize * item.scale))
      let width = setFont(fontSize)
      if (width > maxWidth) {
        fontSize = Math.max(8, Math.floor((fontSize * maxWidth) / width))
        width = setFont(fontSize)
      }
      if (item.shadow !== false) {
        ctx.shadowColor = 'rgba(0,0,0,.45)'
        ctx.shadowBlur = fontSize * 0.6
      }
      ctx.fillStyle = item.color
      ctx.fillText(text, 0, 0)
      const half = fontSize * 0.7
      left = -width
      right = 0
      top = -half
      bottom = half
      ctx.restore()
    } else if (item.kind === 'sticker' || item.kind === 'light') {
      const def = decorationById(item.asset)
      if (!def) {
        drawn = false
      } else {
        const edge = Math.max(24, Math.min(2048, Math.round(Math.min(canvas.width, canvas.height) * 0.26 * item.scale)))
        const color = /^#[0-9a-f]{6}$/i.test(item.color || '') ? item.color : def.color
        const key = `${def.id}|${color}|${edge}`
        let image = decorCache.get(key)
        if (!image) {
          image = decorationCanvas(def.id, color, edge)
          if (decorCache.size > 160) decorCache.clear()
          decorCache.set(key, image)
        }
        if (item.shadow) {
          ctx.shadowColor = 'rgba(0,0,0,.45)'
          ctx.shadowBlur = edge * 0.06
        }
        if (item.blend === undefined && item.kind === 'light') ctx.globalCompositeOperation = 'screen'
        ctx.drawImage(image, -edge / 2, -edge / 2, edge, edge)
        left = -edge / 2
        right = edge / 2
        top = -edge / 2
        bottom = edge / 2
      }
    } else {
      const image = images.get(item.id)
      if (!image) {
        drawn = false
      } else {
        ctx.save()
        ctx.textAlign = 'right'
        ctx.textBaseline = 'middle'
        const ratio = image.naturalHeight / Math.max(1, image.naturalWidth)
        let w = canvas.width * 0.18 * item.scale
        let h = w * ratio
        const maxH = canvas.height * 0.5
        if (h > maxH) {
          h = maxH
          w = h / ratio
        }
        if (item.shadow !== false) {
          ctx.shadowColor = 'rgba(0,0,0,.35)'
          ctx.shadowBlur = w * 0.05
        }
        ctx.drawImage(image, -w, -h / 2, w, h)
        left = -w
        right = 0
        top = -h / 2
        bottom = h / 2
        ctx.restore()
      }
    }
    if (!drawn) {
      ctx.restore()
      continue
    }
    if (item.id === activeId) {
      const pad = line * 4
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = 1
      ctx.setLineDash([line * 3, line * 2])
      ctx.lineWidth = line * 2
      ctx.strokeStyle = 'rgba(0,0,0,.32)'
      ctx.strokeRect(left - pad, top - pad, right - left + pad * 2, bottom - top + pad * 2)
      ctx.lineWidth = line
      ctx.strokeStyle = '#ffffff'
      ctx.strokeRect(left - pad, top - pad, right - left + pad * 2, bottom - top + pad * 2)
      ctx.setLineDash([])
    }
    ctx.restore()
    const bounds = rotatedBounds(x, y, left, right, top, bottom, item.rotation)
    rects.push({ id: item.id, x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h })
  }
  return rects
}

const STYLE_ID = 'msm-photostudio-workbench-style'
const STYLES = `
.wb-root{display:flex;flex-direction:column;gap:10px;height:100%;min-height:0;padding:12px 16px 14px;color:var(--text-primary)}
.wb-head{display:flex;align-items:center;gap:8px;flex:0 0 auto}
.wb-menu{display:flex;align-items:center;gap:6px}
.wb-seg{position:relative;display:flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--divider);border-radius:999px;background:var(--bg-secondary);width:fit-content;max-width:100%;overflow-x:auto}
.wb-seg-indicator{position:absolute;top:3px;bottom:3px;left:0;border-radius:999px;background:var(--accent);pointer-events:none;will-change:transform;transition:transform .32s cubic-bezier(.34,1.3,.5,1),width .32s cubic-bezier(.34,1.3,.5,1),opacity .2s}
.wb-seg-item{position:relative;z-index:1;height:26px;padding:0 14px;border:none;border-radius:999px;background:transparent;color:var(--text-secondary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap;flex:0 0 auto;transition:color .22s,transform .12s}
.wb-seg-item:hover:not(.on){color:var(--text-primary)}
.wb-seg-item:active{transform:scale(.96)}
.wb-seg-item.on{color:#fff}
.wb-enable{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;color:var(--text-secondary)}
.wb-switch{position:relative;width:36px;height:20px;flex:none;padding:0;border:none;border-radius:999px;background:var(--divider);cursor:pointer;transition:background .2s}
.wb-switch.on{background:var(--accent)}
.wb-switch span{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:999px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:transform .2s cubic-bezier(.34,1.3,.5,1)}
.wb-switch.on span{transform:translateX(16px)}
.wb-spacer{flex:1}
.wb-action{height:30px;padding:0 12px;border:1px solid var(--divider);border-radius:var(--radius-sm);background:var(--bg-secondary);color:var(--text-primary);font:inherit;font-size:12px;cursor:pointer}
.wb-action:hover{background:var(--hover-bg)}
.wb-action.primary{background:var(--accent);border-color:transparent;color:#fff;font-weight:600}
.wb-action.primary:hover{opacity:.9}
.wb-action:disabled{opacity:.55;cursor:default}
.wb-body{display:flex;gap:16px;flex:1;min-height:0}
.wb-left{display:flex;flex-direction:column;gap:10px;width:320px;min-width:280px;min-height:0}
.wb-settings{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:14px;padding-right:4px}
.wb-preview{position:relative;flex:1;min-width:0;display:flex;align-items:center;justify-content:center;border:1px solid transparent;border-radius:var(--radius-lg);background:var(--bg-secondary);overflow:hidden;padding:16px 16px 64px;isolation:isolate}
.wb-backdrop{position:absolute;inset:0;z-index:0;overflow:hidden;pointer-events:none}
.wb-backdrop img{width:100%;height:100%;object-fit:cover;filter:blur(42px) saturate(.9) brightness(.98);transform:scale(1.18);opacity:.92}
.wb-backdrop::after{content:"";position:absolute;inset:0;background:color-mix(in srgb,var(--bg-primary) 45%,transparent)}
.wb-canvas{position:relative;z-index:1;max-width:100%;max-height:100%;border-radius:10px;object-fit:contain;cursor:grab;touch-action:none}
.wb-canvas.dragging{cursor:grabbing}
.wb-canvas.locked{cursor:default}
.wb-floatbar{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);display:flex;align-items:center;gap:2px;padding:5px 6px;border:1px solid var(--divider);border-radius:999px;background:var(--bg-primary);box-shadow:0 10px 28px rgba(0,0,0,.22);z-index:5}
.wb-floatbar button{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border:none;border-radius:999px;background:transparent;color:var(--text-primary);cursor:pointer;padding:0}
.wb-floatbar button:hover:not(:disabled){background:var(--hover-bg)}
.wb-floatbar button:disabled{opacity:.35;cursor:default}
.wb-floatbar button.on{background:var(--accent-soft);color:var(--accent-deep)}
.wb-floatbar .wb-floatbar-text{width:auto;padding:0 9px;font-size:11px;font-weight:600}
.wb-floatbar-sep{width:1px;height:16px;background:var(--divider);margin:0 3px}
.wb-video-bar{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);display:flex;align-items:center;gap:10px;width:min(560px,calc(100% - 40px));padding:6px 12px;border:1px solid var(--divider);border-radius:999px;background:var(--bg-primary);box-shadow:0 10px 28px rgba(0,0,0,.22);z-index:5}
.wb-video-bar button{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;flex:none;border:none;border-radius:999px;background:transparent;color:var(--text-primary);cursor:pointer;padding:0}
.wb-video-bar button:hover{background:var(--hover-bg)}
.wb-video-bar button.on{background:var(--accent-soft);color:var(--accent-deep)}
.wb-video-time{flex:none;font-size:11px;font-variant-numeric:tabular-nums;color:var(--text-secondary);white-space:nowrap}
.wb-video-range{flex:1;min-width:90px;cursor:pointer}
.wb-progress{height:6px;border-radius:999px;background:var(--divider);overflow:hidden;margin-top:4px}
.wb-progress span{display:block;height:100%;background:var(--accent);transition:width .2s}
.wb-modal-mask{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;background:rgba(30,18,26,.38)}
.wb-modal{width:min(430px,calc(100vw - 48px));display:flex;flex-direction:column;gap:10px;padding:16px 18px 14px;border:1px solid var(--divider);border-radius:14px;background:var(--bg-primary);box-shadow:0 24px 64px rgba(0,0,0,.32)}
.wb-modal-head{display:flex;align-items:center;justify-content:space-between;gap:10px}
.wb-modal-head strong{font-size:14px}
.wb-modal-close{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:none;border-radius:999px;background:transparent;color:var(--text-secondary);cursor:pointer}
.wb-modal-close:hover{background:var(--hover-bg)}
.wb-modal-text{margin:0;font-size:12px;line-height:1.7;color:var(--text-secondary)}
.wb-modal-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:2px}
.wb-btn{height:30px;padding:0 14px;border:1px solid var(--divider);border-radius:var(--radius-sm);background:var(--bg-secondary);color:var(--text-primary);font:inherit;font-size:12px;cursor:pointer}
.wb-btn:hover{background:var(--hover-bg)}
.wb-btn.primary{background:var(--accent);border-color:transparent;color:#fff;font-weight:600}
.wb-btn.primary:hover{opacity:.9}
.psc-group{display:flex;flex-direction:column;gap:6px}
.psc-label{font-size:11px;color:var(--text-tertiary)}
.psc-seg{display:grid;grid-template-columns:repeat(2,1fr);gap:6px}
.psc-seg button{height:30px;border:1px solid var(--divider);border-radius:var(--radius-sm);background:transparent;color:var(--text-primary);font:inherit;font-size:12px;cursor:pointer;transition:background-color .15s,border-color .15s}
.psc-seg button:hover{background:var(--hover-bg)}
.psc-seg button.on{border-color:transparent;background:var(--accent);color:#fff}
.psc-row{display:flex;align-items:center;gap:10px}
.psc-row input[type=range],.wb-video-range{-webkit-appearance:none;appearance:none;height:18px;background:transparent}
.psc-row input[type=range]::-webkit-slider-runnable-track,.wb-video-range::-webkit-slider-runnable-track{height:4px;border-radius:999px;background:var(--divider)}
.psc-row input[type=range]::-webkit-slider-thumb,.wb-video-range::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;margin-top:-5px;border-radius:50%;background:var(--accent);box-shadow:0 1px 3px rgba(0,0,0,.28)}
.psc-row input[type=range]:disabled,.wb-video-range:disabled{opacity:.45;cursor:default}
.psc-row span{width:42px;text-align:right;font-size:11px;color:var(--text-secondary);font-variant-numeric:tabular-nums}
.psc-colors{display:flex;gap:8px}
.psc-color{width:26px;height:26px;border-radius:999px;border:2px solid var(--divider);cursor:pointer;padding:0}
.psc-color.on{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-soft)}
.psc-input{height:30px;padding:0 12px;border:1px solid var(--divider);border-radius:999px;background:var(--bg-secondary);color:var(--text-primary);font:inherit;font-size:12px;outline:none}
.psc-input:focus{border-color:var(--accent)}
.psc-watermark-input{flex:1;min-width:0}
.psc-watermark-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--text-secondary)}
.psc-watermark-remove{flex:0 0 auto;width:auto;padding:0 10px}
.psc-row .psc-tag{width:28px;flex:0 0 auto;text-align:left;color:var(--text-tertiary)}
.psc-numrow{display:grid;grid-template-columns:28px 84px minmax(0,1fr);align-items:center;gap:10px}
.psc-numrow .psc-degree{flex:1 1 auto;width:auto;min-width:0;padding:0 6px;text-align:right;color:var(--text-primary);font-variant-numeric:tabular-nums;appearance:textfield;-moz-appearance:textfield}
.psc-num-wrap{display:flex;align-items:center;justify-content:flex-end;gap:4px;width:84px;font-size:11px;color:var(--text-secondary)}
.psc-num-unit{font-size:11px;color:var(--text-secondary)}
.psc-degree::-webkit-outer-spin-button,.psc-degree::-webkit-inner-spin-button{-webkit-appearance:none;appearance:none;margin:0}
.psc-select{display:block;width:100%;padding:0 30px 0 12px;text-align:left;cursor:pointer;-webkit-appearance:none;appearance:none;background-image:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%238c8494' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><path d='m6 9 6 6 6-6'/></svg>");background-repeat:no-repeat;background-position:right 12px center}
.psc-menu-wrap{position:relative}
.psc-menu-mask{position:fixed;inset:0;z-index:40}
.psc-menu{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:41;max-height:220px;overflow-y:auto;padding:4px;border:1px solid var(--divider);border-radius:14px;background:var(--bg-primary);box-shadow:0 18px 40px rgba(0,0,0,.28)}
.psc-menu button{display:block;width:100%;padding:7px 10px;border:none;border-radius:9px;background:transparent;color:var(--text-primary);font:inherit;font-size:12px;text-align:left;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.psc-menu button:hover{background:var(--hover-bg)}
.psc-menu button.on{background:var(--accent-soft);color:var(--accent-deep)}
.psc-inline{display:flex;gap:8px}
.psc-mini{height:28px;flex:1;border:1px solid var(--divider);border-radius:var(--radius-sm);background:transparent;color:var(--text-primary);font:inherit;font-size:11px;cursor:pointer}
.psc-mini:hover:not(:disabled){background:var(--hover-bg)}
.psc-mini:disabled{opacity:.45;cursor:default}
.psc-mini.on{border-color:transparent;background:var(--accent-soft);color:var(--accent-deep);font-weight:600}
.wb-canvas.cropping{cursor:crosshair}
.wb-thumbs{display:grid;grid-template-columns:repeat(auto-fill,minmax(56px,1fr));gap:6px}
.wb-thumb{position:relative;padding:0;border:2px solid transparent;border-radius:8px;overflow:hidden;background:var(--bg-secondary);cursor:pointer;aspect-ratio:1}
.wb-thumb img,.wb-thumb video{width:100%;height:100%;object-fit:cover;display:block}
.wb-thumb.on{border-color:var(--accent)}
.wb-thumb-no{position:absolute;left:4px;bottom:4px;padding:0 5px;border-radius:999px;background:rgba(0,0,0,.55);color:#fff;font-size:10px;line-height:1.6}
.wb-thumb-wrap{position:relative;min-width:0}
.wb-thumb-wrap .wb-thumb{width:100%}
.wb-thumb-del{position:absolute;top:3px;right:3px;z-index:1;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;padding:0;border:none;border-radius:999px;background:rgba(0,0,0,.6);color:#fff;cursor:pointer}
.wb-thumb-del:hover{background:rgba(0,0,0,.8)}
.psc-tools{display:flex;flex-wrap:wrap;gap:6px}
.psc-tools .psc-mini{flex:1 1 calc(25% - 6px);min-width:58px}
.psc-hint{font-size:11px;line-height:1.6;color:var(--text-tertiary)}
.psc-error{font-size:11px;line-height:1.6;color:var(--danger)}
.psc-success{font-size:11px;line-height:1.6;color:var(--success-deep);word-break:break-all}
.psi-checks{display:grid;grid-template-columns:repeat(2,1fr);gap:6px}
.psi-sub{grid-column:1 / -1;display:grid;grid-template-columns:repeat(2,1fr);gap:6px;margin-left:20px;padding-left:10px;border-left:1px solid var(--divider)}
.psi-check{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-secondary);cursor:pointer;user-select:none}
.psi-check input{appearance:none;-webkit-appearance:none;width:16px;height:16px;margin:0;flex:none;border:1px solid var(--divider);border-radius:5px;background:var(--bg-primary);cursor:pointer;transition:background-color .15s,border-color .15s}
.psi-check input:checked{border-color:var(--accent);background:var(--accent) url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='white' stroke-width='3.2' stroke-linecap='round' stroke-linejoin='round'><path d='m5 12.5 4.5 4.5L19 7'/></svg>") center/10px no-repeat}
.psi-check input:disabled{cursor:default}
.psi-check.disabled{opacity:.5;cursor:default}
.psi-notice{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border:1px solid var(--divider);border-left:3px solid var(--text-tertiary);border-radius:var(--radius-sm);background:var(--bg-secondary);font-size:11px;line-height:1.6;color:var(--text-secondary)}
.psi-notice.warn{border-left-color:var(--warning-text)}
.psi-notice strong{color:var(--warning-text);font-weight:600}
.psi-notice .psi-mini{align-self:flex-start;margin-top:2px;height:24px;padding:0 10px;border:1px solid var(--divider);border-radius:var(--radius-sm);background:transparent;color:var(--text-primary);font:inherit;font-size:11px;cursor:pointer}
.wb-tpl{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border:1px solid var(--divider);border-radius:9px;background:transparent;color:var(--text-primary);font:inherit;text-align:left;cursor:pointer;transition:background-color .15s,border-color .15s}
.wb-tpl:hover{background:var(--hover-bg)}
.wb-tpl.on{border-color:transparent;background:var(--accent-soft)}
.wb-tpl-head{display:flex;align-items:center;gap:8px}
.wb-tpl-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:600}
.wb-tpl.on .wb-tpl-name{color:var(--accent-deep)}
.wb-tpl-group{flex:none;margin-left:auto;padding:0 6px;border-radius:999px;background:var(--bg-secondary);font-size:10px;line-height:1.7;color:var(--text-secondary);white-space:nowrap}
.wb-tpl.on .wb-tpl-group{color:var(--accent-deep)}
.psc-caption{display:flex;flex-direction:column;gap:6px}
.psc-caption-row{display:grid;grid-template-columns:64px minmax(0,1fr);align-items:center;gap:8px;font-size:11px;color:var(--text-secondary)}
.psc-caption-row .psc-input{width:100%;border-radius:8px;box-sizing:border-box}
.wb-tpl-tag{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px;line-height:1.5;color:var(--text-tertiary)}
.wb-tpl-reasons{display:flex;flex-wrap:nowrap;gap:4px;margin-top:2px;min-height:17px;overflow:hidden}
.wb-tpl-reason{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 6px;border-radius:999px;background:var(--bg-secondary);font-size:10px;line-height:1.7;color:var(--text-secondary)}
@media (max-width:860px){.wb-root{flex-direction:column;overflow-y:auto}.wb-left{width:100%}.wb-settings{overflow:visible}.wb-preview{min-height:260px}}
`

function timestampName(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `工坊-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

function loadFileImage(file: MediaFile): Promise<HTMLImageElement> {
  const src = MSM_HOST.sdk.photoUrl(file.filePath)
  return file.fileType === 'video' ? loadVideoFrame(src) : loadImage(src)
}

function formatTime(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0:00'
  const total = Math.floor(value)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

const STEP_ITEMS: Array<{ key: StepId; label: string }> = [
  { key: 'edit', label: '图片编辑' },
  { key: 'collage', label: '拼图排版' },
  { key: 'watermark', label: '水印' },
  { key: 'template', label: '模板' },
  { key: 'animation', label: '动图' }
]

const VIDEO_STEP_ITEMS: Array<{ key: StepId; label: string }> = [
  { key: 'video', label: '视频模板' },
  { key: 'timeline', label: '时间线' }
]

/** 鸿蒙胶囊分段：选中态由轨道内的滑动指示器承载 */
function StepSegmented({
  items,
  value,
  onSelect
}: {
  items: Array<{ key: StepId; label: string }>
  value: StepId
  onSelect: (key: StepId) => void
}) {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const [box, setBox] = useState<{ left: number; width: number } | null>(null)
  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track) return
    const measure = (): void => {
      const active = track.querySelector<HTMLButtonElement>('button[data-on="1"]')
      if (!active) return
      const left = active.offsetLeft
      const width = active.offsetWidth
      setBox((prev) => (prev && prev.left === left && prev.width === width ? prev : { left, width }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(track)
    return () => observer.disconnect()
  }, [items, value])
  return (
    <div className="wb-seg" ref={trackRef}>
      <span
        className="wb-seg-indicator"
        style={
          box ? { transform: `translateX(${box.left}px)`, width: `${box.width}px` } : { opacity: 0 }
        }
      />
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          data-on={value === item.key ? '1' : undefined}
          className={`wb-seg-item${value === item.key ? ' on' : ''}`}
          onClick={() => onSelect(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}

/** 图片水印选择：复用图库挑图弹层的样式，只列图片，点选即用 */
function WatermarkPicker({
  ctx,
  title = '选择图片水印',
  onClose,
  onPick
}: {
  ctx: PluginContext
  title?: string
  onClose: () => void
  onPick: (file: MediaFile) => void
}) {
  const [items, setItems] = useState<MediaFile[]>([])
  const [page, setPage] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const load = async (nextPage: number): Promise<void> => {
    setLoading(true)
    setError('')
    try {
      const result = (await ctx.invoke('media:list', {
        page: nextPage,
        pageSize: 60,
        scope: 'all',
        mediaSource: 'gallery',
        sortBy: 'createdAt',
        sortOrder: 'desc'
      })) as { files: MediaFile[]; hasMore: boolean }
      setItems((prev) => {
        const merged = nextPage === 0 ? [] : [...prev]
        for (const file of result.files) {
          if (file.fileType === 'video') continue
          if (!merged.some((item) => item.id === file.id)) merged.push(file)
        }
        return merged
      })
      setPage(nextPage)
      setHasMore(result.hasMore)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load(0)
  }, [])

  return (
    <div className="ps-picker" onClick={onClose}>
      <div className="ps-picker-card" onClick={(event) => event.stopPropagation()}>
        <div className="ps-picker-head">
          {title}
          <span className="ps-picker-spacer" />
          <button type="button" className="ps-close" onClick={onClose}>
            取消
          </button>
        </div>
        <div className="ps-picker-grid">
          {items.map((file) => (
            <button
              key={file.id}
              type="button"
              className="ps-thumb"
              title={file.fileName}
              onClick={() => onPick(file)}
            >
              <img
                loading="lazy"
                alt=""
                src={MSM_HOST.sdk.thumbnailUrl(file.thumbnailPath ?? file.filePath, 'standard')}
              />
            </button>
          ))}
        </div>
        {error && <p className="ps-picker-error">{error}</p>}
        <div className="ps-picker-foot">
          {hasMore && (
            <button type="button" disabled={loading} onClick={() => void load(page + 1)}>
              {loading ? '加载中…' : '加载更多'}
            </button>
          )}
          <span className="ps-picker-spacer" />
        </div>
      </div>
    </div>
  )
}

export function Workbench({
  ctx,
  files,
  onAddImage,
  onReplaceImage,
  onChange
}: {
  ctx: PluginContext
  files: MediaFile[]
  onAddImage(): void
  onReplaceImage(fileId: number): void
  onChange(files: MediaFile[]): void
}) {
  const [step, setStep] = useState<StepId>(() => (files[0]?.fileType === 'video' ? 'video' : 'collage'))
  const [enabled, setEnabled] = useState({ collage: true, watermark: false, template: false })

  const [layoutId, setLayoutId] = useState<LayoutId>(() =>
    autoLayoutFor(Math.min(files.length, MAX_IMAGES))
  )
  const [gap, setGap] = useState(10)
  const [padding, setPadding] = useState(28)
  const [radius, setRadius] = useState(16)
  const [background, setBackground] = useState(BACKGROUNDS[0])
  const [adjustments, setAdjustments] = useState<Record<number, ImageAdjustment>>({})
  const [selectedId, setSelectedId] = useState<number | null>(null)

  const [edits, setEdits] = useState<Record<number, PhotoEdit>>({})
  const [editTab, setEditTab] = useState<EditTab>('tone')
  const editCacheRef = useRef(new EditCache())
  const fastCacheRef = useRef(new EditCache(48 * 1024 * 1024))
  const [exportFormat, setExportFormat] = useState<ExportFormat>('png')
  const [exportQuality, setExportQuality] = useState(92)
  const [exportMaxEdge, setExportMaxEdge] = useState(0)
  const [exportDialog, setExportDialog] = useState(false)
  const refImageCache = useRef(new Map<number, HTMLImageElement>())
  const [refFiles, setRefFiles] = useState<Record<number, MediaFile>>({})
  const [refLabels, setRefLabels] = useState<Record<number, string>>({})
  const [refVersion, setRefVersion] = useState(0)
  const [refError, setRefError] = useState('')
  const [refPicker, setRefPicker] = useState(false)
  const [maskTool, setMaskTool] = useState<MaskTool>(null)
  const [maskBrush, setMaskBrush] = useState<MaskBrush>({ size: 9, erase: false, show: true })
  const [activeLocalId, setActiveLocalId] = useState<string | null>(null)
  const [healBefore, setHealBefore] = useState(false)
  const [aiBusy, setAiBusy] = useState(false)
  const [aiError, setAiError] = useState('')
  const aiBusyRef = useRef(false)
  const [portraitActiveId, setPortraitActiveId] = useState<string | null>(null)
  const [portraitDrawPart, setPortraitDrawPart] = useState<PortraitPart | null>(null)
  const [portraitDraft, setPortraitDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [faces, setFaces] = useState<FaceBox[] | null>(null)
  const [faceBusy, setFaceBusy] = useState(false)
  const [exportOutput, setExportOutput] = useState<ShareOutput | null>(null)
  const [exportTiles, setExportTiles] = useState(false)
  const [exportEstimate, setExportEstimate] = useState<{ width: number; height: number; bytes: number } | null>(null)
  const [templates, setTemplates] = useState<LibraryTemplate[]>([])
  const [favoriteFilters, setFavoriteFilters] = useState<string[]>([])
  const [batchGroups, setBatchGroups] = useState<string[]>(['tone', 'hsl'])
  const [batchUndo, setBatchUndo] = useState<Record<number, PhotoEdit> | null>(null)
  const [batchHint, setBatchHint] = useState('')
  const [myTemplateName, setMyTemplateName] = useState('')
  const [myMessage, setMyMessage] = useState('')
  const [myRenamingId, setMyRenamingId] = useState<string | null>(null)
  const [myRename, setMyRename] = useState('')
  const [myDeleteConfirm, setMyDeleteConfirm] = useState<string | null>(null)
  const myFileRef = useRef<HTMLInputElement | null>(null)

  const [watermarks, setWatermarks] = useState<WatermarkItem[]>([])
  const [activeWatermarkId, setActiveWatermarkId] = useState<number | null>(null)
  const [fonts, setFonts] = useState<string[]>([])
  const [fontBusy, setFontBusy] = useState(false)
  const [fontNotice, setFontNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const watermarkSeq = useRef(1)
  const wmImageCache = useRef(new Map<number, HTMLImageElement>())
  const decorCacheRef = useRef(new Map<string, HTMLCanvasElement>())
  const [decorKind, setDecorKind] = useState<'sticker' | 'light'>('sticker')
  const decorThumbs = useMemo(
    () => Object.fromEntries(DECORATIONS.map((item) => [item.id, decorationCanvas(item.id, item.color, 72).toDataURL()])),
    []
  )
  const [wmImageVersion, setWmImageVersion] = useState(0)
  const [wmPicker, setWmPicker] = useState(false)

  const [templateKind, setTemplateKind] = useState<'template' | 'info' | 'mine'>('template')
  const [templateId, setTemplateId] = useState('post')
  const [gameText, setGameText] = useState<Partial<GameCaption>>({})
  const [infoStyle, setInfoStyle] = useState<'frame' | 'watermark' | 'polaroid'>('frame')
  const [infoTheme, setInfoTheme] = useState<'light' | 'dark'>('light')
  const [show, setShow] = useState({ date: true, location: true, camera: true, device: true, weather: true })
  const [cameraParts, setCameraParts] = useState<Record<CameraPart, boolean>>({
    focal: true,
    zoom: true,
    aperture: true,
    vignette: true,
    filter: true,
    filterStrength: true,
    light: true,
    lightStrength: true,
    rotation: true,
    exposure: true,
    iso: true
  })
  const [videoTemplateId, setVideoTemplateId] = useState(VIDEO_TEMPLATES[0].id)
  const [videoStyle, setVideoStyle] = useState('plain')
  const [trimStartSec, setTrimStartSec] = useState(0)
  const [trimEndSec, setTrimEndSec] = useState(0)
  const [videoOutputHeight, setVideoOutputHeight] = useState<0 | 720 | 1080 | 2160>(0)
  const [videoCrf, setVideoCrf] = useState(23)
  const [videoAudio, setVideoAudio] = useState(true)
  const [ffmpeg, setFfmpeg] = useState<FfmpegStatus | null>(null)
  const [ffmpegPrompt, setFfmpegPrompt] = useState(false)
  const [videoAssetsVersion, setVideoAssetsVersion] = useState(0)
  const [videoPlaying, setVideoPlaying] = useState(false)
  const [videoTime, setVideoTime] = useState(0)
  const [videoDuration, setVideoDuration] = useState(0)
  const [videoLoop, setVideoLoop] = useState(true)
  const videoElRef = useRef<HTMLVideoElement | null>(null)
  const overlayCacheRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null)

  const [images, setImages] = useState<HTMLImageElement[]>([])
  const [dtos, setDtos] = useState<Record<number, MediaLike>>({})
  const [metas, setMetas] = useState<Record<number, PhotoMeta>>({})
  const [decoded, setDecoded] = useState<Record<number, DecodedPhoto>>({})
  const [decoderExif, setDecoderExif] = useState<Record<number, PhotoExif>>({})
  const [decoderState, setDecoderState] = useState<'checking' | 'ready' | 'missing'>('checking')
  const [decoderCheck, setDecoderCheck] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const cellRects = useRef<CellRect[]>([])
  const watermarkRects = useRef<WatermarkRect[]>([])
  const dragRef = useRef<
    | { kind: 'image'; id: number; startX: number; startY: number; dx: number; dy: number; limit: { x: number; y: number } }
    | { kind: 'watermark'; id: number; startX: number; startY: number; x: number; y: number }
    | {
        kind: 'crop'
        id: number
        handle: 'move' | 'nw' | 'ne' | 'sw' | 'se'
        startX: number
        startY: number
        crop: EditCrop
      }
    | {
        kind: 'brush'
        id: number
        target: 'local' | 'heal'
        layerId?: string
        size: number
        erase: boolean
        points: number[]
        last: [number, number]
      }
    | {
        kind: 'line'
        id: number
        layerId: string
        startX: number
        startY: number
        startDisp: [number, number]
        cur: [number, number]
      }
    | {
        kind: 'portrait'
        id: number
        mode: 'draw' | 'move' | 'nw' | 'ne' | 'sw' | 'se'
        part?: PortraitPart
        startX: number
        startY: number
        startDisp?: [number, number]
        box?: { x: number; y: number; w: number; h: number }
        layerId?: string
        draft?: { x: number; y: number; w: number; h: number }
      }
    | null
  >(null)
  const [draft, setDraft] = useState<
    | { kind: 'line'; type: 'linear' | 'radial'; x: number; y: number; u: number; v: number }
      | null
  >(null)
  const [dragging, setDragging] = useState(false)
  const prevCount = useRef(files.length)

  const first = files[0]
  const stepLabel = STEP_ITEMS.find((item) => item.key === step)?.label ?? ''
  const stepEnabled =
    step === 'collage'
      ? enabled.collage
      : step === 'watermark'
        ? enabled.watermark
        : step === 'template'
          ? enabled.template
          : true
  const isVideo = first?.fileType === 'video'
  const layoutCount = Math.max(1, Math.min(files.length, MAX_IMAGES))
  const layout = LAYOUTS.find((item) => item.id === layoutId) ?? LAYOUTS[0]
  const needed = enabled.collage ? Math.min(layout.max, MAX_IMAGES) : 1
  const usedFiles = useMemo(() => files.slice(0, Math.max(1, Math.min(needed, files.length))), [files, needed])
  const photoCount = usedFiles.length
  const layoutOptions = layoutOptionsFor(layoutCount)
  const activeId = selectedId ?? usedFiles[0]?.id ?? null
  const activeAdjust = activeId !== null ? adjustments[activeId] : undefined
  const activeRotation = normalizeAngle(activeAdjust?.rotation ?? 0)
  const activeIndex = activeId === null ? -1 : usedFiles.findIndex((file) => file.id === activeId)
  const settings: CollageSettings = { layoutId, gap, padding, radius, background, adjustments }
  const activeFile = usedFiles.find((file) => file.id === activeId)
  const activeImage = activeIndex >= 0 ? images[activeIndex] : undefined
  const activeEdit = activeId !== null ? editFor(edits, activeId) : DEFAULT_EDIT
  const activeRefId = activeEdit.referenceId
  const activeRef = activeRefId ? refImageCache.current.get(activeRefId) ?? null : null
  const activeRefLabel = activeRefId ? refLabels[activeRefId] : undefined
  const activeRefLoading = Boolean(activeRefId && !activeRef)
  const region: RegionUi = useMemo(
    () => ({
      tool: maskTool,
      setTool: setMaskTool,
      brush: maskBrush,
      setBrush: setMaskBrush,
      activeLocalId,
      setActiveLocalId,
      healBefore,
      setHealBefore
    }),
    [maskTool, maskBrush, activeLocalId, healBefore]
  )

  useEffect(() => {
    setMaskTool(null)
    setDraft(null)
    if (editTab !== 'portrait') {
      setPortraitDrawPart(null)
      setPortraitDraft(null)
    }
  }, [editTab])

  useEffect(() => {
    setActiveLocalId(null)
    setMaskTool(null)
    setHealBefore(false)
    setDraft(null)
    setAiError('')
    setPortraitActiveId(null)
    setPortraitDrawPart(null)
    setPortraitDraft(null)
    setFaces(null)
  }, [activeId])

  useEffect(() => {
    if (!activeRefId || refImageCache.current.has(activeRefId)) return
    const file = refFiles[activeRefId]
    if (!file) return
    let cancelled = false
    setRefError('')
    loadImage(MSM_HOST.sdk.photoUrl(file.filePath))
      .then((image) => {
        if (cancelled) return
        refImageCache.current.set(activeRefId, image)
        setRefVersion((version) => version + 1)
      })
      .catch((err) => {
        if (!cancelled) setRefError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [activeRefId, refFiles, refVersion])

  // 编辑结果参与拼图、模板与水印合成；按需取用，编辑步骤拖动时不再整套重算
  const editedAt = useCallback(
    (index: number): PhotoSource => {
      const image = images[index]
      if (!image) return image
      const file = usedFiles[index]
      if (!file || file.fileType === 'video') return image
      const edit = edits[file.id]
      if (!edit || !hasImageEdit(edit)) return image
      try {
        const ref = edit.referenceId ? refImageCache.current.get(edit.referenceId) ?? null : null
        const refState = ref ? 'ref' : edit.referenceId ? 'pending' : 'none'
        return renderEditedCached(
          editCacheRef.current,
          image,
          edit,
          EDIT_COMPOSE_EDGE,
          ref,
          `c|${file.id}|${file.filePath}|${refState}`
        )
      } catch {
        return image
      }
    },
    [images, usedFiles, edits, refVersion]
  )

  useEffect(() => {
    ensureStyle(STYLE_ID, STYLES)
  }, [])

  useEffect(() => {
    const missing = watermarks.filter(
      (item) => item.kind === 'image' && item.src && !wmImageCache.current.has(item.id)
    )
    if (missing.length === 0) return
    let cancelled = false
    void Promise.all(
      missing.map(async (item) => {
        try {
          const image = await loadImage(item.src as string)
          if (!cancelled) wmImageCache.current.set(item.id, image)
        } catch {
          // 图库源失效时跳过该水印，列表里仍可手动删除
        }
      })
    ).then(() => {
      if (!cancelled) setWmImageVersion((version) => version + 1)
    })
    return () => {
      cancelled = true
    }
  }, [watermarks])

  useEffect(() => {
    if (files.length === prevCount.current) return
    prevCount.current = files.length
    setLayoutId(autoLayoutFor(Math.min(files.length, MAX_IMAGES)))
  }, [files.length])

  useEffect(() => {
    if (selectedId !== null && !usedFiles.some((file) => file.id === selectedId)) setSelectedId(null)
  }, [usedFiles, selectedId])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    Promise.all(usedFiles.map((file) => loadFileImage(file)))
      .then((loaded) => {
        if (!cancelled) setImages(loaded)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [usedFiles])

  useEffect(() => {
    if (!first) return
    let cancelled = false
    ctx
      .invoke('media:get', { id: first.id })
      .then((dto) => {
        if (!cancelled && dto) setDtos({ [first.id]: dto as MediaLike })
      })
      .catch(() => {
        /* 拿不到详情时退回基础字段匹配 */
      })
    ctx
      .invoke('media:get-metadata', { id: first.id })
      .then((meta) => {
        if (!cancelled && meta) setMetas({ [first.id]: meta as PhotoMeta })
      })
      .catch(() => {
        /* EXIF 可选 */
      })
    return () => {
      cancelled = true
    }
  }, [ctx, first])

  useEffect(() => {
    if (!first) return
    if (first.fileType === 'video') {
      // 视频帧不带拍照数据，跳过解码器避免误报
      setDecoded({})
      setDecoderExif({})
      setDecoderState('ready')
      return
    }
    let cancelled = false
    setDecoderState('checking')
    ctx.handlers
      .callOther('nikki.decoder', 'decode-many', { ids: [first.id] })
      .then((result) => {
        if (cancelled) return
        const rows =
          (result as {
            results?: Array<{ id: number; ok: boolean; photo?: DecodedPhoto; exif?: PhotoExif | null }>
          }).results ?? []
        const nextDecoded: Record<number, DecodedPhoto> = {}
        const nextExif: Record<number, PhotoExif> = {}
        for (const row of rows) {
          if (row.exif) nextExif[row.id] = row.exif
          if (row.ok && row.photo) nextDecoded[row.id] = row.photo
        }
        setDecoded(nextDecoded)
        setDecoderExif(nextExif)
        setDecoderState('ready')
      })
      .catch(() => {
        if (cancelled) return
        setDecoded({})
        setDecoderExif({})
        setDecoderState('missing')
      })
    return () => {
      cancelled = true
    }
  }, [ctx, first, decoderCheck])

  const exifFor = (id: number): PhotoExif | null => decoderExif[id] ?? metas[id]?.exif ?? null
  const cameraItems = first ? cameraPartItems(exifFor(first.id), decoded[first.id] ?? null) : []
  const decodedFirst = first ? decoded[first.id] : undefined
  const gameScreenshot = first ? /[\\/]ScreenShot[\\/]/i.test(first.filePath) : false
  const lowQualityCopy = first ? /[\\/]NikkiPhotos_LowQuality[\\/]/i.test(first.filePath) : false
  const decodedUsable = Boolean(
    decodedFirst && (decodedFirst.location || decodedFirst.camera || decodedFirst.taken)
  )

  const gameDefaults = useMemo(
    () => gameCaptionDefaults(first, first ? exifFor(first.id) : null, first ? decoded[first.id] ?? null : null),
    [first, decoded, metas, decoderExif]
  )

  useEffect(() => {
    setGameText({})
    if (first?.fileType === 'video') {
      setTrimStartSec(0)
      setTrimEndSec(0)
    }
  }, [first?.id])

  const activeTemplate = templateById(templateId)
  const canTile = Boolean(activeTemplate.game && (activeTemplate.slots ?? 1) === 9)

  useEffect(() => {
    if (!canTile && exportTiles) setExportTiles(false)
  }, [canTile, exportTiles])

  const templateCanvas = useMemo(() => {
    if (!enabled.collage || usedFiles.length <= 1) {
      const width = first?.width ?? 0
      const height = first?.height ?? 0
      if (!(width > 0 && height > 0)) return null
      if (!first) return { width, height }
      const edited = editedDimensions(width, height, edits[first.id])
      return { width: edited.width, height: edited.height }
    }
    return collageCanvasSize(layout, usedFiles.length, gap, padding)
  }, [enabled.collage, usedFiles.length, first, layout, gap, padding, edits])

  const matches: TemplateMatch[] = useMemo(() => {
    if (!first) return matchTemplates(null, null, photoCount, null)
    const dto = dtos[first.id]
    const base: MediaLike = dto ?? {
      width: first.width,
      height: first.height,
      createdAt: first.createdAt
    }
    const edit = edits[first.id]
    const media: MediaLike =
      edit && base.width && base.height
        ? { ...base, ...editedDimensions(base.width, base.height, edit) }
        : base
    const hour = decoded[first.id]?.taken?.hour ?? null
    return matchTemplates(media, hour, photoCount, templateCanvas)
  }, [first, dtos, decoded, photoCount, templateCanvas, edits])

  useEffect(() => {
    if (matches.some((match) => match.template.id === templateId)) return
    const next = matches[0]?.template.id
    if (next) setTemplateId(next)
  }, [matches, templateId])

  // 张数变化时优先切到与当前张数严丝合缝的多图模板（如 2 张 → 并肩画报）
  const prevPhotoCount = useRef(photoCount)
  useEffect(() => {
    const changed = prevPhotoCount.current !== photoCount
    prevPhotoCount.current = photoCount
    if (!changed || photoCount < 2) return
    const exact = matches.find((match) => (match.template.slots ?? 1) === photoCount)
    if (exact) setTemplateId(exact.template.id)
  }, [photoCount, matches])

  const compose = useCallback(
    (activeWm: number | null) => {
      if (images.length === 0 || !first) return null
      if (isVideo) {
        const image = images[0]
        if (!image) return null
        const width = Math.min(2400, sourceWidth(image))
        const height = Math.max(1, Math.round((width * sourceHeight(image)) / sourceWidth(image)))
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) return null
        context.drawImage(image, 0, 0, width, height)
        videoTemplateById(videoTemplateId).render(context, width, height)
        return { canvas, cells: [] as CellRect[], wmRects: [] as WatermarkRect[] }
      }
      let canvas: HTMLCanvasElement
      let cells: CellRect[] = []
      const sources = images.map((_, index) => editedAt(index))
      if (enabled.collage) {
        const result = renderCollage(sources, usedFiles, settings)
        canvas = result.canvas
        cells = result.cells
      } else {
        canvas = document.createElement('canvas')
        const image = sources[0] ?? images[0]
        const width = Math.min(2400, sourceWidth(image))
        const height = Math.max(1, Math.round((width * sourceHeight(image)) / sourceWidth(image)))
        canvas.width = width
        canvas.height = height
        canvas.getContext('2d')?.drawImage(image, 0, 0, width, height)
      }
      if (enabled.template && templateKind !== 'mine') {
        if (templateKind === 'info') {
          const data = buildCardData(first, exifFor(first.id), decoded[first.id] ?? null, {
            ...show,
            cameraParts: cameraItems
              .filter((item) => cameraParts[item.key])
              .map((item) => item.key)
          })
          canvas = renderCard(canvas, first, data, infoStyle, infoTheme)
        } else if (activeTemplate.game) {
          const slots = activeTemplate.slots ?? 1
          if (sources.length >= slots) {
            canvas = renderTemplateCard(sources.slice(0, slots), usedFiles, activeTemplate, {
              gameText,
              exif: first ? exifFor(first.id) : null,
              decoded: first ? decoded[first.id] ?? null : null
            })
          }
        } else {
          const slots = activeTemplate.slots ?? 1
          canvas = renderTemplateCard(
            slots > 1 && sources.length >= slots ? sources : [canvas],
            files,
            activeTemplate
          )
        }
      }
      // 水印最后画：模板改变画布尺寸后，水印位置/拖动仍以最终画布为准
      let wmRects: WatermarkRect[] = []
      if (enabled.watermark) {
        wmRects = drawWatermarks(canvas, watermarks, activeWm, wmImageCache.current, decorCacheRef.current)
      }
      return { canvas, cells, wmRects }
    },
    [
      images,
      editedAt,
      usedFiles,
      first,
      enabled,
      layoutId,
      gap,
      padding,
      radius,
      background,
      adjustments,
      watermarks,
      templateKind,
      templateId,
      gameText,
      infoStyle,
      infoTheme,
      show,
      cameraParts,
      decoded,
      metas,
      decoderExif,
      isVideo,
      videoTemplateId,
      videoAssetsVersion,
      wmImageVersion
    ]
  )

  useEffect(() => {
    const preview = canvasRef.current
    if (!preview) return
    if (isVideo) {
      if (loading) return
      cellRects.current = []
      watermarkRects.current = []
      const overlayFor = (width: number, height: number): HTMLCanvasElement | null => {
        const key = `${videoTemplateId}:${videoStyle}:${width}x${height}:${videoAssetsVersion}`
        if (overlayCacheRef.current?.key === key) return overlayCacheRef.current.canvas
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) return null
        videoTemplateById(videoTemplateId).render(context, width, height)
        renderVideoStyle(context, videoStyle, width, height, first?.createdAt)
        overlayCacheRef.current = { key, canvas }
        return canvas
      }
      // rAF 要在预览所在窗口里跑：工坊独立窗口盖住主窗口后，主窗口的帧会被 Chromium 节流
      const frameWindow = preview.ownerDocument.defaultView ?? window
      let raf = 0
      const draw = (): void => {
        const video = videoElRef.current
        const poster = images[0]
        const rawW = video?.videoWidth || (poster ? sourceWidth(poster) : 0)
        const rawH = video?.videoHeight || (poster ? sourceHeight(poster) : 0)
        if (rawW > 0 && rawH > 0) {
          const width = Math.min(2400, rawW)
          const height = Math.max(1, Math.round((width * rawH) / rawW))
          if (preview.width !== width || preview.height !== height) {
            preview.width = width
            preview.height = height
          }
          const context = preview.getContext('2d')
          if (context) {
            if (video && video.readyState >= 2) context.drawImage(video, 0, 0, width, height)
            else if (poster) context.drawImage(poster, 0, 0, width, height)
            const overlay = overlayFor(width, height)
            if (overlay) context.drawImage(overlay, 0, 0)
          }
        }
        raf = frameWindow.requestAnimationFrame(draw)
      }
      raf = frameWindow.requestAnimationFrame(draw)
      return () => frameWindow.cancelAnimationFrame(raf)
    }
    if (loading) return
    if (step === 'edit') {
      if (activeId === null || !activeImage) return
      // 裁切工具需要在未裁切画面上拖框，其余子页按裁切后的实际结果预览
      const noFrame =
        editTab === 'crop' || editTab === 'mask' || editTab === 'local' || editTab === 'heal' || editTab === 'portrait'
      let previewEdit =
        editTab === 'crop' ? { ...activeEdit, crop: null } : healBefore ? { ...activeEdit, erasures: [] } : activeEdit
      if (noFrame) {
        previewEdit = {
          ...previewEdit,
          frame: 'none',
          frameOptions: {},
          caption: '',
          cutout: false,
          breakout: false,
          outline: 0
        }
      }
      const refState = activeRef ? 'ref' : activeEdit.referenceId ? 'pending' : 'none'
      const paint = (rendered: HTMLCanvasElement): void => {
        if (preview.width !== rendered.width || preview.height !== rendered.height) {
          preview.width = rendered.width
          preview.height = rendered.height
        }
        const context = preview.getContext('2d')
        if (!context) return
        context.clearRect(0, 0, preview.width, preview.height)
        context.drawImage(rendered, 0, 0)
        if (editTab === 'crop') {
          const crop = activeEdit.crop ?? { x: 0, y: 0, w: 1, h: 1 }
          const rx = crop.x * preview.width
          const ry = crop.y * preview.height
          const rw = crop.w * preview.width
          const rh = crop.h * preview.height
          context.save()
          context.fillStyle = 'rgba(0,0,0,.45)'
          context.fillRect(0, 0, preview.width, ry)
          context.fillRect(0, ry + rh, preview.width, preview.height - ry - rh)
          context.fillRect(0, ry, rx, rh)
          context.fillRect(rx + rw, ry, preview.width - rx - rw, rh)
          const line = Math.max(3, Math.round(preview.width / 300))
          context.lineWidth = line * 2
          context.strokeStyle = 'rgba(0,0,0,.35)'
          context.strokeRect(rx, ry, rw, rh)
          context.lineWidth = line
          context.strokeStyle = '#ffffff'
          context.strokeRect(rx, ry, rw, rh)
          const hs = Math.max(9, Math.round(preview.width / 95))
          for (const [hx, hy] of [
            [rx, ry],
            [rx + rw, ry],
            [rx, ry + rh],
            [rx + rw, ry + rh]
          ]) {
            context.fillStyle = '#ffffff'
            context.strokeStyle = 'rgba(0,0,0,.4)'
            context.lineWidth = Math.max(1, Math.round(line / 2))
            context.beginPath()
            context.arc(hx, hy, hs, 0, Math.PI * 2)
            context.fill()
            context.stroke()
          }
          context.restore()
        }
        const width = preview.width
        const height = preview.height
        const paintMask = (mask: Uint8Array, color: [number, number, number], opacity: number): void => {
          const off = document.createElement('canvas')
          off.width = width
          off.height = height
          const octx = off.getContext('2d')
          if (!octx) return
          const image = octx.createImageData(width, height)
          const data = image.data
          for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
            const alpha = Math.round(mask[i] * opacity)
            if (!alpha) continue
            data[j] = color[0]
            data[j + 1] = color[1]
            data[j + 2] = color[2]
            data[j + 3] = alpha
          }
          octx.putImageData(image, 0, 0)
          context.drawImage(off, 0, 0)
        }
        const projectPoint = (x: number, y: number): [number, number] => {
          const [px, py] = sourceToOutput(previewEdit, x, y)
          return [px * width, py * height]
        }
        if (editTab !== 'crop') {
          const strokeWidth = Math.max(2, Math.round(Math.min(width, height) / 320))
          if (editTab === 'mask') {
            const subject = activeEdit.subject
            if (subject?.matte) {
              const matte = rasterMatteMatte(
                subject.matte,
                subject.basis,
                previewEdit,
                width,
                height,
                subject.size
              )
              paintMask(matte, [255, 56, 98], 0.26)
              const edge = new Uint8Array(matte.length)
              const radius = Math.max(1, Math.round(Math.min(width, height) / 640))
              for (let y = 0; y < height; y += 1) {
                const row = y * width
                for (let x = 0; x < width; x += 1) {
                  const index = row + x
                  if (matte[index] < 128) continue
                  let border = false
                  for (let dy = -radius; dy <= radius && !border; dy += 1) {
                    const ny = y + dy
                    for (let dx = -radius; dx <= radius; dx += 1) {
                      const nx = x + dx
                      if (
                        nx < 0 ||
                        nx >= width ||
                        ny < 0 ||
                        ny >= height ||
                        matte[ny * width + nx] < 128
                      ) {
                        border = true
                        break
                      }
                    }
                  }
                  if (border) edge[index] = 255
                }
              }
              paintMask(edge, [255, 56, 98], 0.96)
            }
            const protectOn = maskTool?.kind === 'protect'
            if (activeEdit.protect.length >= 6) {
              const mask = rasterPolygonMask(activeEdit.protect, previewEdit, width, height)
              const softened = blurMask(mask, width, height, Math.max(1, Math.round((Math.min(width, height) / 500) * 2)))
              paintMask(softened, [116, 242, 206], protectOn ? 0.42 : 0.26)
            }
            if (protectOn || activeEdit.protect.length >= 2) {
              const pts: Array<[number, number]> = []
              for (let i = 0; i + 1 < activeEdit.protect.length; i += 2) {
                pts.push(projectPoint(activeEdit.protect[i], activeEdit.protect[i + 1]))
              }
              context.save()
              context.lineWidth = strokeWidth
              context.strokeStyle = PROTECT_ACCENT
              context.fillStyle = '#ffffff'
              context.setLineDash(protectOn ? [] : [7, 5])
              context.beginPath()
              pts.forEach(([px, py], index) => (index ? context.lineTo(px, py) : context.moveTo(px, py)))
              if (!protectOn && pts.length >= 3) context.closePath()
              context.stroke()
              context.setLineDash([])
              if (protectOn) {
                const r = Math.max(4, Math.round(Math.min(width, height) / 160))
                for (const [px, py] of pts) {
                  context.beginPath()
                  context.arc(px, py, r, 0, Math.PI * 2)
                  context.fill()
                  context.stroke()
                }
              }
              context.restore()
            }
          }
          if (editTab === 'local') {
            const layer = activeEdit.local.find((item) => item.id === activeLocalId) ?? null
            if (layer && !layer.hidden) {
              paintMask(rasterLocalMask(layer, previewEdit, width, height), [255, 56, 98], 0.38)
            }
            if (layer?.type === 'polygon' && layer.points && layer.points.length >= 2) {
              const pts: Array<[number, number]> = []
              for (let i = 0; i + 1 < layer.points.length; i += 2) {
                pts.push(projectPoint(layer.points[i], layer.points[i + 1]))
              }
              context.save()
              context.lineWidth = strokeWidth
              context.strokeStyle = MASK_ACCENT
              context.fillStyle = '#ffffff'
              context.beginPath()
              pts.forEach(([px, py], index) => (index ? context.lineTo(px, py) : context.moveTo(px, py)))
              if (pts.length >= 3) context.closePath()
              context.stroke()
              const r = Math.max(3, Math.round(Math.min(width, height) / 220))
              for (const [px, py] of pts) {
                context.beginPath()
                context.arc(px, py, r, 0, Math.PI * 2)
                context.fill()
              }
              context.restore()
            }
            if (
              layer &&
              (layer.type === 'linear' || layer.type === 'radial') &&
              layer.line?.length === 4 &&
              draft?.kind !== 'line'
            ) {
              const [sx, sy] = projectPoint(layer.line[0], layer.line[1])
              const [ex, ey] = projectPoint(layer.line[2], layer.line[3])
              context.save()
              context.lineWidth = strokeWidth
              context.strokeStyle = 'rgba(255,255,255,.9)'
              context.beginPath()
              context.moveTo(sx, sy)
              context.lineTo(ex, ey)
              context.stroke()
              context.fillStyle = MASK_ACCENT
              for (const [px, py] of [
                [sx, sy],
                [ex, ey]
              ] as Array<[number, number]>) {
                context.beginPath()
                context.arc(px, py, Math.max(4, strokeWidth * 2), 0, Math.PI * 2)
                context.fill()
              }
              context.restore()
            }
          }
          if (editTab === 'heal') {
            const strokes = activeEdit.healStrokes ?? []
            if (strokes.length && maskBrush.show) {
              paintMask(rasterBrushMask(strokes, previewEdit, width, height), [255, 56, 98], 0.45)
            }
          }
          if (draft?.kind === 'line') {
            const [sx, sy] = projectPoint(draft.x, draft.y)
            const [ex, ey] = projectPoint(draft.u, draft.v)
            context.save()
            context.lineCap = 'round'
            context.lineWidth = strokeWidth * 2
            context.strokeStyle = 'rgba(0,0,0,.4)'
            context.beginPath()
            context.moveTo(sx, sy)
            context.lineTo(ex, ey)
            context.stroke()
            context.lineWidth = strokeWidth
            context.strokeStyle = '#ffffff'
            context.beginPath()
            context.moveTo(sx, sy)
            context.lineTo(ex, ey)
            context.stroke()
            const r = Math.max(5, strokeWidth * 2.5)
            for (const [px, py] of [
              [sx, sy],
              [ex, ey]
            ] as Array<[number, number]>) {
              context.beginPath()
              context.arc(px, py, r, 0, Math.PI * 2)
              context.fillStyle = '#ffffff'
              context.fill()
              context.strokeStyle = MASK_ACCENT
              context.lineWidth = strokeWidth
              context.stroke()
            }
            context.restore()
          }
        }
        if (editTab === 'portrait') {
          const strokeWidth = Math.max(2, Math.round(Math.min(width, height) / 320))
          const partColor: Record<string, string> = { skin: '#ff6b8a', eye: '#67b7ff', lip: '#b04455' }
          const drawBox = (
            box: { x: number; y: number; w: number; h: number },
            color: string,
            activeBox: boolean,
            label?: string
          ): void => {
            const [ax, ay] = sourceToOutput(previewEdit, box.x, box.y)
            const [bx, by] = sourceToOutput(previewEdit, box.x + box.w, box.y + box.h)
            const rx = Math.min(ax, bx) * width
            const ry = Math.min(ay, by) * height
            const rw = Math.abs(bx - ax) * width
            const rh = Math.abs(by - ay) * height
            context.save()
            context.lineWidth = activeBox ? strokeWidth * 1.5 : strokeWidth
            context.strokeStyle = color
            context.setLineDash(activeBox ? [] : [strokeWidth * 4, strokeWidth * 3])
            context.strokeRect(rx, ry, rw, rh)
            if (activeBox) {
              const hs = Math.max(6, Math.round(Math.min(width, height) / 110))
              context.setLineDash([])
              for (const [hx, hy] of [
                [rx, ry],
                [rx + rw, ry],
                [rx, ry + rh],
                [rx + rw, ry + rh]
              ]) {
                context.fillStyle = '#ffffff'
                context.fillRect(hx - hs / 2, hy - hs / 2, hs, hs)
                context.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs)
              }
            }
            if (label) {
              context.setLineDash([])
              context.font = `${Math.max(10, Math.round(strokeWidth * 5))}px "Microsoft YaHei", sans-serif`
              const tw = context.measureText(label).width
              context.fillStyle = 'rgba(0,0,0,.55)'
              context.fillRect(rx, Math.max(0, ry - strokeWidth * 7), tw + strokeWidth * 3, strokeWidth * 6)
              context.fillStyle = '#ffffff'
              context.textBaseline = 'top'
              context.fillText(label, rx + strokeWidth * 1.5, Math.max(0, ry - strokeWidth * 6.5))
            }
            context.restore()
          }
          ;(previewEdit.portraits ?? []).forEach((layer, index) => {
            if (layer.hidden) return
            drawBox(
              layer,
              partColor[layer.part] || '#ff6b8a',
              layer.id === portraitActiveId && !portraitDrawPart,
              `${index + 1} · ${layer.part === 'skin' ? '脸部' : layer.part === 'eye' ? '眼部' : '唇部'}`
            )
          })
          if (portraitDraft) {
            drawBox(portraitDraft, partColor[portraitDrawPart || 'skin'] || '#ff6b8a', true, '新区域')
          }
        }
      }
      try {
        const fast = renderEditedCached(
          fastCacheRef.current,
          activeImage,
          previewEdit,
          EDIT_FAST_EDGE,
          activeRef,
          `f|${activeId}|${activeFile?.filePath ?? ''}|${refState}|${refVersion}`
        )
        paint(fast)
        cellRects.current = []
        watermarkRects.current = []
        setError('')
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
        return
      }
      // 拖动中先用低分辨率预览保证跟手，停手后再补全到 EDIT_PREVIEW_EDGE
      const timer = window.setTimeout(() => {
        try {
          const rendered = renderEditedCached(
            editCacheRef.current,
            activeImage,
            previewEdit,
            EDIT_PREVIEW_EDGE,
            activeRef,
            `p|${activeId}|${activeFile?.filePath ?? ''}|${refState}|${refVersion}`
          )
          paint(rendered)
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
        }
      }, 160)
      return () => window.clearTimeout(timer)
    }
    try {
      const composed = compose(null)
      if (!composed) return
      preview.width = composed.canvas.width
      preview.height = composed.canvas.height
      const context = preview.getContext('2d')
      if (!context) return
      context.drawImage(composed.canvas, 0, 0)
      const selectedRect = enabled.template
        ? undefined
        : composed.cells.find((cell) => cell.id === selectedId)
      if (selectedRect) {
        const line = Math.max(4, Math.round(preview.width / 260))
        context.lineWidth = line * 2
        context.strokeStyle = 'rgba(0,0,0,.32)'
        context.strokeRect(selectedRect.x, selectedRect.y, selectedRect.w, selectedRect.h)
        context.lineWidth = line
        context.strokeStyle = '#ffffff'
        context.strokeRect(selectedRect.x, selectedRect.y, selectedRect.w, selectedRect.h)
      }
      cellRects.current = composed.cells
      watermarkRects.current = composed.wmRects
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [
    compose,
    loading,
    selectedId,
    enabled.template,
    isVideo,
    images,
    videoTemplateId,
    videoAssetsVersion,
    step,
    editTab,
    activeId,
    activeImage,
    activeFile,
    activeEdit,
    activeRef,
    refVersion,
    maskTool,
    maskBrush,
    activeLocalId,
    healBefore,
    draft,
    portraitActiveId,
    portraitDrawPart,
    portraitDraft
  ])

  function prepareExportCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
    if (exportOutput) {
      const background = exportFormat === 'jpeg' ? '#ffffff' : null
      return fitCanvas(source, exportOutput, background)
    }
    const longest = Math.max(source.width, source.height)
    let canvas = source
    if (exportMaxEdge > 0 && longest > exportMaxEdge) {
      const scale = exportMaxEdge / longest
      const scaled = document.createElement('canvas')
      scaled.width = Math.max(1, Math.round(source.width * scale))
      scaled.height = Math.max(1, Math.round(source.height * scale))
      const context = scaled.getContext('2d')
      if (!context) throw new Error('画布不可用')
      context.imageSmoothingEnabled = true
      context.imageSmoothingQuality = 'high'
      if (exportFormat === 'jpeg') {
        context.fillStyle = '#ffffff'
        context.fillRect(0, 0, scaled.width, scaled.height)
      }
      context.drawImage(source, 0, 0, scaled.width, scaled.height)
      canvas = scaled
    } else if (exportFormat === 'jpeg') {
      const flat = document.createElement('canvas')
      flat.width = source.width
      flat.height = source.height
      const context = flat.getContext('2d')
      if (!context) throw new Error('画布不可用')
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, flat.width, flat.height)
      context.drawImage(source, 0, 0)
      canvas = flat
    }
    return canvas
  }

  useEffect(() => {
    if (!exportDialog) {
      setExportEstimate(null)
      return
    }
    const timer = window.setTimeout(() => {
      try {
        const composed = compose(null)
        if (!composed) return
        const canvas = prepareExportCanvas(composed.canvas)
        const mime = exportFormat === 'png' ? 'image/png' : exportFormat === 'webp' ? 'image/webp' : 'image/jpeg'
        const url = canvas.toDataURL(mime, exportQuality / 100)
        const base64 = url.slice(url.indexOf(',') + 1)
        setExportEstimate({
          width: canvas.width,
          height: canvas.height,
          bytes: Math.floor((base64.length * 3) / 4)
        })
      } catch {
        setExportEstimate(null)
      }
    }, 120)
    return () => window.clearTimeout(timer)
  }, [exportDialog, exportFormat, exportQuality, exportOutput, exportMaxEdge, compose])

  const save = async (): Promise<void> => {
    if (busy || loading) return
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const composed = compose(null)
      if (!composed) return
      if (exportTiles && canTile) {
        const picked = (await ctx.invoke('import:pick-directory')) as { path?: string | null }
        const dir = picked?.path
        if (!dir) return
        const source = composed.canvas
        const square = Math.min(source.width, source.height)
        const cell = Math.max(1, Math.floor(square / 3))
        const sx = Math.floor((source.width - cell * 3) / 2)
        const sy = Math.floor((source.height - cell * 3) / 2)
        const base = timestampName()
        const ext = EXPORT_EXT[exportFormat]
        const mime = EXPORT_MIME[exportFormat]
        for (let i = 0; i < 9; i++) {
          const col = i % 3
          const row = Math.floor(i / 3)
          const tile = document.createElement('canvas')
          tile.width = cell
          tile.height = cell
          const tctx = tile.getContext('2d')
          if (!tctx) throw new Error('画布不可用')
          if (exportFormat === 'jpeg') {
            tctx.fillStyle = '#ffffff'
            tctx.fillRect(0, 0, cell, cell)
          }
          tctx.drawImage(source, sx + col * cell, sy + row * cell, cell, cell, 0, 0, cell, cell)
          const dataUrl =
            exportFormat === 'png'
              ? tile.toDataURL('image/png')
              : tile.toDataURL(mime, exportQuality / 100)
          const result = (await ctx.invoke('media:save-image', {
            suggestedName: `${base}-${i + 1}.${ext}`,
            mimeType: mime,
            dataBase64: dataUrl.slice(dataUrl.indexOf(',') + 1),
            targetDir: dir
          })) as { cancelled: boolean }
          if (result.cancelled) return
          setStatus(`正在保存九宫格 ${i + 1} / 9`)
        }
        setStatus(`已保存 9 张九宫格切图到 ${dir}`)
        return
      }
      const canvas = prepareExportCanvas(composed.canvas)
      const result = await exportPng(
        canvas,
        ctx,
        `${timestampName()}.${EXPORT_EXT[exportFormat]}`,
        undefined,
        exportFormat,
        exportQuality
      )
      if (!result.cancelled) setStatus(result.path ?? '已保存')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const exportVideo = async (): Promise<void> => {
    if (busy || loading || !first) return
    if (ffmpeg?.state !== 'ready') {
      setFfmpegPrompt(true)
      void ctx
        .invoke('tools:ffmpeg:status')
        .then((status) => setFfmpeg(status as FfmpegStatus))
        .catch(() => {})
      return
    }
    const video = videoElRef.current
    const image = images[0]
    // 海报图可能因主窗口被遮挡而截取失败，优先用播放器自身的画面尺寸
    const width = video?.videoWidth || (image ? sourceWidth(image) : 0)
    const height = video?.videoHeight || (image ? sourceHeight(image) : 0)
    if (!width || !height) {
      setError('视频画面尚未加载完成，请稍后再试')
      return
    }
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await videoAssetsReady()
      const overlay = document.createElement('canvas')
      overlay.width = width
      overlay.height = height
      const context = overlay.getContext('2d')
      if (!context) throw new Error('画布不可用')
      videoTemplateById(videoTemplateId).render(context, width, height)
      renderVideoStyle(context, videoStyle, width, height, first.createdAt)
      const dataUrl = overlay.toDataURL('image/png')
      const startMs = Math.max(0, Math.round(trimStartSec * 1000))
      const endMs = trimEndSec > 0 ? Math.round(trimEndSec * 1000) : undefined
      if (endMs !== undefined && endMs <= startMs) throw new Error('结束时间必须大于开始时间')
      setStatus('正在合成视频，请稍候…')
      const result = (await ctx.invoke('media:render-video', {
        id: first.id,
        overlayBase64: dataUrl.slice(dataUrl.indexOf(',') + 1),
        width,
        height,
        suggestedName: `${timestampName()}.mp4`,
        ...(startMs > 0 ? { startMs } : {}),
        ...(endMs !== undefined ? { endMs } : {}),
        ...(videoOutputHeight ? { outputHeight: videoOutputHeight } : {}),
        crf: videoCrf,
        audio: videoAudio
      })) as { cancelled: boolean; path?: string; message?: string }
      if (result.cancelled) {
        setStatus('')
        return
      }
      if (result.message) throw new Error(result.message)
      setStatus(result.path ?? '已导出视频')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const saveRef = useRef<() => Promise<void>>(save)
  saveRef.current = isVideo ? exportVideo : save

  useEffect(() => {
    if (!isVideo) return
    let cancelled = false
    const load = async (): Promise<void> => {
      try {
        const status = (await ctx.invoke('tools:ffmpeg:status')) as FfmpegStatus
        if (!cancelled) setFfmpeg(status)
      } catch {
        if (!cancelled) {
          setFfmpeg({ state: 'error', path: null, progress: 0, message: '无法读取 FFmpeg 状态' })
        }
      }
    }
    void load()
    const timer = window.setInterval(() => void load(), 1500)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [ctx, isVideo])

  const installFfmpeg = async (): Promise<void> => {
    setError('')
    try {
      await ctx.invoke('tools:ffmpeg:install')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  useEffect(() => {
    if (!isVideo) return
    let cancelled = false
    void videoAssetsReady().then(() => {
      if (!cancelled) setVideoAssetsVersion((value) => value + 1)
    })
    return () => {
      cancelled = true
    }
  }, [isVideo])

  useEffect(() => {
    if (!isVideo || !first || loading) return
    // 视频元素放进预览所在文档：主窗口被工坊窗口完全遮挡时，主文档里的静音视频会被挂起，播控随之失效
    const doc = canvasRef.current?.ownerDocument ?? document
    const video = doc.createElement('video')
    video.src = MSM_HOST.sdk.photoUrl(first.filePath)
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    video.loop = videoLoop
    videoElRef.current = video
    const onMeta = (): void => {
      setVideoDuration(Number.isFinite(video.duration) ? video.duration : 0)
      setVideoTime(video.currentTime)
    }
    const onTime = (): void => setVideoTime(video.currentTime)
    const onPlay = (): void => setVideoPlaying(true)
    const onPause = (): void => setVideoPlaying(false)
    video.addEventListener('loadedmetadata', onMeta)
    video.addEventListener('timeupdate', onTime)
    video.addEventListener('play', onPlay)
    video.addEventListener('pause', onPause)
    void video.play().catch(() => {
      /* 自动播放被拦截时保留播控按钮 */
    })
    return () => {
      video.pause()
      video.removeEventListener('loadedmetadata', onMeta)
      video.removeEventListener('timeupdate', onTime)
      video.removeEventListener('play', onPlay)
      video.removeEventListener('pause', onPause)
      video.removeAttribute('src')
      video.load()
      videoElRef.current = null
    }
    // videoLoop 单独同步，避免重建播放器
  }, [isVideo, first?.id, loading])

  useEffect(() => {
    if (videoElRef.current) videoElRef.current.loop = videoLoop
  }, [videoLoop])

  const togglePlay = (): void => {
    const video = videoElRef.current
    if (!video) return
    if (video.paused) void video.play().catch(() => {})
    else video.pause()
  }

  const seekVideo = (value: number): void => {
    const video = videoElRef.current
    if (!video) return
    video.currentTime = value
    setVideoTime(value)
  }

  const updateAdjust = (id: number, patch: Partial<ImageAdjustment>): void => {
    setAdjustments((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? { zoom: 1, dx: 0, dy: 0 }), ...patch }
    }))
  }

  const changeZoom = (zoom: number): void => {
    if (activeId === null) return
    const rect = cellRects.current.find((cell) => cell.id === activeId)
    const index = usedFiles.findIndex((file) => file.id === activeId)
    const image = index >= 0 ? editedAt(index) : undefined
    const adjust = adjustments[activeId] ?? { zoom: 1, dx: 0, dy: 0 }
    if (!rect || !image) {
      updateAdjust(activeId, { zoom })
      return
    }
    const limit = coverOffsetLimit(image, rect.w, rect.h, zoom)
    updateAdjust(activeId, {
      zoom,
      dx: clamp(adjust.dx, -limit.x, limit.x),
      dy: clamp(adjust.dy, -limit.y, limit.y)
    })
  }

  const rotateSelected = (degrees: number): void => {
    if (activeId === null) return
    const current = adjustments[activeId]?.rotation ?? 0
    updateAdjust(activeId, { rotation: normalizeAngle(current + degrees) })
  }

  const toggleMirror = (): void => {
    if (activeId === null) return
    updateAdjust(activeId, { flipX: !adjustments[activeId]?.flipX })
  }

  const moveSelected = (dir: -1 | 1): void => {
    if (activeId === null) return
    const index = files.findIndex((file) => file.id === activeId)
    const target = index + dir
    if (index < 0 || target < 0 || target >= files.length) return
    const next = [...files]
    const moved = next[index]
    const displaced = next[target]
    if (!moved || !displaced) return
    next[index] = displaced
    next[target] = moved
    onChange(next)
  }

  const resetSelected = (): void => {
    if (activeId === null) return
    setAdjustments((prev) => {
      const next = { ...prev }
      delete next[activeId]
      return next
    })
  }

  const patchActiveEdit = (patch: Partial<PhotoEdit>): void => {
    if (activeId === null) return
    setEdits((prev) => patchEdit(prev, activeId, patch))
  }

  const resetActiveEdit = (): void => {
    if (activeId === null) return
    setEdits((prev) => {
      const next = { ...prev }
      delete next[activeId]
      return next
    })
  }

  const runSegmentSubject = async (): Promise<{ matte: string; size: number } | null> => {
    if (activeId === null || !activeImage || aiBusyRef.current) return null
    aiBusyRef.current = true
    setAiBusy(true)
    setAiError('')
    try {
      const geometry = renderEdited(activeImage, activeEdit, 1024, { geometryOnly: true })
      return await segmentSubject(ctx, geometry)
    } catch (err) {
      setAiError(err instanceof Error ? err.message : String(err))
      return null
    } finally {
      aiBusyRef.current = false
      setAiBusy(false)
    }
  }

  const runHeal = async (): Promise<boolean> => {
    if (activeId === null || !activeImage || aiBusyRef.current) return false
    const edit = editFor(edits, activeId)
    const strokes = edit.healStrokes ?? []
    if (!strokes.length) return false
    aiBusyRef.current = true
    setAiBusy(true)
    setAiError('')
    try {
      if (edit.erasures.length >= 64) throw new Error('一张图片最多保留 64 次消除操作')
      const healed = edit.erasures.length
        ? renderEdited(activeImage, { ...DEFAULT_EDIT, erasures: edit.erasures }, 0, { geometryOnly: true })
        : activeImage
      const sw = sourceWidth(healed)
      const sh = sourceHeight(healed)
      const maskScale = Math.min(1, 2048 / Math.max(sw, sh))
      const mw = Math.max(1, Math.round(sw * maskScale))
      const mh = Math.max(1, Math.round(sh * maskScale))
      const alpha = rasterBrushMask(strokes, { rotate: 0, flipX: false, flipY: false, crop: null }, mw, mh)
      let minX = mw
      let minY = mh
      let maxX = -1
      let maxY = -1
      for (let y = 0; y < mh; y++) {
        for (let x = 0; x < mw; x++) {
          if (alpha[y * mw + x] <= 32) continue
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
      }
      if (maxX < 0) throw new Error('选区太小，请扩大画笔')
      const bw = maxX - minX + 1
      const bh = maxY - minY + 1
      const pad = Math.max(Math.round(128 * maskScale), Math.round(Math.max(bw, bh) * 0.15))
      const ax0 = Math.max(0, minX - pad)
      const ay0 = Math.max(0, minY - pad)
      const ax1 = Math.min(mw, maxX + 1 + pad)
      const ay1 = Math.min(mh, maxY + 1 + pad)
      const areaW = ax1 - ax0
      const areaH = ay1 - ay0
      if (areaW < 4 || areaH < 4) throw new Error('选区太小，请扩大画笔')
      const inputScale = Math.min(1, 512 / Math.max(areaW, areaH))
      const iw = Math.max(8, Math.round(areaW * inputScale))
      const ih = Math.max(8, Math.round(areaH * inputScale))
      const canvas = document.createElement('canvas')
      canvas.width = iw
      canvas.height = ih
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('画布不可用')
      context.drawImage(
        healed,
        ax0 / maskScale,
        ay0 / maskScale,
        areaW / maskScale,
        areaH / maskScale,
        0,
        0,
        iw,
        ih
      )
      const pixels = context.getImageData(0, 0, iw, ih).data
      const sizeRatio = (Math.min(mw, mh) / Math.min(iw, ih)) * (iw / areaW)
      const shifted: MaskStroke[] = strokes.map((stroke) => {
        const points: number[] = []
        for (let i = 0; i + 1 < stroke.points.length; i += 2) {
          points.push((stroke.points[i] * mw - ax0) / areaW, (stroke.points[i + 1] * mh - ay0) / areaH)
        }
        return { ...stroke, size: stroke.size * sizeRatio, points }
      })
      const mask = rasterBrushMask(shifted, { rotate: 0, flipX: false, flipY: false, crop: null }, iw, ih)
      const result = await inpaintRegion(ctx, pixels, mask, iw, ih)
      const px0 = Math.max(0, Math.floor(((minX - ax0) * iw) / areaW))
      const py0 = Math.max(0, Math.floor(((minY - ay0) * ih) / areaH))
      const px1 = Math.min(iw, Math.ceil(((maxX + 1 - ax0) * iw) / areaW))
      const py1 = Math.min(ih, Math.ceil(((maxY + 1 - ay0) * ih) / areaH))
      const pw = px1 - px0
      const ph = py1 - py0
      if (pw < 1 || ph < 1) throw new Error('选区太小，请扩大画笔')
      const totalBytes =
        edit.erasures.reduce((sum, item) => sum + Math.floor((item.rgba.length * 3) / 4), 0) + pw * ph * 4
      if (totalBytes > 96 * 1024 * 1024) throw new Error('消除范围太大，请先导出副本再继续调整')
      const patchCanvas = document.createElement('canvas')
      patchCanvas.width = iw
      patchCanvas.height = ih
      const patchCtx = patchCanvas.getContext('2d', { willReadFrequently: true })
      if (!patchCtx) throw new Error('画布不可用')
      const full = new ImageData(iw, ih)
      for (let i = 0, j = 0; i < iw * ih; i++, j += 3) {
        const k = i * 4
        full.data[k] = result[j]
        full.data[k + 1] = result[j + 1]
        full.data[k + 2] = result[j + 2]
        full.data[k + 3] = mask[i]
      }
      patchCtx.putImageData(full, 0, 0)
      const patchData = patchCtx.getImageData(px0, py0, pw, ph).data
      const patch: HealPatch = {
        x: Math.round((ax0 + (px0 / iw) * areaW) / maskScale),
        y: Math.round((ay0 + (py0 / ih) * areaH) / maskScale),
        w: Math.max(1, Math.round((pw / iw) * (areaW / maskScale))),
        h: Math.max(1, Math.round((ph / ih) * (areaH / maskScale))),
        pw,
        ph,
        rgba: encodeBase64(new Uint8Array(patchData.buffer, patchData.byteOffset, patchData.byteLength))
      }
      patchActiveEdit({ erasures: [...edit.erasures, patch], healStrokes: [] })
      setHealBefore(false)
      return true
    } catch (err) {
      setAiError(err instanceof Error ? err.message : String(err))
      return false
    } finally {
      aiBusyRef.current = false
      setAiBusy(false)
    }
  }

  const removeFile = (id: number): void => {
    if (files.length <= 1) return
    if (selectedId === id) setSelectedId(null)
    onChange(files.filter((file) => file.id !== id))
  }

  const removeSelected = (): void => {
    if (activeId === null) return
    removeFile(activeId)
  }

  const canvasPoint = (event: ReactPointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const canvas = event.currentTarget
    const rect = canvas.getBoundingClientRect()
    return {
      x: (event.clientX - rect.left) * (canvas.width / rect.width),
      y: (event.clientY - rect.top) * (canvas.height / rect.height)
    }
  }

  const drawBrushSegment = (
    canvas: HTMLCanvasElement,
    from: [number, number],
    to: [number, number],
    radius: number,
    erase: boolean
  ): void => {
    const context = canvas.getContext('2d')
    if (!context) return
    context.save()
    context.lineCap = 'round'
    context.lineJoin = 'round'
    context.lineWidth = Math.max(1, radius * 2)
    context.strokeStyle = erase ? 'rgba(255,255,255,.55)' : 'rgba(255,56,98,.45)'
    context.beginPath()
    context.moveTo(from[0], from[1])
    context.lineTo(to[0], to[1])
    context.stroke()
    context.restore()
  }

  const handleEditPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (activeId === null || !activeImage) return
    const canvas = event.currentTarget
    if (editTab !== 'crop' && maskTool) {
      const point = canvasPoint(event)
      const nx = clamp01(point.x / Math.max(1, canvas.width))
      const ny = clamp01(point.y / Math.max(1, canvas.height))
      const editNow = editFor(edits, activeId)
      const [rawX, rawY] = outputToSource(editNow, nx, ny)
      const sx = round4(clamp01(rawX))
      const sy = round4(clamp01(rawY))
      if (maskTool.kind === 'protect') {
        if (editNow.protect.length >= 60) return
        patchActiveEdit({ protect: [...editNow.protect, sx, sy] })
        return
      }
      if (maskTool.kind === 'heal') {
        const stroke: MaskStroke = { points: [sx, sy], size: maskBrush.size, ...(maskBrush.erase ? { erase: true } : {}) }
        patchActiveEdit({ healStrokes: [...(editNow.healStrokes ?? []), stroke] })
        dragRef.current = {
          kind: 'brush',
          id: activeId,
          target: 'heal',
          size: maskBrush.size,
          erase: maskBrush.erase,
          points: [sx, sy],
          last: [point.x, point.y]
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        return
      }
      const layer = editNow.local.find((item) => item.id === activeLocalId)
      if (!layer) return
      if (layer.type === 'brush') {
        const stroke: MaskStroke = { points: [sx, sy], size: maskBrush.size, ...(maskBrush.erase ? { erase: true } : {}) }
        patchActiveEdit({
          local: editNow.local.map((item) => (item.id === layer.id ? { ...item, strokes: [...item.strokes, stroke] } : item))
        })
        dragRef.current = {
          kind: 'brush',
          id: activeId,
          target: 'local',
          layerId: layer.id,
          size: maskBrush.size,
          erase: maskBrush.erase,
          points: [sx, sy],
          last: [point.x, point.y]
        }
        event.currentTarget.setPointerCapture(event.pointerId)
      } else if (layer.type === 'polygon') {
        const next = [...(layer.points ?? []), sx, sy]
        if (next.length > 40000) return
        patchActiveEdit({
          local: editNow.local.map((item) => (item.id === layer.id ? { ...item, points: next } : item))
        })
      } else if (layer.type === 'linear' || layer.type === 'radial') {
        dragRef.current = {
          kind: 'line',
          id: activeId,
          layerId: layer.id,
          startX: sx,
          startY: sy,
          startDisp: [point.x, point.y],
          cur: [sx, sy]
        }
        setDraft({ kind: 'line', type: layer.type, x: sx, y: sy, u: sx, v: sy })
        event.currentTarget.setPointerCapture(event.pointerId)
      }
      return
    }
    if (editTab === 'portrait') {
      const point = canvasPoint(event)
      const nx = clamp01(point.x / Math.max(1, canvas.width))
      const ny = clamp01(point.y / Math.max(1, canvas.height))
      const editNow = editFor(edits, activeId)
      const [rawX, rawY] = outputToSource(editNow, nx, ny)
      const sx = round4(clamp01(rawX))
      const sy = round4(clamp01(rawY))
      if (portraitDrawPart) {
        dragRef.current = {
          kind: 'portrait',
          id: activeId,
          mode: 'draw',
          part: portraitDrawPart,
          startX: sx,
          startY: sy
        }
        setPortraitDraft({ x: sx, y: sy, w: 0, h: 0 })
        setDragging(true)
        event.currentTarget.setPointerCapture(event.pointerId)
        return
      }
      const layers = editNow.portraits ?? []
      const outputBox = (layer: PortraitLayer): { x: number; y: number; w: number; h: number } => {
        const [ax, ay] = sourceToOutput(editNow, layer.x, layer.y)
        const [bx, by] = sourceToOutput(editNow, layer.x + layer.w, layer.y + layer.h)
        return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) }
      }
      let handleHit: { layer: PortraitLayer; mode: 'nw' | 'ne' | 'sw' | 'se'; dist: number } | null = null
      let moveHit: PortraitLayer | null = null
      for (let i = layers.length - 1; i >= 0; i--) {
        const layer = layers[i]
        if (layer.hidden) continue
        const box = outputBox(layer)
        const corners: Array<['nw' | 'ne' | 'sw' | 'se', number, number]> = [
          ['nw', box.x, box.y],
          ['ne', box.x + box.w, box.y],
          ['sw', box.x, box.y + box.h],
          ['se', box.x + box.w, box.y + box.h]
        ]
        for (const [mode, hx, hy] of corners) {
          const dist = Math.hypot((nx - hx) * canvas.width, (ny - hy) * canvas.height)
          if (dist <= 22 && (!handleHit || dist < handleHit.dist)) handleHit = { layer, mode, dist }
        }
        if (!moveHit && nx >= box.x && nx <= box.x + box.w && ny >= box.y && ny <= box.y + box.h) {
          moveHit = layer
        }
      }
      const hit = handleHit?.layer ?? moveHit
      if (hit) {
        setPortraitActiveId(hit.id)
        dragRef.current = {
          kind: 'portrait',
          id: activeId,
          mode: handleHit ? handleHit.mode : 'move',
          startX: sx,
          startY: sy,
          startDisp: [nx, ny],
          box: { x: hit.x, y: hit.y, w: hit.w, h: hit.h },
          layerId: hit.id
        }
        setDragging(true)
        event.currentTarget.setPointerCapture(event.pointerId)
      }
      return
    }
    if (editTab !== 'crop') return
    const rect = canvas.getBoundingClientRect()
    const crop = editFor(edits, activeId).crop ?? { x: 0, y: 0, w: 1, h: 1 }
    const cx = event.clientX - rect.left
    const cy = event.clientY - rect.top
    const corners: Array<['nw' | 'ne' | 'sw' | 'se', number, number]> = [
      ['nw', crop.x, crop.y],
      ['ne', crop.x + crop.w, crop.y],
      ['sw', crop.x, crop.y + crop.h],
      ['se', crop.x + crop.w, crop.y + crop.h]
    ]
    let best: { handle: 'nw' | 'ne' | 'sw' | 'se'; distance: number } | null = null
    for (const [handle, nx, ny] of corners) {
      const distance = Math.hypot(cx - nx * rect.width, cy - ny * rect.height)
      if (distance <= 24 && (!best || distance < best.distance)) best = { handle, distance }
    }
    const nx = cx / Math.max(1, rect.width)
    const ny = cy / Math.max(1, rect.height)
    const inside = nx >= crop.x && nx <= crop.x + crop.w && ny >= crop.y && ny <= crop.y + crop.h
    if (!best && !inside) return
    dragRef.current = {
      kind: 'crop',
      id: activeId,
      handle: best ? best.handle : 'move',
      startX: event.clientX,
      startY: event.clientY,
      crop
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (step === 'edit') {
      handleEditPointerDown(event)
      return
    }
    const point = canvasPoint(event)
    // 水印画在模板之上，命中/拖动始终以预览画布为准；模板开启时也允许调整水印
    const watermarkHit = [...watermarkRects.current]
      .reverse()
      .find(
        (rect) =>
          point.x >= rect.x - 8 &&
          point.x <= rect.x + rect.w + 8 &&
          point.y >= rect.y - 8 &&
          point.y <= rect.y + rect.h + 8
      )
    if (watermarkHit) {
      const item = watermarks.find((entry) => entry.id === watermarkHit.id)
      if (item) {
        setActiveWatermarkId(item.id)
        setSelectedId(null)
        setStep('watermark')
        if (item.locked) return
        dragRef.current = {
          kind: 'watermark',
          id: item.id,
          startX: event.clientX,
          startY: event.clientY,
          x: item.x,
          y: item.y
        }
        setDragging(true)
        event.currentTarget.setPointerCapture(event.pointerId)
        return
      }
    }
    const cell = cellRects.current.find(
      (rect) =>
        point.x >= rect.x &&
        point.x <= rect.x + rect.w &&
        point.y >= rect.y &&
        point.y <= rect.y + rect.h
    )
    if (enabled.template) {
      // 模板叠加时图片只做选中，不拖拽，方便回到拼图面板继续调整
      if (cell) {
        setActiveWatermarkId(null)
        setSelectedId(cell.id)
        setStep('collage')
      }
      return
    }
    if (!cell) {
      setSelectedId(null)
      setActiveWatermarkId(null)
      return
    }
    setActiveWatermarkId(null)
    setStep('collage')
    const index = usedFiles.findIndex((file) => file.id === cell.id)
    const image = index >= 0 ? editedAt(index) : undefined
    const adjust = adjustments[cell.id] ?? { zoom: 1, dx: 0, dy: 0 }
    dragRef.current = {
      kind: 'image',
      id: cell.id,
      startX: event.clientX,
      startY: event.clientY,
      dx: adjust.dx,
      dy: adjust.dy,
      limit: image ? coverOffsetLimit(image, cell.w, cell.h, adjust.zoom) : { x: 0, y: 0 }
    }
    setSelectedId(cell.id)
    setDragging(true)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const drag = dragRef.current
    if (!drag) return
    const canvas = event.currentTarget
    const rect = canvas.getBoundingClientRect()
    const ratio = canvas.width / rect.width
    if (drag.kind === 'portrait') {
      const point = canvasPoint(event)
      const nx = clamp01(point.x / Math.max(1, canvas.width))
      const ny = clamp01(point.y / Math.max(1, canvas.height))
      const editNow = editFor(edits, drag.id)
      const [rawX, rawY] = outputToSource(editNow, nx, ny)
      const sx = clamp01(rawX)
      const sy = clamp01(rawY)
      let next: { x: number; y: number; w: number; h: number }
      if (drag.mode === 'draw') {
        next = clampBox({
          x: Math.min(drag.startX, sx),
          y: Math.min(drag.startY, sy),
          w: Math.abs(sx - drag.startX),
          h: Math.abs(sy - drag.startY)
        })
      } else if (drag.box) {
        const start = drag.box
        if (drag.mode === 'move') {
          next = {
            x: clamp(start.x + sx - drag.startX, 0, 1 - start.w),
            y: clamp(start.y + sy - drag.startY, 0, 1 - start.h),
            w: start.w,
            h: start.h
          }
        } else {
          const min = 0.01
          let left = start.x
          let top = start.y
          let right = start.x + start.w
          let bottom = start.y + start.h
          if (drag.mode.includes('w')) left = clamp(sx, 0, right - min)
          if (drag.mode.includes('e')) right = clamp(sx, left + min, 1)
          if (drag.mode.includes('n')) top = clamp(sy, 0, bottom - min)
          if (drag.mode.includes('s')) bottom = clamp(sy, top + min, 1)
          next = clampBox({ x: left, y: top, w: right - left, h: bottom - top })
        }
      } else {
        return
      }
      drag.draft = next
      setPortraitDraft(next)
      return
    }
    if (drag.kind === 'brush') {
      const point = canvasPoint(event)
      const nx = clamp01(point.x / Math.max(1, canvas.width))
      const ny = clamp01(point.y / Math.max(1, canvas.height))
      const editNow = editFor(edits, drag.id)
      const [rawX, rawY] = outputToSource(editNow, nx, ny)
      const sx = round4(clamp01(rawX))
      const sy = round4(clamp01(rawY))
      const prevX = drag.points[drag.points.length - 2]
      const prevY = drag.points[drag.points.length - 1]
      if (Math.hypot(sx - prevX, sy - prevY) < 0.0008) return
      drag.points.push(sx, sy)
      const radius = (clamp(drag.size, 0.1, 100) * referenceSize(editNow, canvas.width, canvas.height)) / 200
      drawBrushSegment(canvas, drag.last, [point.x, point.y], radius, drag.erase)
      drag.last = [point.x, point.y]
      return
    }
    if (drag.kind === 'line') {
      const point = canvasPoint(event)
      const nx = clamp01(point.x / Math.max(1, canvas.width))
      const ny = clamp01(point.y / Math.max(1, canvas.height))
      const editNow = editFor(edits, drag.id)
      const layer = editNow.local.find((item) => item.id === drag.layerId)
      if (!layer || (layer.type !== 'linear' && layer.type !== 'radial')) return
      const [rawX, rawY] = outputToSource(editNow, nx, ny)
      const sx = round4(clamp01(rawX))
      const sy = round4(clamp01(rawY))
      drag.cur = [sx, sy]
      setDraft({ kind: 'line', type: layer.type, x: drag.startX, y: drag.startY, u: sx, v: sy })
      return
    }
    if (drag.kind === 'crop') {
      const dx = (event.clientX - drag.startX) / Math.max(1, rect.width)
      const dy = (event.clientY - drag.startY) / Math.max(1, rect.height)
      const start = drag.crop
      const min = 0.05
      let { x, y, w, h } = start
      if (drag.handle === 'move') {
        x = clamp(start.x + dx, 0, 1 - start.w)
        y = clamp(start.y + dy, 0, 1 - start.h)
      } else {
        let left = start.x
        let top = start.y
        let right = start.x + start.w
        let bottom = start.y + start.h
        if (drag.handle.includes('w')) left = clamp(start.x + dx, 0, right - min)
        if (drag.handle.includes('e')) right = clamp(right + dx, left + min, 1)
        if (drag.handle.includes('n')) top = clamp(start.y + dy, 0, bottom - min)
        if (drag.handle.includes('s')) bottom = clamp(bottom + dy, top + min, 1)
        x = left
        y = top
        w = right - left
        h = bottom - top
      }
      const round = (value: number): number => Math.round(value * 10000) / 10000
      setEdits((prev) =>
        patchEdit(prev, drag.id, { crop: { x: round(x), y: round(y), w: round(w), h: round(h) } })
      )
      return
    }
    if (drag.kind === 'watermark') {
      const x = clamp(drag.x + ((event.clientX - drag.startX) * ratio) / canvas.width, 0.02, 0.98)
      const y = clamp(drag.y + ((event.clientY - drag.startY) * ratio) / canvas.height, 0.02, 0.98)
      setWatermarks((prev) => prev.map((item) => (item.id === drag.id ? { ...item, x, y } : item)))
      return
    }
    const dx = clamp(drag.dx + (event.clientX - drag.startX) * ratio, -drag.limit.x, drag.limit.x)
    const dy = clamp(drag.dy + (event.clientY - drag.startY) * ratio, -drag.limit.y, drag.limit.y)
    updateAdjust(drag.id, { dx, dy })
  }

  const endDrag = (): void => {
    const drag = dragRef.current
    dragRef.current = null
    setDragging(false)
    if (!drag) return
    if (drag.kind === 'brush') {
      const { id, target, layerId, points } = drag
      setEdits((prev) => {
        const current = editFor(prev, id)
        if (target === 'heal') {
          const strokes = current.healStrokes ?? []
          if (!strokes.length) return prev
          return patchEdit(prev, id, {
            healStrokes: strokes.map((stroke, index) =>
              index === strokes.length - 1 ? { ...stroke, points: [...points] } : stroke
            )
          })
        }
        if (!layerId) return prev
        return patchEdit(prev, id, {
          local: current.local.map((item) =>
            item.id === layerId
              ? {
                  ...item,
                  strokes: item.strokes.map((stroke, index) =>
                    index === item.strokes.length - 1 ? { ...stroke, points: [...points] } : stroke
                  )
                }
              : item
          )
        })
      })
      return
    }
    if (drag.kind === 'line') {
      const { id, layerId, startX, startY, cur } = drag
      setDraft(null)
      if (Math.hypot(cur[0] - startX, cur[1] - startY) < 0.004) return
      setEdits((prev) => {
        const current = editFor(prev, id)
        return patchEdit(prev, id, {
          local: current.local.map((item) =>
            item.id === layerId ? { ...item, line: [startX, startY, cur[0], cur[1]] } : item
          )
        })
      })
      return
    }
    if (drag.kind === 'portrait') {
      const draft = drag.draft
      setPortraitDraft(null)
      if (!draft || draft.w < 0.01 || draft.h < 0.01) return
      if (drag.mode === 'draw' && drag.part) {
        setEdits((prev) => {
          const current = editFor(prev, drag.id)
          const layers = current.portraits ?? []
          if (layers.length >= 32) return prev
          const layer = newPortrait(drag.part as PortraitPart, clampBox(draft), layers.length)
          setPortraitActiveId(layer.id)
          return patchEdit(prev, drag.id, { portraits: [...layers, layer] })
        })
      } else {
        setEdits((prev) => {
          const current = editFor(prev, drag.id)
          return patchEdit(prev, drag.id, {
            portraits: (current.portraits ?? []).map((layer) =>
              layer.id === drag.layerId ? { ...layer, ...clampBox(draft) } : layer
            )
          })
        })
      }
      return
    }
  }

  const addWatermark = (): void => {
    if (watermarks.length >= WATERMARK_MAX) return
    const id = watermarkSeq.current++
    setWatermarks((prev) => [
      ...prev,
      {
        id,
        kind: 'text',
        text: '',
        x: 0.94,
        y: 0.94 - prev.length * 0.07,
        rotation: 0,
        scale: 1,
        opacity: 100,
        blend: 'source-over',
        shadow: true,
        color: WATERMARK_COLORS[0] ?? '#ffffff',
        fontFamily: ''
      }
    ])
    setActiveWatermarkId(id)
    setEnabled((prev) => ({ ...prev, watermark: true }))
  }

  const addBrandWatermark = (): void => {
    if (watermarks.length >= WATERMARK_MAX) return
    const id = watermarkSeq.current++
    setWatermarks((prev) => [
      ...prev,
      {
        id,
        kind: 'text',
        text: BRAND_WATERMARK_TEXT,
        x: 0.94,
        y: 0.93,
        rotation: 0,
        scale: 1,
        opacity: 100,
        blend: 'source-over',
        shadow: true,
        color: '#f3d19c',
        fontFamily: ''
      }
    ])
    setActiveWatermarkId(id)
    setEnabled((prev) => ({ ...prev, watermark: true }))
  }

  const addImageWatermark = (file: MediaFile): void => {
    if (watermarks.length >= WATERMARK_MAX) return
    const id = watermarkSeq.current++
    setWatermarks((prev) => [
      ...prev,
      {
        id,
        kind: 'image',
        text: '',
        src: MSM_HOST.sdk.photoUrl(file.filePath),
        label: file.fileName,
        x: 0.94,
        y: 0.94 - prev.length * 0.07,
        rotation: 0,
        scale: 1,
        opacity: 100,
        blend: 'source-over',
        shadow: true,
        color: WATERMARK_COLORS[0] ?? '#ffffff',
        fontFamily: ''
      }
    ])
    setActiveWatermarkId(id)
    setEnabled((prev) => ({ ...prev, watermark: true }))
  }

  const addDecoration = (asset: string): void => {
    if (watermarks.length >= WATERMARK_MAX) return
    const def = decorationById(asset)
    if (!def) return
    const id = watermarkSeq.current++
    setWatermarks((prev) => [
      ...prev,
      {
        id,
        kind: def.kind,
        text: '',
        asset: def.id,
        x: 0.5,
        y: 0.5,
        rotation: 0,
        scale: 1,
        opacity: 100,
        blend: def.kind === 'light' ? 'screen' : 'source-over',
        shadow: false,
        color: def.color,
        fontFamily: ''
      }
    ])
    setActiveWatermarkId(id)
    setEnabled((prev) => ({ ...prev, watermark: true }))
  }

  const duplicateWatermark = (id: number): void => {
    if (watermarks.length >= WATERMARK_MAX) return
    const source = watermarks.find((item) => item.id === id)
    if (!source) return
    const nextId = watermarkSeq.current++
    setWatermarks((prev) => {
      const index = prev.findIndex((item) => item.id === id)
      if (index < 0) return prev
      const copy: WatermarkItem = {
        ...source,
        id: nextId,
        locked: false,
        hidden: false,
        x: source.x > 0.9 ? source.x - 0.04 : source.x + 0.04,
        y: source.y > 0.9 ? source.y - 0.04 : source.y + 0.04
      }
      return [...prev.slice(0, index + 1), copy, ...prev.slice(index + 1)]
    })
    setActiveWatermarkId(nextId)
  }

  const moveWatermark = (id: number, delta: number): void => {
    setWatermarks((prev) => {
      const index = prev.findIndex((item) => item.id === id)
      const target = index + delta
      if (index < 0 || target < 0 || target >= prev.length) return prev
      const next = prev.slice()
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  const updateWatermark = (id: number, patch: Partial<WatermarkItem>): void => {
    setWatermarks((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }

  const removeWatermark = (id: number): void => {
    setWatermarks((prev) => prev.filter((item) => item.id !== id))
    wmImageCache.current.delete(id)
    if (activeWatermarkId === id) setActiveWatermarkId(null)
  }

  useEffect(() => {
    let cancelled = false
    ctx
      .invoke('system:fonts:list')
      .then((result) => {
        if (!cancelled) setFonts((result as { fonts?: string[] }).fonts ?? [])
      })
      .catch(() => {
        /* 枚举失败时仍可只用默认字体 */
      })
    return () => {
      cancelled = true
    }
  }, [ctx])

  const importFonts = async (): Promise<void> => {
    if (fontBusy) return
    setFontBusy(true)
    setFontNotice(null)
    try {
      const result = (await ctx.invoke('system:fonts:install')) as {
        cancelled: boolean
        installed: Array<{ file: string; family: string; path: string }>
        failed: Array<{ file: string; message: string }>
      }
      if (result.cancelled) return
      for (const font of result.installed) {
        try {
          const data = (await ctx.invoke('system:fonts:read', { path: font.path })) as {
            dataBase64: string
          }
          const bytes = Uint8Array.from(atob(data.dataBase64), (char) => char.charCodeAt(0))
          const face = new FontFace(font.family, bytes)
          await face.load()
          document.fonts.add(face)
        } catch {
          // TTC 等合集预览可能失败，系统安装已完成，重启应用后可用
        }
      }
      if (result.installed.length === 0) {
        const firstFailure = result.failed[0]
        setFontNotice({
          ok: false,
          text: firstFailure ? `导入失败：${firstFailure.message}` : '没有导入字体'
        })
        return
      }
      const families = result.installed.map((font) => font.family)
      setFonts((prev) =>
        [...new Set([...families, ...prev])].sort((a, b) =>
          a.localeCompare(b, 'zh-Hans-CN', { sensitivity: 'base' })
        )
      )
      const firstFamily = families[0]
      if (firstFamily) {
        setWatermarks((prev) =>
          prev.map((item) =>
            item.id === (activeWatermarkId ?? prev[0]?.id) ? { ...item, fontFamily: firstFamily } : item
          )
        )
      }
      const failedNote = result.failed.length > 0 ? `，${result.failed.length} 个失败` : ''
      setFontNotice({ ok: true, text: `已安装 ${result.installed.length} 个字体${failedNote}` })
    } catch (err) {
      setFontNotice({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setFontBusy(false)
    }
  }

  useEffect(() => {
    let alive = true
    void loadTemplates(ctx).then((rows) => {
      if (alive) setTemplates(rows)
    }).catch(() => {})
    void loadFavoriteFilters(ctx).then((rows) => {
      if (alive) setFavoriteFilters(rows)
    }).catch(() => {})
    return () => {
      alive = false
    }
  }, [ctx])

  const detectFacesForActive = async (): Promise<void> => {
    if (!activeImage || faceBusy) return
    setFaceBusy(true)
    try {
      setFaces(await detectFaces(activeImage))
      setEditTab('portrait')
    } catch {
      setFaces([])
    } finally {
      setFaceBusy(false)
    }
  }

  const fillCaption = async (fields: CaptionField[]): Promise<string> => {
    const file = activeFile ?? first
    if (!file) return ''
    const exif = exifFor(file.id)
    const photo = decoded[file.id] ?? null
    const parts: string[] = []
    for (const field of fields) {
      if (field === 'date') {
        if (photo?.taken) {
          const clock = formatClock(photo.taken.hour, photo.taken.minute)
          const day = formatDate(file.createdAt).split(' ')[0]
          if (clock) parts.push(day ? `${day} ${clock}` : clock)
        } else if (exif?.takenAt) {
          parts.push(formatDate(exif.takenAt))
        }
      } else if (field === 'place') {
        const place = photo?.place || photo?.city
        if (place) parts.push(place)
        else if (photo?.location) parts.push(`${photo.location.x.toFixed(0)}, ${photo.location.y.toFixed(0)}`)
      } else if (field === 'camera') {
        const items = cameraPartItems(exif, photo).filter(
          (item) => item.available && ['focal', 'zoom', 'aperture', 'vignette', 'rotation', 'exposure', 'iso'].includes(item.key)
        )
        if (items.length) parts.push(items.map((item) => item.text).join('  '))
      } else if (field === 'device') {
        const device = [exif?.model || exif?.make, exif?.lens].filter(Boolean).join('  ')
        if (device) parts.push(device)
      } else if (field === 'weather') {
        if (photo?.weather != null && String(photo.weather).trim()) parts.push(`天气 ${String(photo.weather).trim()}`)
      } else if (field === 'filter') {
        const item = cameraPartItems(exif, photo).find((entry) => entry.key === 'filter')
        if (item?.available) parts.push(item.text)
      } else if (field === 'light') {
        const item = cameraPartItems(exif, photo).find((entry) => entry.key === 'light')
        if (item?.available) parts.push(item.text)
      }
    }
    return parts.join('  ·  ').slice(0, 160)
  }

  const persistTemplates = (next: LibraryTemplate[]): void => {
    setTemplates(next)
    void saveTemplates(ctx, next).catch(() => {})
  }

  const saveNamedTemplate = (
    kind: 'tone' | 'frame' | 'effects' | 'workbench',
    name: string,
    params: Record<string, unknown>
  ): LibraryTemplate => {
    const item = createTemplate(kind, name, params)
    persistTemplates([item, ...templates])
    return item
  }

  const deleteNamedTemplate = (id: string): void => {
    persistTemplates(templates.filter((item) => item.id !== id))
  }

  const importNamedTemplates = (items: LibraryTemplate[]): void => {
    persistTemplates([...items, ...templates])
  }

  const toggleFavoriteTemplate = (id: string): void => {
    persistTemplates(templates.map((item) => (item.id === id ? { ...item, favorite: !item.favorite } : item)))
  }

  const renameNamedTemplate = (id: string, name: string): void => {
    const title = name.trim().slice(0, 48)
    if (!title) return
    persistTemplates(templates.map((item) => (item.id === id ? { ...item, name: title } : item)))
  }

  const duplicateNamedTemplate = (id: string): void => {
    const source = templates.find((item) => item.id === id)
    if (!source) return
    const copy = createTemplate(source.kind, `${source.name} 副本`, source.params)
    const next = [...templates]
    const index = next.findIndex((item) => item.id === id)
    next.splice(index + 1, 0, copy)
    persistTemplates(next)
  }

  const exportNamedTemplate = (item: LibraryTemplate): void => {
    const blob = new Blob([JSON.stringify(portableTemplate(item), null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${item.name.replace(/[\\/:*?"<>|]/g, '_')}.msm-photostudio.json`
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 2000)
  }

  const workbenchTemplateParams = (): WorkbenchTemplateParams => ({
    layoutId,
    gap,
    padding,
    radius,
    background,
    templateKind: templateKind === 'info' ? 'info' : 'template',
    templateId,
    infoStyle,
    infoTheme,
    show,
    cameraParts: { ...cameraParts },
    watermarks: watermarks.map((item) => ({
      ...item
    })) as Array<Record<string, unknown>>
  })

  const applyWorkbenchTemplate = (params: WorkbenchTemplateParams): void => {
    if (params.layoutId && LAYOUTS.some((item) => item.id === params.layoutId)) {
      setLayoutId(params.layoutId as LayoutId)
    }
    if (typeof params.gap === 'number') setGap(clamp(params.gap, 0, 200))
    if (typeof params.padding === 'number') setPadding(clamp(params.padding, 0, 240))
    if (typeof params.radius === 'number') setRadius(clamp(params.radius, 0, 240))
    if (typeof params.background === 'string' && (BACKGROUNDS.includes(params.background) || params.background === 'transparent')) {
      setBackground(params.background)
    }
    if (params.templateKind === 'template' || params.templateKind === 'info') setTemplateKind(params.templateKind)
    if (typeof params.templateId === 'string' && templateById(params.templateId)) {
      setTemplateId(params.templateId)
      setEnabled((prev) => ({ ...prev, template: true }))
    }
    if (params.infoStyle === 'frame' || params.infoStyle === 'watermark' || params.infoStyle === 'polaroid') {
      setInfoStyle(params.infoStyle)
    }
    if (params.infoTheme === 'light' || params.infoTheme === 'dark') setInfoTheme(params.infoTheme)
    if (params.show) {
      setShow((prev) => ({
        date: params.show?.date ?? prev.date,
        location: params.show?.location ?? prev.location,
        camera: params.show?.camera ?? prev.camera,
        device: params.show?.device ?? prev.device,
        weather: params.show?.weather ?? prev.weather
      }))
    }
    if (params.cameraParts) {
      setCameraParts((prev) => ({ ...prev, ...params.cameraParts }))
    }
    if (Array.isArray(params.watermarks)) {
      const restored = params.watermarks
        .filter((raw) => raw && typeof raw === 'object' && ['text', 'image', 'sticker', 'light'].includes(String((raw as unknown as WatermarkItem).kind)))
        .filter((raw) => (raw as unknown as WatermarkItem).kind !== 'image' || Boolean((raw as unknown as WatermarkItem).src))
        .slice(0, WATERMARK_MAX)
        .map((raw) => ({ ...(raw as unknown as WatermarkItem), id: watermarkSeq.current++, locked: false }))
      setWatermarks(restored)
      setActiveWatermarkId(restored[0]?.id ?? null)
      setEnabled((prev) => ({ ...prev, watermark: restored.length > 0 }))
    }
  }

  const toggleFavoriteFilter = (id: string): void => {
    setFavoriteFilters((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      void saveFavoriteFilters(ctx, next).catch(() => {})
      return next
    })
  }

  const BATCH_FIELDS: Array<[string, string, Array<keyof PhotoEdit>]> = [
    ['tone', '调色与滤镜', ['exposure', 'contrast', 'saturation', 'temperature', 'sharpen', 'denoise', 'preset', 'presetStrength']],
    ['hsl', 'HSL 与曲线', ['hsl', 'curves']],
    ['match', '参考仿色', ['match', 'targetColors', 'matchLight', 'matchSkin']],
    ['crop', '裁切与方向', ['crop', 'rotate', 'flipX', 'flipY']],
    ['frame', '边框与信息卡', ['frame', 'frameWidth', 'frameColor', 'frameOptions', 'outline', 'outlineColor', 'breakout', 'captionFields']],
    ['effects', '特效', ['effects']],
    ['portrait', '人像区域', ['portraits']]
  ]

  const applyBatchSync = (): void => {
    if (activeId === null || batchGroups.length === 0) return
    const source = editFor(edits, activeId)
    const targets = files.filter((file) => file.id !== activeId && file.fileType !== 'video')
    if (!targets.length) {
      setBatchHint('没有其他可同步的图片')
      return
    }
    const undo: Record<number, PhotoEdit> = {}
    setEdits((prev) => {
      const next = { ...prev }
      for (const file of targets) {
        const previous = editFor(prev, file.id)
        undo[file.id] = structuredClone(previous)
        const target: PhotoEdit = { ...previous }
        for (const [key, , fields] of BATCH_FIELDS) {
          if (!batchGroups.includes(key)) continue
          for (const field of fields) {
            ;(target as unknown as Record<string, unknown>)[field] = structuredClone(source[field])
          }
        }
        if (batchGroups.includes('frame')) {
          if (target.frame !== 'none' || target.breakout) target.cutout = false
          if (!target.subject?.matte) target.breakout = false
        }
        next[file.id] = target
      }
      return next
    })
    setBatchUndo(undo)
    setBatchHint(`已同步到 ${targets.length} 张图片的草稿`)
  }

  const undoBatchSync = (): void => {
    if (!batchUndo) return
    setEdits((prev) => {
      const next = { ...prev }
      for (const [id, value] of Object.entries(batchUndo)) next[Number(id)] = value
      return next
    })
    setBatchUndo(null)
    setBatchHint('已撤销上次批量同步')
  }

  const pickTemplate = (id: string): void => {
    setEnabled((prev) => (prev.template ? prev : { ...prev, template: true }))
    setTemplateId(id)
  }

  return (
    <div className="wb-root">
      <div className="wb-head">
        <div className="wb-menu">
          {isVideo ? (
            <StepSegmented items={VIDEO_STEP_ITEMS} value={step} onSelect={setStep} />
          ) : (
            <StepSegmented items={STEP_ITEMS} value={step} onSelect={setStep} />
          )}
        </div>
        <span className="wb-spacer" />
        <button type="button" className="wb-action" onClick={onAddImage}>
          {isVideo ? '添加素材' : '添加图片'}
        </button>
        {step !== 'animation' && step !== 'timeline' && (
          <button
            type="button"
            className="wb-action primary"
            disabled={busy || loading}
            onClick={() => {
              if (isVideo) void saveRef.current()
              else setExportDialog(true)
            }}
          >
            {isVideo ? '导出视频' : '导出'}
          </button>
        )}
      </div>

      {isVideo && step === 'timeline' ? (
        <div className="wb-body">
          <TimelineStudio ctx={ctx} files={files} onAddImage={onAddImage} embedded />
        </div>
      ) : !isVideo && step === 'animation' ? (
        <div className="wb-body">
          <AnimationStudio ctx={ctx} files={files} edits={edits} onAddImage={onAddImage} embedded />
        </div>
      ) : (
      <div className="wb-body">
        <div className="wb-left">
          <div className="wb-settings">
          {!isVideo && step !== 'video' && step !== 'edit' && step !== 'animation' && step !== 'timeline' && (
            <div className="wb-enable">
              <span>启用{stepLabel}</span>
              <button
                type="button"
                role="switch"
                aria-checked={stepEnabled}
                aria-label={`启用${stepLabel}`}
                className={`wb-switch${stepEnabled ? ' on' : ''}`}
                title={`启用/关闭${stepLabel}`}
                onClick={() => {
                  const turningOn = !stepEnabled
                  setEnabled((prev) => ({
                    ...prev,
                    [step as 'collage' | 'watermark' | 'template']: turningOn
                  }))
                  // 开启水印且列表为空时，默认放一个喵星图水印（可手动删除）
                  if (turningOn && step === 'watermark' && watermarks.length === 0) addBrandWatermark()
                }}
              >
                <span />
              </button>
            </div>
          )}
          {step === 'video' && isVideo && (
            <>
              <div className="psc-group">
                <span className="psc-label">视频模板</span>
                {VIDEO_TEMPLATES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`wb-tpl${item.id === videoTemplateId ? ' on' : ''}`}
                    onClick={() => setVideoTemplateId(item.id)}
                  >
                    <span className="wb-tpl-head">
                      <span className="wb-tpl-name">{item.name}</span>
                    </span>
                    <span className="wb-tpl-tag">{item.tagline}</span>
                  </button>
                ))}
              </div>
              <div className="psc-group">
                <span className="psc-label">画面装饰</span>
                <div className="ed-pills">
                  {VIDEO_STYLES.map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`ed-pill${videoStyle === key ? ' on' : ''}`}
                      onClick={() => setVideoStyle(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="psc-group">
                <span className="psc-label">剪辑范围{videoDuration > 0 ? ` · 原片 ${videoDuration.toFixed(1)} 秒` : ''}</span>
                <div className="psc-row psc-numrow">
                  <span className="psc-tag">开始</span>
                  <NumberInput
                    value={trimStartSec}
                    min={0}
                    max={Math.max(0, videoDuration - 0.1)}
                    suffix="s"
                    onChange={setTrimStartSec}
                  />
                  <span className="psc-tag">结束</span>
                  <NumberInput
                    value={trimEndSec > 0 ? trimEndSec : Math.round(videoDuration * 10) / 10}
                    min={Math.min(videoDuration, trimStartSec + 0.1)}
                    max={Math.max(0.1, videoDuration)}
                    suffix="s"
                    onChange={setTrimEndSec}
                  />
                </div>
                <p className="psc-hint">开始/结束时间单位为秒；结束时长为 0 表示截至原片末尾。导出按所选范围重新编码。</p>
              </div>
              <div className="psc-group">
                <span className="psc-label">压缩与输出</span>
                <div className="ed-pills">
                  {(
                    [
                      [0, '跟随原片'],
                      [720, '720p'],
                      [1080, '1080p'],
                      [2160, '4K']
                    ] as Array<[0 | 720 | 1080 | 2160, string]>
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={`ed-pill${videoOutputHeight === value ? ' on' : ''}`}
                      onClick={() => setVideoOutputHeight(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="psc-row psc-numrow">
                  <span className="psc-tag">CRF {videoCrf}</span>
                  <input
                    type="range"
                    min={18}
                    max={35}
                    step={1}
                    value={videoCrf}
                    onChange={(event) => setVideoCrf(Number(event.target.value))}
                  />
                </div>
                <div className="psc-inline">
                  <button
                    type="button"
                    className={`psc-mini${videoAudio ? ' on' : ''}`}
                    onClick={() => setVideoAudio((prev) => !prev)}
                  >
                    {videoAudio ? '保留音轨' : '已静音'}
                  </button>
                </div>
                <p className="psc-hint">输出 MP4（H.264）；4K 仅限制高度到 2160，不会放大小尺寸视频。</p>
              </div>
            </>
          )}

          {step === 'edit' && (
            <>
              <EditPanel
                edit={activeEdit}
                patch={patchActiveEdit}
                reset={resetActiveEdit}
                tab={editTab}
                setTab={setEditTab}
                source={activeImage}
                files={usedFiles}
                activeId={activeId}
                onSelectFile={setSelectedId}
                onRemoveFile={removeFile}
                reference={activeRef}
                referenceLabel={activeRefLabel}
                referenceLoading={activeRefLoading}
                onPickReference={() => setRefPicker(true)}
                onClearReference={() => patchActiveEdit({ referenceId: null })}
                region={region}
                portrait={{
                  activeId: portraitActiveId,
                  drawPart: portraitDrawPart,
                  setActiveId: setPortraitActiveId,
                  setDrawPart: setPortraitDrawPart
                }}
                favoriteFilters={favoriteFilters}
                onToggleFavoriteFilter={toggleFavoriteFilter}
                templates={templates}
                onSaveTemplate={saveNamedTemplate}
                onDeleteTemplate={deleteNamedTemplate}
                onImportTemplates={importNamedTemplates}
                faces={faces}
                faceBusy={faceBusy}
                onDetectFaces={() => void detectFacesForActive()}
                aiBusy={aiBusy}
                aiError={aiError}
                onSegmentSubject={runSegmentSubject}
                onHeal={runHeal}
                onFillCaption={fillCaption}
              />
              {refError && <p className="psc-error">参考图加载失败：{refError}</p>}
              {files.filter((file) => file.fileType !== 'video').length > 1 && (
                <div className="psc-group">
                  <span className="psc-label">批量同步到其他 {files.filter((file) => file.fileType !== 'video').length - 1} 张草稿</span>
                  <div className="ed-pills">
                    {BATCH_FIELDS.map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className={`ed-pill${batchGroups.includes(key) ? ' on' : ''}`}
                        onClick={() =>
                          setBatchGroups((prev) =>
                            prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
                          )
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="ed-row-btns">
                    <button
                      type="button"
                      className="psc-mini"
                      disabled={!batchGroups.length}
                      onClick={applyBatchSync}
                    >
                      写入其他图片草稿
                    </button>
                    {batchUndo && (
                      <button type="button" className="psc-mini" onClick={undoBatchSync}>
                        撤销上次批量同步
                      </button>
                    )}
                  </div>
                  {batchHint && <p className="psc-hint" role="status">{batchHint}</p>}
                  <p className="psc-hint">
                    仅同步勾选项目，保留各张照片的选区、局部调整、消除记录与已有信息卡文字；原图不变。
                  </p>
                </div>
              )}
            </>
          )}

          {step === 'collage' && (
            <>
              {layoutOptions.length > 1 && (
                <div className="psc-group">
                  <span className="psc-label">版式 · {layoutCount} 张图可选</span>
                  <div className="psc-seg">
                    {layoutOptions.map((id) => {
                      const item = LAYOUTS.find((entry) => entry.id === id)
                      if (!item) return null
                      return (
                        <button
                          key={id}
                          type="button"
                          className={id === layoutId ? 'on' : ''}
                          onClick={() => setLayoutId(id)}
                        >
                          {item.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              {usedFiles.length > 0 && (
                <div className="psc-group">
                  <span className="psc-label">选中图片</span>
                  <div className="wb-thumbs">
                    {usedFiles.map((file, index) => (
                      <div className="wb-thumb-wrap" key={file.id}>
                        <button
                          type="button"
                          className={`wb-thumb${activeId === file.id ? ' on' : ''}`}
                          title={file.fileName}
                          onClick={() => setSelectedId(file.id)}
                        >
                          {file.fileType === 'video' ? (
                            <video
                              muted
                              playsInline
                              preload="metadata"
                              src={MSM_HOST.sdk.photoUrl(file.filePath)}
                              onLoadedMetadata={(event) => {
                                event.currentTarget.currentTime = 0.1
                              }}
                            />
                          ) : (
                            <img
                              loading="lazy"
                              alt=""
                              src={MSM_HOST.sdk.thumbnailUrl(file.thumbnailPath ?? file.filePath, 'low')}
                            />
                          )}
                          <span className="wb-thumb-no">{index + 1}</span>
                        </button>
                        {files.length > 1 && (
                          <button
                            type="button"
                            className="wb-thumb-del"
                            aria-label={`移除 ${file.fileName}`}
                            title="移除这张图片"
                            onClick={() => removeFile(file.id)}
                          >
                            <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                              <path d="M6 6l12 12M18 6 6 18" />
                            </svg>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="psc-group">
                <span className="psc-label">
                  {activeId !== null
                    ? `图片 ${usedFiles.findIndex((file) => file.id === activeId) + 1} · 缩放与位置`
                    : '缩放与位置'}
                </span>
                <div className="psc-row psc-numrow">
                  <span className="psc-tag">缩放</span>
                  <NumberInput
                    value={Math.round(((activeId !== null ? adjustments[activeId]?.zoom : 1) ?? 1) * 100)}
                    min={100}
                    max={300}
                    suffix="%"
                    disabled={activeId === null}
                    onChange={(value) => changeZoom(value / 100)}
                  />
                  <input
                    type="range"
                    min={100}
                    max={300}
                    disabled={activeId === null}
                    value={Math.round(((activeId !== null ? adjustments[activeId]?.zoom : 1) ?? 1) * 100)}
                    onChange={(event) => changeZoom(Number(event.target.value) / 100)}
                  />
                </div>
                <div className="psc-row psc-numrow">
                  <span className="psc-tag">旋转</span>
                  <NumberInput
                    value={Math.round(activeRotation)}
                    suffix="°"
                    disabled={activeId === null}
                    onChange={(value) => activeId !== null && updateAdjust(activeId, { rotation: value })}
                  />
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={1}
                    disabled={activeId === null}
                    value={Math.round(activeRotation)}
                    onChange={(event) =>
                      activeId !== null && updateAdjust(activeId, { rotation: Number(event.target.value) })
                    }
                  />
                </div>
                <div className="psc-tools">
                  <button
                    className="psc-mini"
                    type="button"
                    disabled={activeId === null || usedFiles.findIndex((file) => file.id === activeId) <= 0}
                    onClick={() => moveSelected(-1)}
                  >
                    前移
                  </button>
                  <button
                    className="psc-mini"
                    type="button"
                    disabled={
                      activeId === null ||
                      usedFiles.findIndex((file) => file.id === activeId) >= usedFiles.length - 1
                    }
                    onClick={() => moveSelected(1)}
                  >
                    后移
                  </button>
                  <button
                    className="psc-mini"
                    type="button"
                    disabled={activeId === null}
                    onClick={() => rotateSelected(-90)}
                  >
                    左转 90°
                  </button>
                  <button
                    className="psc-mini"
                    type="button"
                    disabled={activeId === null}
                    onClick={() => rotateSelected(90)}
                  >
                    右转 90°
                  </button>
                  <button
                    className={`psc-mini${activeId !== null && adjustments[activeId]?.flipX ? ' on' : ''}`}
                    type="button"
                    disabled={activeId === null}
                    onClick={toggleMirror}
                  >
                    镜像
                  </button>
                  <button
                    className="psc-mini"
                    type="button"
                    disabled={activeId === null}
                    onClick={() => activeId !== null && onReplaceImage(activeId)}
                  >
                    替换
                  </button>
                  <button className="psc-mini" type="button" disabled={activeId === null} onClick={resetSelected}>
                    重置
                  </button>
                  <button
                    className="psc-mini"
                    type="button"
                    disabled={activeId === null || files.length <= 1}
                    onClick={removeSelected}
                  >
                    移除
                  </button>
                </div>
                <p className="psc-hint">
                  {enabled.template
                    ? '模板开启时可在预览中点选图片，关闭模板后可拖动'
                    : selectedId !== null
                      ? '已选中图片：可用预览下方的浮动操作条快速调整'
                      : '点选预览中的图片，会浮出快捷操作条'}
                </p>
              </div>

              <div className="psc-group">
                <span className="psc-label">间距</span>
                <div className="psc-row">
                  <input type="range" min={0} max={32} value={gap} onChange={(event) => setGap(Number(event.target.value))} />
                  <span>{gap}px</span>
                </div>
              </div>
              <div className="psc-group">
                <span className="psc-label">外边距</span>
                <div className="psc-row">
                  <input type="range" min={0} max={80} value={padding} onChange={(event) => setPadding(Number(event.target.value))} />
                  <span>{padding}px</span>
                </div>
              </div>
              <div className="psc-group">
                <span className="psc-label">圆角</span>
                <div className="psc-row">
                  <input type="range" min={0} max={48} value={radius} onChange={(event) => setRadius(Number(event.target.value))} />
                  <span>{radius}px</span>
                </div>
              </div>
              <div className="psc-group">
                <span className="psc-label">背景</span>
                <div className="psc-colors">
                  {BACKGROUNDS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={color}
                      className={`psc-color${color === background ? ' on' : ''}`}
                      style={{
                        background:
                          color === 'transparent'
                            ? 'repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 50% / 10px 10px'
                            : color
                      }}
                      onClick={() => setBackground(color)}
                    />
                  ))}
                </div>
              </div>
            </>
          )}

          {step === 'watermark' && (
            <>
              <div className="psc-group">
                <span className="psc-label">水印与装饰图层 · {watermarks.length} / {WATERMARK_MAX}</span>
                {watermarks.map((item, index) => (
                  <div className={`psc-row${item.id === activeWatermarkId ? ' on' : ''}`} key={item.id} onClick={() => setActiveWatermarkId(item.id)}>
                    {item.kind === 'text' ? (
                      <input
                        className="psc-input psc-watermark-input"
                        maxLength={40}
                        placeholder="例如：@你的昵称"
                        value={item.text}
                        onFocus={() => setActiveWatermarkId(item.id)}
                        onClick={(event) => event.stopPropagation()}
                        onChange={(event) => updateWatermark(item.id, { text: event.target.value })}
                      />
                    ) : (
                      <span className="psc-watermark-label">
                        {index + 1}. {item.kind === 'image' ? item.label || '图片水印' : decorationById(item.asset)?.name || '装饰'}
                      </span>
                    )}
                    <button
                      className="psc-mini"
                      type="button"
                      title={item.hidden ? '显示图层' : '隐藏图层'}
                      onClick={(event) => {
                        event.stopPropagation()
                        updateWatermark(item.id, { hidden: !item.hidden })
                      }}
                    >
                      {item.hidden ? '显' : '隐'}
                    </button>
                    <button
                      className="psc-mini"
                      type="button"
                      title={item.locked ? '解锁图层' : '锁定图层'}
                      onClick={(event) => {
                        event.stopPropagation()
                        updateWatermark(item.id, { locked: !item.locked })
                      }}
                    >
                      {item.locked ? '解' : '锁'}
                    </button>
                    <button
                      className="psc-mini"
                      type="button"
                      title="上移图层"
                      disabled={index === 0 || item.locked}
                      onClick={(event) => {
                        event.stopPropagation()
                        moveWatermark(item.id, -1)
                      }}
                    >
                      ↑
                    </button>
                    <button
                      className="psc-mini"
                      type="button"
                      title="下移图层"
                      disabled={index === watermarks.length - 1 || item.locked}
                      onClick={(event) => {
                        event.stopPropagation()
                        moveWatermark(item.id, 1)
                      }}
                    >
                      ↓
                    </button>
                    <button
                      className="psc-mini psc-watermark-remove"
                      type="button"
                      disabled={item.locked}
                      onClick={(event) => {
                        event.stopPropagation()
                        removeWatermark(item.id)
                      }}
                    >
                      删除
                    </button>
                  </div>
                ))}
                <div className="psc-inline">
                  <button
                    className="psc-mini"
                    type="button"
                    disabled={watermarks.length >= WATERMARK_MAX}
                    onClick={addWatermark}
                  >
                    文字水印
                  </button>
                  <button
                    className="psc-mini"
                    type="button"
                    disabled={watermarks.length >= WATERMARK_MAX}
                    onClick={addBrandWatermark}
                  >
                    喵星图水印
                  </button>
                  <button
                    className="psc-mini"
                    type="button"
                    disabled={watermarks.length >= WATERMARK_MAX}
                    onClick={() => setWmPicker(true)}
                  >
                    图片水印
                  </button>
                </div>
                {watermarks.length >= WATERMARK_MAX && (
                  <p className="psc-hint">最多 {WATERMARK_MAX} 个水印或装饰图层</p>
                )}
              </div>

              <div className="psc-group">
                <div className="psc-seg">
                  <button type="button" className={decorKind === 'sticker' ? 'on' : ''} onClick={() => setDecorKind('sticker')}>贴纸</button>
                  <button type="button" className={decorKind === 'light' ? 'on' : ''} onClick={() => setDecorKind('light')}>光效</button>
                </div>
                <div className="ed-grid3">
                  {DECORATIONS.filter((item) => item.kind === decorKind).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      title={`添加${item.name}`}
                      disabled={watermarks.length >= WATERMARK_MAX}
                      onClick={() => addDecoration(item.id)}
                      style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}
                    >
                      <img
                        alt=""
                        src={decorThumbs[item.id]}
                        style={{
                          width: 36,
                          height: 36,
                          objectFit: 'contain',
                          background: decorKind === 'light' ? '#342e43' : 'transparent',
                          borderRadius: 8
                        }}
                      />
                      <span>{item.name}</span>
                    </button>
                  ))}
                </div>
                <p className="psc-hint">贴纸与光效仅用于照片/拼图，作为独立图层自由摆放，可缩放到 6 倍并更换颜色。</p>
              </div>

              {(() => {
                const active = watermarks.find((item) => item.id === activeWatermarkId) ?? null
                if (!active) {
                  return <p className="psc-hint">开启水印会自动添加一个喵星图水印；也可添加文字、图片水印或贴纸/光效装饰图层。</p>
                }
                const def = active.kind === 'sticker' || active.kind === 'light' ? decorationById(active.asset) : undefined
                const label =
                  active.kind === 'text'
                    ? active.text.trim() || '未命名'
                    : active.kind === 'image'
                      ? active.label || '图片'
                      : def?.name || '装饰'
                return (
                  <div className="psc-group">
                    <span className="psc-label">图层样式 · {label}</span>
                    {active.hidden && <p className="psc-hint">该图层已隐藏，导出与预览都不会显示。</p>}
                    {active.kind === 'text' && (
                      <>
                        <FontSelect
                          value={active.fontFamily}
                          fonts={fonts}
                          onChange={(family) => updateWatermark(active.id, { fontFamily: family })}
                        />
                        <div className="psc-colors">
                          {WATERMARK_COLORS.map((color) => (
                            <button
                              key={color}
                              type="button"
                              aria-label={`水印颜色 ${color}`}
                              className={`psc-color${color.toLowerCase() === active.color.toLowerCase() ? ' on' : ''}`}
                              style={{ background: color }}
                              onClick={() => updateWatermark(active.id, { color })}
                            />
                          ))}
                        </div>
                      </>
                    )}
                    {(active.kind === 'sticker' || active.kind === 'light') && (
                      <div className="ed-color-line">
                        <span>装饰颜色</span>
                        <input
                          type="color"
                          aria-label="装饰颜色"
                          value={active.color || def?.color || '#ffffff'}
                          onChange={(event) => updateWatermark(active.id, { color: event.target.value })}
                        />
                        <button
                          type="button"
                          className="psc-mini"
                          style={{ flex: '0 0 auto' }}
                          onClick={() => updateWatermark(active.id, { color: def?.color || '#ffffff' })}
                        >
                          默认色
                        </button>
                      </div>
                    )}
                    <div className="psc-row psc-numrow">
                      <span className="psc-tag">旋转</span>
                      <NumberInput
                        value={active.rotation}
                        suffix="°"
                        onChange={(value) => updateWatermark(active.id, { rotation: value })}
                      />
                      <input
                        type="range"
                        min={-180}
                        max={180}
                        step={1}
                        value={active.rotation}
                        onChange={(event) => updateWatermark(active.id, { rotation: Number(event.target.value) })}
                      />
                    </div>
                    <div className="psc-row psc-numrow">
                      <span className="psc-tag">缩放</span>
                      <NumberInput
                        value={Math.round(active.scale * 100)}
                        min={20}
                        max={600}
                        suffix="%"
                        onChange={(value) => updateWatermark(active.id, { scale: value / 100 })}
                      />
                      <input
                        type="range"
                        min={20}
                        max={600}
                        step={5}
                        value={Math.round(active.scale * 100)}
                        onChange={(event) => updateWatermark(active.id, { scale: Number(event.target.value) / 100 })}
                      />
                    </div>
                    <div className="psc-row psc-numrow">
                      <span className="psc-tag">不透明</span>
                      <NumberInput
                        value={active.opacity ?? 100}
                        min={0}
                        max={100}
                        suffix="%"
                        onChange={(value) => updateWatermark(active.id, { opacity: value })}
                      />
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={active.opacity ?? 100}
                        onChange={(event) => updateWatermark(active.id, { opacity: Number(event.target.value) })}
                      />
                    </div>
                    <div className="psc-group">
                      <span className="psc-label">混合模式</span>
                      <div className="ed-pills">
                        {BLENDS.map(([value, name]) => (
                          <button
                            key={value}
                            type="button"
                            className={`ed-pill${(active.blend || 'source-over') === value ? ' on' : ''}`}
                            onClick={() => updateWatermark(active.id, { blend: value })}
                          >
                            {name}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="psc-inline">
                      <button
                        type="button"
                        className={`psc-mini${active.shadow ? ' on' : ''}`}
                        onClick={() => updateWatermark(active.id, { shadow: !active.shadow })}
                      >
                        {active.shadow ? '已加阴影' : '添加阴影'}
                      </button>
                      <button
                        type="button"
                        className={`psc-mini${active.locked ? ' on' : ''}`}
                        onClick={() => updateWatermark(active.id, { locked: !active.locked })}
                      >
                        {active.locked ? '已锁定' : '锁定图层'}
                      </button>
                      <button
                        type="button"
                        className="psc-mini"
                        disabled={watermarks.length >= WATERMARK_MAX}
                        onClick={() => duplicateWatermark(active.id)}
                      >
                        复制图层
                      </button>
                    </div>
                    {active.kind === 'text' && (
                      <>
                        <div className="psc-inline">
                          <button className="psc-mini" type="button" disabled={fontBusy} onClick={() => void importFonts()}>
                            {fontBusy ? '导入中…' : '导入字体到系统…'}
                          </button>
                        </div>
                        {fontNotice && (
                          <p className={fontNotice.ok ? 'psc-success' : 'psc-error'}>{fontNotice.text}</p>
                        )}
                      </>
                    )}
                  </div>
                )
              })()}
            </>
          )}

          {step === 'template' && (
            <>
              <div className="psc-group">
                <span className="psc-label">模板类型</span>
                <div className="psc-seg">
                  <button
                    type="button"
                    className={templateKind === 'template' ? 'on' : ''}
                    onClick={() => {
                      setEnabled((prev) => (prev.template ? prev : { ...prev, template: true }))
                      setTemplateKind('template')
                    }}
                  >
                    推荐模板
                  </button>
                  <button
                    type="button"
                    className={templateKind === 'info' ? 'on' : ''}
                    onClick={() => {
                      setEnabled((prev) => (prev.template ? prev : { ...prev, template: true }))
                      setTemplateKind('info')
                    }}
                  >
                    信息卡
                  </button>
                  <button
                    type="button"
                    className={templateKind === 'mine' ? 'on' : ''}
                    onClick={() => {
                      setEnabled((prev) => (prev.template ? prev : { ...prev, template: true }))
                      setTemplateKind('mine')
                    }}
                  >
                    我的模板
                  </button>
                </div>
              </div>

              {templateKind === 'template' && (
                <>
                  <p className="psc-hint">
                    按当前 {photoCount} 张照片与图库元数据（构图、相册、标签、时段、评分）推荐，不做像素识别。
                  </p>
                  <div className="psc-group">
                    {matches.map((match) => (
                      <button
                        key={match.template.id}
                        type="button"
                        className={`wb-tpl${match.template.id === templateId ? ' on' : ''}`}
                        onClick={() => pickTemplate(match.template.id)}
                      >
                        <span className="wb-tpl-head">
                          <span className="wb-tpl-name">{match.template.name}</span>
                          {match.template.group && (
                            <span className="wb-tpl-group">{match.template.group}</span>
                          )}
                        </span>
                        <span className="wb-tpl-tag" title={match.template.tagline}>
                          {match.template.tagline}
                        </span>
                        <span className="wb-tpl-reasons">
                          {match.reasons.map((reason) => (
                            <span key={reason} className="wb-tpl-reason" title={reason}>
                              {reason}
                            </span>
                          ))}
                        </span>
                      </button>
                    ))}
                  </div>
                  {templateById(templateId).slots && templateById(templateId).slots! > 1 && (
                    <p className="psc-hint">
                      「{templateById(templateId).name}」将直接把所选照片的前 {templateById(templateId).slots} 张排进页面；
                      该模板仅在照片数量满足时推荐。
                    </p>
                  )}
                  {activeTemplate.game && activeTemplate.group !== '九宫格' && (
                    <div className="psc-group psc-caption">
                      <span className="psc-label">题字 · {activeTemplate.name}</span>
                      {(
                        [
                          ['title', activeTemplate.group === '套装展示卡' ? '套装名称' : '标题'],
                          ['subtitle', '副标题'],
                          ['date', '拍摄时间'],
                          ['place', '游戏地点']
                        ] as Array<[keyof GameCaption, string]>
                      ).map(([key, label]) => (
                        <label key={key} className="psc-caption-row">
                          <span>{label}</span>
                          <input
                            className="psc-input"
                            type="text"
                            maxLength={64}
                            value={gameText[key] ?? gameDefaults[key] ?? ''}
                            placeholder={key === 'subtitle' ? '选填' : '可手填'}
                            onChange={(event) =>
                              setGameText((prev) => ({ ...prev, [key]: event.target.value }))
                            }
                          />
                        </label>
                      ))}
                      <div className="psc-inline">
                        <button
                          type="button"
                          className="psc-mini"
                          disabled={Object.keys(gameText).length === 0}
                          onClick={() => setGameText({})}
                        >
                          恢复自动填写
                        </button>
                      </div>
                      <p className="psc-hint">自动读取第一张的套装标注、拍摄时间与地点，手填内容会覆盖自动值。</p>
                    </div>
                  )}
                </>
              )}

              {templateKind === 'mine' && (
                <>
                  <div className="psc-group">
                    <span className="psc-label">保存当前拼图 / 信息卡样式</span>
                    <div className="ed-row-btns">
                      <input
                        className="psc-input"
                        style={{ flex: 1, minWidth: 0 }}
                        maxLength={48}
                        placeholder="为当前样式命名"
                        value={myTemplateName}
                        onChange={(event) => setMyTemplateName(event.target.value)}
                      />
                      <button
                        type="button"
                        className="psc-mini"
                        disabled={!myTemplateName.trim()}
                        onClick={() => {
                          const item = saveNamedTemplate('workbench', myTemplateName, workbenchTemplateParams() as unknown as Record<string, unknown>)
                          setMyTemplateName('')
                          setMyMessage(`已保存「${item.name}」`)
                        }}
                      >
                        保存当前
                      </button>
                    </div>
                    <p className="psc-hint">保存当前排版、背景、模板类型、信息卡选项与水印/装饰图层；应用后立即生效，可继续修改。</p>
                  </div>
                  <div className="psc-group">
                    <div className="ed-hist-row">
                      <span className="psc-label">我的模板 · {templates.filter((item) => item.kind === 'workbench').length}</span>
                      <div className="ed-row-btns">
                        <button type="button" className="psc-mini" onClick={() => myFileRef.current?.click()}>
                          导入 JSON
                        </button>
                        <input
                          ref={myFileRef}
                          type="file"
                          accept=".json,application/json"
                          hidden
                          onChange={(event) => {
                            const file = event.target.files?.[0]
                            event.target.value = ''
                            if (!file) return
                            void (async () => {
                              try {
                                const items = parseTemplateText(await file.text())
                                importNamedTemplates(items)
                                setMyMessage(`已导入 ${items.length} 个模板`)
                              } catch (err) {
                                setMyMessage(err instanceof Error ? err.message : String(err))
                              }
                            })()
                          }}
                        />
                      </div>
                    </div>
                    {templates
                      .filter((item) => item.kind === 'workbench')
                      .sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)))
                      .map((item) => (
                        <div key={item.id} className="psc-group" style={{ padding: 8 }}>
                          <button
                            type="button"
                            className="wb-tpl"
                            onClick={() => {
                              applyWorkbenchTemplate(item.params as WorkbenchTemplateParams)
                              setMyMessage(`已应用「${item.name}」`)
                            }}
                          >
                            <span className="wb-tpl-head">
                              <span className="wb-tpl-name">{item.name}</span>
                              {item.favorite && <span className="wb-tpl-group">收藏</span>}
                            </span>
                            <span className="wb-tpl-tag">我的模板 · 点击立即应用</span>
                          </button>
                          <div className="ed-row-btns">
                            <button
                              type="button"
                              className={`psc-mini${item.favorite ? ' on' : ''}`}
                              onClick={() => toggleFavoriteTemplate(item.id)}
                            >
                              {item.favorite ? '已收藏' : '收藏'}
                            </button>
                            <button
                              type="button"
                              className="psc-mini"
                              onClick={() => {
                                setMyRenamingId(item.id)
                                setMyRename(item.name)
                                setMyDeleteConfirm(null)
                              }}
                            >
                              重命名
                            </button>
                            <button type="button" className="psc-mini" onClick={() => duplicateNamedTemplate(item.id)}>
                              复制
                            </button>
                            <button type="button" className="psc-mini" onClick={() => exportNamedTemplate(item)}>
                              导出
                            </button>
                            {myDeleteConfirm === item.id ? (
                              <>
                                <button
                                  type="button"
                                  className="psc-mini"
                                  onClick={() => {
                                    deleteNamedTemplate(item.id)
                                    setMyDeleteConfirm(null)
                                    setMyMessage(`已删除「${item.name}」`)
                                  }}
                                >
                                  确认删除
                                </button>
                                <button type="button" className="psc-mini" onClick={() => setMyDeleteConfirm(null)}>
                                  取消
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="psc-mini"
                                onClick={() => {
                                  setMyDeleteConfirm(item.id)
                                  setMyRenamingId(null)
                                }}
                              >
                                删除
                              </button>
                            )}
                          </div>
                          {myRenamingId === item.id && (
                            <div className="ed-row-btns">
                              <input
                                className="psc-input"
                                style={{ flex: 1, minWidth: 0 }}
                                maxLength={48}
                                value={myRename}
                                autoFocus
                                onChange={(event) => setMyRename(event.target.value)}
                              />
                              <button
                                type="button"
                                className="psc-mini"
                                disabled={!myRename.trim()}
                                onClick={() => {
                                  renameNamedTemplate(item.id, myRename)
                                  setMyRenamingId(null)
                                  setMyMessage(`已重命名为「${myRename.trim()}」`)
                                }}
                              >
                                保存名称
                              </button>
                              <button type="button" className="psc-mini" onClick={() => setMyRenamingId(null)}>
                                取消
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    {templates.filter((item) => item.kind === 'workbench').length === 0 && (
                      <p className="psc-hint">还没有个人模板；调整好拼图/水印/信息卡后点上方「保存当前」。</p>
                    )}
                    {myMessage && (
                      <p className="psc-hint" role="status">
                        {myMessage}
                      </p>
                    )}
                  </div>
                </>
              )}

              {templateKind === 'info' && (
                <>
                  <div className="psc-group">
                    <span className="psc-label">样式</span>
                    <div className="psc-seg">
                      <button type="button" className={infoStyle === 'frame' ? 'on' : ''} onClick={() => setInfoStyle('frame')}>
                        相框卡
                      </button>
                      <button
                        type="button"
                        className={infoStyle === 'watermark' ? 'on' : ''}
                        onClick={() => setInfoStyle('watermark')}
                      >
                        水印图
                      </button>
                      <button
                        type="button"
                        className={infoStyle === 'polaroid' ? 'on' : ''}
                        onClick={() => setInfoStyle('polaroid')}
                      >
                        相纸卡
                      </button>
                    </div>
                  </div>
                  <div className="psc-group">
                    <span className="psc-label">色调</span>
                    <div className="psc-seg">
                      <button type="button" className={infoTheme === 'light' ? 'on' : ''} onClick={() => setInfoTheme('light')}>
                        浅色
                      </button>
                      <button type="button" className={infoTheme === 'dark' ? 'on' : ''} onClick={() => setInfoTheme('dark')}>
                        深色
                      </button>
                    </div>
                  </div>
                  <div className="psc-group">
                    <span className="psc-label">显示内容</span>
                    <div className="psi-checks">
                      <label className="psi-check">
                        <input
                          type="checkbox"
                          checked={show.date}
                          onChange={() => setShow((prev) => ({ ...prev, date: !prev.date }))}
                        />{' '}
                        拍摄时间
                      </label>
                      <label className="psi-check">
                        <input
                          type="checkbox"
                          checked={show.location}
                          onChange={() => setShow((prev) => ({ ...prev, location: !prev.location }))}
                        />{' '}
                        拍摄地点
                      </label>
                      <label className="psi-check">
                        <input
                          type="checkbox"
                          checked={show.camera}
                          onChange={() => setShow((prev) => ({ ...prev, camera: !prev.camera }))}
                        />{' '}
                        相机参数
                      </label>
                      {show.camera && cameraItems.length > 0 && (
                        <div className="psi-sub">
                          {cameraItems.map((item) => (
                            <label className={`psi-check${item.available ? '' : ' disabled'}`} key={item.key}>
                              <input
                                type="checkbox"
                                checked={item.available && cameraParts[item.key]}
                                disabled={!item.available}
                                onChange={() =>
                                  setCameraParts((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                                }
                              />{' '}
                              {item.text}
                            </label>
                          ))}
                        </div>
                      )}
                      <label className="psi-check">
                        <input
                          type="checkbox"
                          checked={show.weather}
                          onChange={() => setShow((prev) => ({ ...prev, weather: !prev.weather }))}
                        />{' '}
                        天气
                      </label>
                      <label className="psi-check">
                        <input
                          type="checkbox"
                          checked={show.device}
                          onChange={() => setShow((prev) => ({ ...prev, device: !prev.device }))}
                        />{' '}
                        设备信息
                      </label>
                    </div>
                  </div>

                  {decoderState === 'missing' && (
                    <div className="psi-notice warn">
                      <strong>未检测到已启用的「Nikki 解码器」插件</strong>
                      <span>拍摄地点、游戏时间与相机参数需要解码器；当前回退 EXIF/文件时间。</span>
                      <button className="psi-mini" type="button" onClick={() => setDecoderCheck((n) => n + 1)}>
                        重新检测
                      </button>
                    </div>
                  )}
                  {decoderState === 'ready' && decodedUsable && decodedFirst && (!decodedFirst.location || !decodedFirst.camera) && (
                    <div className="psi-notice">
                      <strong>这张照片缺少部分游戏数据</strong>
                      <span>
                        解码器读取了这张照片，但其中没有
                        {[decodedFirst.location ? '' : '位置', decodedFirst.camera ? '' : '相机参数（焦距/变焦/光圈）']
                          .filter(Boolean)
                          .join('和')}
                        ，卡片上不会出现对应内容。
                      </span>
                    </div>
                  )}
                  {decoderState === 'ready' && first?.fileType === 'video' && (
                    <div className="psi-notice">
                      <strong>视频封面使用视频帧</strong>
                      <span>工坊会截取视频中的一帧作为画面；视频本身不带拍摄地点与相机参数。</span>
                    </div>
                  )}
                  {decoderState === 'ready' && !decodedUsable && first?.fileType !== 'video' && (
                    <div className="psi-notice">
                      <strong>这张照片没有可解析的游戏数据</strong>
                      <span>
                        {lowQualityCopy
                          ? '这是低质量副本（NikkiPhotos_LowQuality），文件本身不携带游戏数据；同一张照片的高质量版本才能读取拍照参数。'
                          : gameScreenshot
                            ? '这是游戏系统截图（X6Game\\ScreenShot），截图本身不带拍照参数。'
                            : '照片可能被编辑、压缩过，或不在游戏拍照目录。'}
                      </span>
                      <button className="psi-mini" type="button" onClick={() => setDecoderCheck((n) => n + 1)}>
                        重新检测
                      </button>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {enabled.template && (
            <p className="psc-hint">模板已开启：图片仅可点选、不可拖动；水印画在模板之上，可直接拖动到留白处。</p>
          )}
          {error && <p className="psc-error">{error}</p>}
          {status && <p className="psc-success">{status}</p>}
        </div>
      </div>

      <div className="wb-preview">
        {loading ? (
          <span className="psc-hint">正在加载图片…</span>
        ) : (
          <>
            {first && !isVideo && (
              <div className="wb-backdrop" aria-hidden="true">
                <img src={MSM_HOST.sdk.thumbnailUrl(first.filePath, 'high')} alt="" draggable={false} />
              </div>
            )}
            <canvas
              ref={canvasRef}
              className={`wb-canvas${dragging ? ' dragging' : ''}${enabled.template ? ' locked' : ''}${
                step === 'edit' && (editTab === 'crop' || maskTool || (editTab === 'portrait' && (portraitDrawPart || portraitActiveId))) ? ' cropping' : ''
              }`}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            />
            {selectedId !== null && step !== 'edit' && (
              <div className="wb-floatbar">
                <button
                  type="button"
                  title="前移一位"
                  aria-label="前移一位"
                  disabled={activeIndex <= 0}
                  onClick={() => moveSelected(-1)}
                >
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M19 12H5" />
                    <path d="m12 19-7-7 7-7" />
                  </svg>
                </button>
                <button
                  type="button"
                  title="后移一位"
                  aria-label="后移一位"
                  disabled={activeIndex < 0 || activeIndex >= usedFiles.length - 1}
                  onClick={() => moveSelected(1)}
                >
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12h14" />
                    <path d="m12 5 7 7-7 7" />
                  </svg>
                </button>
                <span className="wb-floatbar-sep" />
                <button type="button" title="向左旋转 90°" aria-label="向左旋转 90°" onClick={() => rotateSelected(-90)}>
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="1 4 1 10 7 10" />
                    <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
                  </svg>
                </button>
                <button type="button" title="向右旋转 90°" aria-label="向右旋转 90°" onClick={() => rotateSelected(90)}>
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="23 4 23 10 17 10" />
                    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                  </svg>
                </button>
                <button
                  type="button"
                  title="水平镜像"
                  aria-label="水平镜像"
                  className={activeAdjust?.flipX ? 'on' : ''}
                  onClick={toggleMirror}
                >
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3v18" />
                    <path d="M8 7 3 12l5 5" />
                    <path d="m16 7 5 5-5 5" />
                  </svg>
                </button>
                <span className="wb-floatbar-sep" />
                <button
                  type="button"
                  title="替换这张图片"
                  aria-label="替换这张图片"
                  onClick={() => selectedId !== null && onReplaceImage(selectedId)}
                >
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="5" width="18" height="14" rx="2" />
                    <circle cx="8.5" cy="10" r="1.5" />
                    <path d="m21 15-5-5L5 21" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="wb-floatbar-text"
                  title="重置这张图片的缩放、旋转与镜像"
                  onClick={resetSelected}
                >
                  还原
                </button>
              </div>
            )}
            {isVideo && (
              <div className="wb-video-bar">
                <button
                  type="button"
                  title={videoPlaying ? '暂停' : '播放'}
                  aria-label={videoPlaying ? '暂停' : '播放'}
                  onClick={togglePlay}
                >
                  {videoPlaying ? (
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                      <rect x="6" y="4" width="4" height="16" rx="1" />
                      <rect x="14" y="4" width="4" height="16" rx="1" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                      <path d="M8 5.14v13.72c0 .8.87 1.3 1.56.88l10.54-6.86a1.05 1.05 0 0 0 0-1.76L9.56 4.26A1.03 1.03 0 0 0 8 5.14Z" />
                    </svg>
                  )}
                </button>
                <span className="wb-video-time">
                  {formatTime(videoTime)} / {formatTime(videoDuration)}
                </span>
                <input
                  type="range"
                  className="wb-video-range"
                  min={0}
                  max={Math.max(0.1, videoDuration)}
                  step={0.05}
                  value={Math.min(videoTime, Math.max(0.1, videoDuration))}
                  onChange={(event) => seekVideo(Number(event.target.value))}
                  aria-label="播放进度"
                />
                <button
                  type="button"
                  title="循环播放"
                  aria-label="循环播放"
                  className={videoLoop ? 'on' : ''}
                  onClick={() => setVideoLoop((value) => !value)}
                >
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="m17 2 4 4-4 4" />
                    <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
                    <path d="m7 22-4-4 4-4" />
                    <path d="M21 13v1a4 4 0 0 1-4 4H3" />
                  </svg>
                </button>
              </div>
            )}
          </>
        )}
      </div>
      </div>
      )}

      {exportDialog && !isVideo && (
        <ExportDialog
          format={exportFormat}
          quality={exportQuality}
          maxEdge={exportMaxEdge}
          output={exportOutput}
          estimate={exportEstimate}
          busy={busy || loading}
          tileAvailable={canTile}
          tiles={exportTiles}
          onTiles={setExportTiles}
          onFormat={setExportFormat}
          onQuality={setExportQuality}
          onMaxEdge={setExportMaxEdge}
          onOutput={setExportOutput}
          onClose={() => setExportDialog(false)}
          onConfirm={() => {
            setExportDialog(false)
            void saveRef.current()
          }}
        />
      )}

      {ffmpegPrompt && (
        <div className="wb-modal-mask" role="dialog" aria-modal="true" aria-label="导出视频">
          <div className="wb-modal">
            <div className="wb-modal-head">
              <strong>导出视频需要 FFmpeg</strong>
              <button
                type="button"
                className="wb-modal-close"
                aria-label="关闭"
                onClick={() => setFfmpegPrompt(false)}
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </div>
            {ffmpeg?.state === 'downloading' ? (
              <>
                <p className="wb-modal-text">
                  正在下载 FFmpeg（约 100MB，只下载到用户目录），已完成{' '}
                  {Math.round(ffmpeg.progress)}%。
                </p>
                <div className="wb-progress">
                  <span style={{ width: `${ffmpeg.progress}%` }} />
                </div>
                <div className="wb-modal-actions">
                  <button type="button" className="wb-btn" onClick={() => setFfmpegPrompt(false)}>
                    后台下载
                  </button>
                </div>
              </>
            ) : ffmpeg?.state === 'ready' ? (
              <>
                <p className="wb-modal-text">
                  FFmpeg 已就绪，将把模板逐帧合成进视频并保留原声。
                </p>
                <div className="wb-modal-actions">
                  <button type="button" className="wb-btn" onClick={() => setFfmpegPrompt(false)}>
                    取消
                  </button>
                  <button
                    type="button"
                    className="wb-btn primary"
                    onClick={() => {
                      setFfmpegPrompt(false)
                      void saveRef.current()
                    }}
                  >
                    继续导出
                  </button>
                </div>
              </>
            ) : ffmpeg?.state === 'error' ? (
              <>
                <p className="wb-modal-text">
                  FFmpeg 下载失败：{ffmpeg.message ?? '请检查网络后重试'}
                </p>
                <div className="wb-modal-actions">
                  <button type="button" className="wb-btn" onClick={() => setFfmpegPrompt(false)}>
                    取消
                  </button>
                  <button type="button" className="wb-btn primary" onClick={() => void installFfmpeg()}>
                    重试下载
                  </button>
                </div>
              </>
            ) : ffmpeg === null ? (
              <p className="wb-modal-text">正在检测 FFmpeg…</p>
            ) : (
              <>
                <p className="wb-modal-text">
                  合成视频需要 FFmpeg（约 100MB）。只需下载一次，保存在用户目录，不需要管理员权限。
                </p>
                <div className="wb-modal-actions">
                  <button type="button" className="wb-btn" onClick={() => setFfmpegPrompt(false)}>
                    取消
                  </button>
                  <button type="button" className="wb-btn primary" onClick={() => void installFfmpeg()}>
                    下载 FFmpeg
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {wmPicker && (
        <WatermarkPicker
          ctx={ctx}
          onClose={() => setWmPicker(false)}
          onPick={(file) => {
            setWmPicker(false)
            addImageWatermark(file)
          }}
        />
      )}
      {refPicker && (
        <WatermarkPicker
          ctx={ctx}
          title="选择参考图"
          onClose={() => setRefPicker(false)}
          onPick={(file) => {
            setRefPicker(false)
            setRefFiles((prev) => ({ ...prev, [file.id]: file }))
            setRefLabels((prev) => ({ ...prev, [file.id]: file.fileName }))
            patchActiveEdit({
              referenceId: file.id,
              match: Math.max(55, activeEdit.match)
            })
          }}
        />
      )}
    </div>
  )
}

