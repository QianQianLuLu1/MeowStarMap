import { buildCardData } from './infocard'
import {
  ellipsis,
  sourceHeight,
  sourceWidth,
  type DecodedPhoto,
  type MediaFile,
  type PhotoExif,
  type PhotoSource
} from './shared'

export interface GameTemplateDef {
  id: string
  name: string
  group: string
  slots: number
  tagline: string
}

export const GAME_TEMPLATES: GameTemplateDef[] = [
  { id: 'lookBook', name: '衣橱画册', group: '套装展示卡', slots: 1, tagline: '暖纸画册排版，自动带入套装名与拍摄信息' },
  { id: 'lookPair', name: '双面穿搭', group: '套装展示卡', slots: 2, tagline: '双页并排展示两套穿搭' },
  { id: 'lookDetail', name: '细节图鉴', group: '套装展示卡', slots: 3, tagline: '主图加两格细节，适合记录配饰与纹理' },
  { id: 'heroNight', name: '星夜剪影', group: '角色海报', slots: 1, tagline: '暗底金边竖版海报，底部题字与拍摄地点' },
  { id: 'heroSun', name: '日光来信', group: '角色海报', slots: 1, tagline: '浅色留白竖版海报，顶部标题与细线' },
  { id: 'heroDuet', name: '双生序曲', group: '角色海报', slots: 2, tagline: '上下双幅角色海报，适合双人主题' },
  { id: 'editCover', name: '时尚封面', group: '时尚杂志', slots: 1, tagline: '杂志封面大字标题、条形码与刊号' },
  { id: 'editSpread', name: '人物专访', group: '时尚杂志', slots: 2, tagline: '主图配专访栏，带编号与地点日期' },
  { id: 'editColumn', name: '秀场特辑', group: '时尚杂志', slots: 3, tagline: '三栏秀场排版，上下杂志式标题' },
  { id: 'gridClear', name: '无缝拼贴', group: '九宫格', slots: 9, tagline: '九张方图无缝拼接，可直接发九宫格' },
  { id: 'gridFilm', name: '胶片印样', group: '九宫格', slots: 9, tagline: '九宫格胶片印样，格内带编号与齿孔' },
  { id: 'gridPaper', name: '相纸画廊', group: '九宫格', slots: 9, tagline: '九宫格暖纸相框，带细描边与留白' }
]

export function gameTemplateById(id: string): GameTemplateDef | undefined {
  return GAME_TEMPLATES.find((item) => item.id === id)
}

export interface GameCaption {
  title: string
  subtitle: string
  date: string
  place: string
}

export function gameCaptionDefaults(
  file: MediaFile | null | undefined,
  exif: PhotoExif | null,
  decoded: DecodedPhoto | null
): GameCaption {
  if (!file) return { title: '', subtitle: '', date: '', place: '' }
  const clean = (value: unknown): string =>
    typeof value === 'string' ? value.trim().slice(0, 64) : ''
  const meta = buildCardData(file, exif, decoded, {
    date: true,
    location: true,
    camera: false,
    device: false
  })
  return {
    title: clean(file.outfit),
    subtitle: '',
    date: clean(meta.date),
    place: clean(meta.location)
  }
}

type Boxes = Array<[number, number, number, number]>
type PageDef = [number, string, string, string, Boxes | number]

// Coordinates are in 1000-unit page widths. A grid's gutters sit inside
// the tiles so every individual square has a complete border after slicing.
const PAGES: Record<string, PageDef> = {
  lookBook: [1333, '#fff7e9', '#543e33', '#b88153', [[60, 149, 880, 971]]],
  lookPair: [1250, '#f3ede8', '#442c3f', '#996882', [[42, 193, 451, 880], [507, 193, 451, 880]]],
  lookDetail: [1250, '#182c2c', '#fffbeb', '#d1c188', [[40, 156, 574, 922], [632, 156, 328, 452], [632, 626, 328, 452]]],
  heroNight: [1600, '#121321', '#fffefa', '#f8dba6', [[0, 0, 1000, 1600]]],
  heroSun: [1500, '#e5efeb', '#183e38', '#548277', [[56, 240, 888, 1158]]],
  heroDuet: [1500, '#1d161b', '#fffdf7', '#eabea8', [[0, 0, 1000, 730], [0, 770, 1000, 730]]],
  editCover: [1333, '#251826', '#fffaf1', '#feddb6', [[0, 0, 1000, 1333]]],
  editSpread: [1250, '#fffdf7', '#231a1d', '#b62927', [[40, 216, 562, 975], [626, 216, 334, 482]]],
  editColumn: [1333, '#f9eedf', '#1a2133', '#b9272f', [[36, 278, 302, 833], [349, 278, 302, 833], [662, 278, 302, 833]]],
  gridClear: [1000, '#ffffff', '#ffffff', '#ffffff', 0],
  gridFilm: [1000, '#211f1b', '#ffdeb7', '#ffbc66', 13],
  gridPaper: [1000, '#fffaf1', '#664638', '#c09169', 18]
}

interface GameCell {
  x: number
  y: number
  w: number
  h: number
}

interface GameGrid {
  cells: GameCell[]
  width: number
  height: number
  background: string
  ink: string
  accent: string
  radius: number
}

export function gameGeometry(id: string, edge: number): GameGrid {
  const page = PAGES[id]
  if (!page) throw new Error('未知模板')
  const [height, background, ink, accent, boxes] = page
  const width = Math.round((1000 * edge) / height)
  let cells: GameCell[]
  if (Array.isArray(boxes)) {
    cells = boxes.map(([x, y, w, h]) => ({
      x: (x * width) / 1000,
      y: (y * edge) / height,
      w: (w * width) / 1000,
      h: (h * edge) / height
    }))
  } else {
    const gap = Math.round((boxes * edge) / 1000)
    const at = (n: number): number => Math.round((n * edge) / 3)
    cells = Array.from({ length: 9 }, (_, i) => {
      const col = i % 3
      const row = Math.floor(i / 3)
      return {
        x: at(col) + gap,
        y: at(row) + gap,
        w: at(col + 1) - at(col) - gap * 2,
        h: at(row + 1) - at(row) - gap * 2
      }
    })
  }
  return {
    cells,
    width,
    height: edge,
    background,
    ink,
    accent,
    radius: id === 'lookBook' ? width * 0.018 : 0
  }
}

function drawCell(
  ctx: CanvasRenderingContext2D,
  cell: GameCell,
  radius: number,
  image: PhotoSource
): void {
  const imgW = sourceWidth(image)
  const imgH = sourceHeight(image)
  if (!imgW || !imgH) return
  const scale = Math.max(cell.w / imgW, cell.h / imgH)
  const dw = imgW * scale
  const dh = imgH * scale
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(cell.x, cell.y, cell.w, cell.h, Math.min(cell.w / 2, cell.h / 2, radius))
  ctx.clip()
  ctx.drawImage(image, cell.x + (cell.w - dw) / 2, cell.y + (cell.h - dh) / 2, dw, dh)
  ctx.restore()
}

function finishGameCard(
  ctx: CanvasRenderingContext2D,
  id: string,
  grid: GameGrid,
  caption: GameCaption
): void {
  const page = PAGES[id]
  if (!page) return
  const [H] = page
  const { ink, accent, width } = grid
  const { title, date, place, subtitle } = caption
  const line = [date, place].filter(Boolean).join('   /   ')
  ctx.save()
  ctx.scale(width / 1000, grid.height / H)
  const label = (
    text: string | undefined,
    x: number,
    y: number,
    size: number,
    max = 900,
    align: CanvasTextAlign = 'left',
    color = ink,
    font: 'sans' | 'serif' | 'mono' = 'sans',
    weight = 500
  ): void => {
    if (!text?.trim()) return
    ctx.fillStyle = color
    ctx.textBaseline = 'middle'
    ctx.textAlign = align
    ctx.font =
      `${weight} ${size}px ` +
      (font === 'serif'
        ? 'Georgia, SimSun, serif'
        : font === 'mono'
          ? 'Consolas, monospace'
          : '"Microsoft YaHei", sans-serif')
    ctx.fillText(ellipsis(ctx, text.trim(), max), x, y)
  }
  const rule = (x: number, y: number, w: number, color = accent, h = 1.5): void => {
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
  }
  const fade = (from: number, to: number): void => {
    const gradient = ctx.createLinearGradient(0, from, 0, to)
    gradient.addColorStop(0, '#0c071100')
    gradient.addColorStop(1, '#0c0711e8')
    ctx.fillStyle = gradient
    ctx.fillRect(0, Math.min(from, to), 1000, Math.abs(to - from))
  }
  const barcode = (x: number, y: number, w: number, h: number): void => {
    let offset = 0
    for (let i = 0; offset < w - 6; i++) {
      const bar = 1 + ((i * 7 + i * i * 5) % 6)
      rule(x + offset, y, bar, ink, h)
      offset += bar + 1 + (i % 3)
    }
  }
  switch (id) {
    case 'lookBook':
      label('LOOKBOOK', 60, 84, 56, 580, 'left', ink, 'serif')
      label('WARDROBE   /   01', 938, 86, 23, 350, 'right', accent, 'mono')
      rule(60, 127, 880)
      label(title, 60, 1183, 48, 880, 'left', ink, 'serif', 700)
      label(subtitle, 60, 1235, 26, 880, 'left', accent)
      label(line, 60, 1285, 22, 880)
      break
    case 'lookPair':
      label('TWO LOOKS', 500, 61, 36, 880, 'center', accent, 'serif')
      label(title, 500, 130, 54, 900, 'center', ink, 'serif', 700)
      label('01', 42, 1124, 29, 80, 'left', accent, 'mono')
      label('02', 958, 1124, 29, 80, 'right', accent, 'mono')
      label(subtitle, 500, 1124, 32, 740, 'center')
      rule(42, 1160, 916)
      label(line, 500, 1200, 22, 916, 'center')
      break
    case 'lookDetail':
      label('DETAILS', 40, 84, 72, 600, 'left', ink, 'serif')
      label('STYLE   NOTES', 960, 89, 27, 360, 'right', accent, 'mono')
      label(title, 40, 1139, 47, 590, 'left', ink, 'serif', 700)
      label(subtitle, 960, 1139, 27, 316, 'right', accent)
      label(line, 40, 1204, 24)
      break
    case 'heroNight':
      fade(880, 1600)
      ctx.strokeStyle = accent
      ctx.lineWidth = 1.8
      ctx.strokeRect(39, 39, 922, 1522)
      rule(426, 1198, 148)
      label(title, 500, 1306, 91, 863, 'center', ink, 'serif', 700)
      label(subtitle, 500, 1414, 37, 868, 'center', accent)
      label(line, 500, 1510, 24, 870, 'center')
      break
    case 'heroSun':
      label('01    /    PORTRAIT', 57, 57, 26, 550, 'left', accent, 'mono')
      label(title, 56, 149, 72, 886, 'left', ink, 'serif', 700)
      rule(56, 218, 888)
      label(subtitle, 56, 1448, 30, 390)
      label(line, 944, 1448, 21, 480, 'right', accent)
      break
    case 'heroDuet':
      fade(455, 730)
      fade(1080, 770)
      label(title, 54, 620, 76, 890, 'left', ink, 'serif', 700)
      rule(56, 750, 886)
      label(subtitle, 946, 839, 41, 888, 'right', ink, 'serif')
      label(line, 946, 907, 24, 888, 'right', accent)
      break
    case 'editCover':
      fade(391, 0)
      fade(839, 1333)
      label('MUSE', 500, 139, 255, 917, 'center', ink, 'serif')
      rule(45, 271, 910, ink)
      label(line, 49, 305, 22, 898)
      label(title, 49, 1071, 86, 900, 'left', ink, 'serif', 700)
      label(subtitle, 49, 1165, 38, 890, 'left', accent)
      barcode(820, 1220, 130, 63)
      label('SPECIAL   EDITION', 49, 1263, 25, 680, 'left', ink, 'mono')
      break
    case 'editSpread':
      label('THE  INTERVIEW', 39, 125, 86, 905, 'left', ink, 'serif', 700)
      rule(40, 190, 920, accent, 6)
      label('02', 623, 818, 176, 325, 'left', accent, 'serif')
      label(title, 627, 951, 43, 335, 'left', ink, 'serif', 700)
      label(subtitle, 627, 1029, 29, 330)
      rule(627, 1093, 330, ink)
      label(place, 627, 1126, 22, 330)
      label(date, 627, 1172, 22, 330)
      break
    case 'editColumn':
      label('RUNWAY', 500, 141, 184, 920, 'center', accent, 'serif', 700)
      rule(36, 253, 928, ink, 3)
      label(title, 36, 1171, 50, 590, 'left', ink, 'serif', 700)
      label(subtitle, 964, 1171, 28, 300, 'right')
      rule(36, 1226, 928, ink)
      label(line, 36, 1272, 24, 920)
      break
    case 'gridFilm':
      for (let i = 0; i < 9; i++) {
        const x = ((i % 3) * 1000) / 3
        const y = (Math.floor(i / 3) * 1000) / 3
        label('FRAME   0' + (i + 1), x + 13, y + 6.3, 7, 120, 'left', accent, 'mono')
        for (let n = 0; n < 18; n++) rule(x + 17 + n * 17, y + 324, 8, '#e4dbca', 4.4)
      }
      break
    case 'gridPaper':
      ctx.strokeStyle = accent
      ctx.lineWidth = 0.85
      for (let i = 0; i < 9; i++) {
        const x = ((i % 3) * 1000) / 3
        const y = (Math.floor(i / 3) * 1000) / 3
        ctx.strokeRect(x + 11, y + 11, 311.33, 311.33)
      }
      break
  }
  ctx.restore()
}

export interface GameRenderOptions {
  text?: Partial<GameCaption>
  exif?: PhotoExif | null
  decoded?: DecodedPhoto | null
}

export function renderGameCard(
  images: PhotoSource[],
  templateId: string,
  files: MediaFile[],
  options: GameRenderOptions = {}
): HTMLCanvasElement {
  const def = gameTemplateById(templateId)
  if (!def) throw new Error('未知模板')
  if (images.length < def.slots) throw new Error(`「${def.name}」需要 ${def.slots} 张照片`)
  const edge = 1800
  const grid = gameGeometry(def.id, edge)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, grid.width)
  canvas.height = Math.max(1, grid.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  ctx.imageSmoothingQuality = 'high'
  ctx.fillStyle = grid.background
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  for (let i = 0; i < grid.cells.length; i++) {
    const cell = grid.cells[i]
    const image = images[i]
    if (!cell || !image) continue
    drawCell(ctx, cell, grid.radius, image)
  }
  const defaults = gameCaptionDefaults(files[0], options.exif ?? null, options.decoded ?? null)
  const caption: GameCaption = {
    title: options.text?.title ?? defaults.title,
    subtitle: options.text?.subtitle ?? defaults.subtitle,
    date: options.text?.date ?? defaults.date,
    place: options.text?.place ?? defaults.place
  }
  finishGameCard(ctx, def.id, grid, caption)
  return canvas
}
