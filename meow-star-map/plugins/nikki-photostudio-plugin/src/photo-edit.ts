import { sourceHeight, sourceWidth, type PhotoSource } from './shared'
import { applyEffects, MAX_EFFECTS, type EffectLayer } from './photo-effects'
import {
  blurMask,
  rasterLocalMask,
  rasterMatteMatte,
  rasterPolygonMask,
  sourceToOutput,
  type GeometryBasis,
  type HealPatch,
  type LocalEdits,
  type LocalLayer,
  type MaskStroke
} from './mask'
import { retouchPortraits, type PortraitLayer, type PortraitPlacement } from './portrait'

export type FrameStyle = 'none' | 'solid' | 'glass' | 'card'
export type CaptionField = 'date' | 'place' | 'camera' | 'device' | 'weather' | 'filter' | 'light'

export interface FrameOptions {
  top?: number
  bottom?: number
  left?: number
  right?: number
  radius?: number
  shadow?: number
  gradient?: boolean
  endColor?: string
  align?: 'left' | 'center' | 'right'
  fontSize?: number
}

export const DEFAULT_CAPTION_FIELDS: CaptionField[] = ['date', 'place', 'camera', 'device', 'weather']

export const EDIT_BANDS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'magenta'] as const
export type EditBand = (typeof EDIT_BANDS)[number]
export const EDIT_CHANNELS = ['rgb', 'r', 'g', 'b'] as const
export type CurveChannel = (typeof EDIT_CHANNELS)[number]

export interface EditCrop {
  x: number
  y: number
  w: number
  h: number
}

export interface PhotoEdit {
  exposure: number
  contrast: number
  saturation: number
  temperature: number
  sharpen: number
  denoise: number
  preset: string
  presetStrength: number
  hsl: Partial<Record<EditBand, [number, number, number]>>
  curves: Partial<Record<CurveChannel, Array<[number, number]>>>
  rotate: 0 | 90 | 180 | 270
  flipX: boolean
  flipY: boolean
  crop: EditCrop | null
  match: number
  targetColors: string[]
  referenceId: number | null
  matchLight: boolean
  matchSkin: boolean
  effects: EffectLayer[]
  /** 主体 matte（方形 alpha base64，旧草稿 320、新结果 1024）与生成时几何 */
  subject: { matte: string; basis: GeometryBasis; size?: number } | null
  /** 局部调整选区 */
  local: LocalLayer[]
  /** 调色保护区（源图归一多边形） */
  protect: number[]
  /** 已生成的消除补丁 */
  erasures: HealPatch[]
  /** 待消除的涂抹笔画（源图归一） */
  healStrokes: MaskStroke[]
  /** 人像修饰区域（源图归一坐标） */
  portraits: PortraitLayer[]
  cutout: boolean
  outline: number
  outlineColor: string
  breakout: boolean
  frame: FrameStyle
  frameWidth: number
  frameColor: string
  frameOptions: FrameOptions
  caption: string
  captionFields: CaptionField[]
}

export const DEFAULT_EDIT: PhotoEdit = {
  exposure: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
  sharpen: 0,
  denoise: 0,
  preset: 'none',
  presetStrength: 100,
  hsl: {},
  curves: {},
  rotate: 0,
  flipX: false,
  flipY: false,
  crop: null,
  match: 0,
  targetColors: [],
  referenceId: null,
  matchLight: false,
  matchSkin: true,
  effects: [],
  subject: null,
  local: [],
  protect: [],
  erasures: [],
  healStrokes: [],
  portraits: [],
  cutout: false,
  outline: 0,
  outlineColor: '#ffffff',
  breakout: false,
  frame: 'none',
  frameWidth: 6,
  frameColor: '#ffffff',
  frameOptions: {},
  caption: '',
  captionFields: DEFAULT_CAPTION_FIELDS
}

export function editFor(edits: Record<number, PhotoEdit>, id: number): PhotoEdit {
  return edits[id] ?? DEFAULT_EDIT
}

export function patchEdit(edits: Record<number, PhotoEdit>, id: number, patch: Partial<PhotoEdit>): Record<number, PhotoEdit> {
  return { ...edits, [id]: { ...(edits[id] ?? DEFAULT_EDIT), ...patch } }
}

export function editKey(edit: PhotoEdit): string {
  return JSON.stringify([
    edit.exposure,
    edit.contrast,
    edit.saturation,
    edit.temperature,
    edit.sharpen,
    edit.denoise,
    edit.preset,
    edit.presetStrength,
    edit.hsl,
    edit.curves,
    edit.rotate,
    edit.flipX,
    edit.flipY,
    edit.crop,
    edit.match,
    edit.targetColors,
    edit.referenceId,
    edit.matchLight,
    edit.matchSkin,
    edit.effects,
    edit.subject,
    edit.local,
    edit.protect,
    edit.erasures,
    edit.portraits,
    edit.cutout,
    edit.outline,
    edit.outlineColor,
    edit.breakout,
    edit.frame,
    edit.frameWidth,
    edit.frameColor,
    edit.frameOptions,
    edit.caption,
    edit.captionFields
  ])
}

export function hasImageEdit(edit: PhotoEdit): boolean {
  return editKey(edit) !== editKey(DEFAULT_EDIT)
}

export interface FrameLayout {
  frame: Exclude<FrameStyle, 'none'> | 'none'
  short: number
  top: number
  bottom: number
  left: number
  right: number
  footer: number
  width: number
  height: number
}

export function frameStyleOf(edit?: Pick<PhotoEdit, 'frame' | 'breakout' | 'subject'> | null): Exclude<FrameStyle, 'none'> | 'none' {
  if (!edit) return 'none'
  if (edit.frame === 'solid' || edit.frame === 'card' || edit.frame === 'glass') return edit.frame
  return edit.breakout && edit.subject?.matte ? 'solid' : 'none'
}

export function frameLayoutFor(width: number, height: number, edit?: PhotoEdit | null): FrameLayout {
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  const short = Math.min(w, h)
  const frame = frameStyleOf(edit)
  const widthPct = num(edit?.frameWidth, 0, 30, 6)
  const pad = frame === 'none' ? 0 : Math.round((short * widthPct) / 100)
  const inset = (side: keyof Pick<FrameOptions, 'top' | 'bottom' | 'left' | 'right'>): number => {
    const value = edit?.frameOptions?.[side]
    return frame === 'none' || typeof value !== 'number' || !Number.isFinite(value)
      ? pad
      : Math.round((short * num(value, 0, 40)) / 100)
  }
  const top = inset('top')
  const bottom = inset('bottom')
  const left = inset('left')
  const right = inset('right')
  const footer = frame === 'card' ? Math.round(short * 0.125) : 0
  return { frame, short, top, bottom, left, right, footer, width: w + left + right, height: h + top + bottom + footer }
}

/** 编辑裁切、旋转与画框后的输出尺寸，供拼图/模板推荐判断画幅 */
export function editedDimensions(width: number, height: number, edit?: PhotoEdit): { width: number; height: number } {
  if (!edit) return { width, height }
  const swap = edit.rotate === 90 || edit.rotate === 270
  const ow = swap ? height : width
  const oh = swap ? width : height
  const crop = edit.crop
  const croppedW = crop ? Math.max(1, Math.round(ow * clamp01(crop.w))) : ow
  const croppedH = crop ? Math.max(1, Math.round(oh * clamp01(crop.h))) : oh
  const layout = frameLayoutFor(croppedW, croppedH, edit)
  return { width: layout.width, height: layout.height }
}

export function hasPortraitEdit(layers: PortraitLayer[]): boolean {
  return layers.some((layer) => {
    if (layer.hidden) return false
    return Object.entries(layer).some(
      ([key, value]) =>
        !['id', 'part', 'x', 'y', 'w', 'h', 'hidden', 'color'].includes(key) &&
        typeof value === 'number' &&
        value !== (key === 'detail' ? 50 : 0)
    )
  })
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))
const clampValue = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))
const num = (value: unknown, min: number, max: number, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback

/* ------------------------------ 滤镜数据 ------------------------------ */

export const EDIT_FAMILIES: Array<[string, Array<[string, string, [number, number, number], [number, number, number], number, number, number?]>]> = [
  [
    '梦幻甜美',
    [
      ['dream', '梦境柔光', [35, 24, 54], [255, 242, 255], 1.01, 0.97, 0.62],
      ['stardust', '星雾', [26, 31, 73], [242, 236, 255], 1.07, 1.12, 0.54],
      ['peach', '蜜桃花园', [50, 23, 31], [255, 236, 221], 1.03, 1.22, 0.31],
      ['moon', '月光仙境', [10, 26, 58], [223, 252, 255], 1.12, 0.91, 0.58]
    ]
  ],
  [
    '清新通透',
    [
      ['sky', '晴空', [0, 14, 30], [248, 254, 255], 1.1, 1.18],
      ['june', '初夏', [9, 24, 19], [255, 255, 226], 1.08, 1.14],
      ['mint', '薄荷', [13, 39, 38], [231, 255, 251], 1.05, 0.94],
      ['cream', '奶油白', [40, 34, 27], [255, 253, 241], 0.96, 0.84, 0.22]
    ]
  ],
  [
    '复古胶片',
    [
      ['amber', '暖阳胶片', [38, 24, 18], [255, 225, 183], 1.13, 1.03],
      ['heirloom', '旧日时光', [43, 38, 41], [237, 226, 201], 0.97, 0.7],
      ['showa', '昭和', [22, 30, 31], [250, 223, 197], 1.24, 0.82],
      ['dusk', '暮色', [28, 18, 43], [254, 208, 192], 1.11, 1.08, 0.26]
    ]
  ],
  [
    '电影氛围',
    [
      ['aurora', '极光', [9, 20, 44], [207, 255, 236], 1.25, 1.25, 0.27],
      ['bluehour', '蓝调时刻', [6, 15, 39], [202, 227, 255], 1.16, 0.94],
      ['neon', '暗夜霓虹', [18, 1, 42], [255, 212, 251], 1.38, 1.48, 0.39],
      ['gilt', '黑金', [9, 9, 10], [255, 221, 153], 1.31, 0.56]
    ]
  ]
]

export type EditPreset = [string, string, string, string]
export const CLASSIC_PRESETS: EditPreset[] = [
  ['none', '原色', '#85918a', '#b9c3c3'],
  ['film', '胶片', '#3b7164', '#d8aa78'],
  ['fade', '褪色', '#868ca1', '#e6dacb'],
  ['noir', '银盐', '#34383f', '#dedede'],
  ['sunset', '落日', '#b45d49', '#ffdc91'],
  ['teal', '青橙', '#168c95', '#e8a066'],
  ['sakura', '樱花', '#c57c90', '#f5e2db'],
  ['vivid', '鲜明', '#176789', '#f5934a'],
  ['mist', '薄雾', '#9ab2ab', '#e2e3ed']
]
export const ALL_PRESETS: EditPreset[] = [
  ...CLASSIC_PRESETS,
  ...EDIT_FAMILIES.flatMap(([, rows]) =>
    rows.map(([id, name, a, b]): EditPreset => [id, name, `rgb(${a.join(',')})`, `rgb(${b.join(',')})`])
  )
]
export function presetName(id: string): string {
  return ALL_PRESETS.find((entry) => entry[0] === id)?.[1] ?? '原色'
}

const LOOK_RECIPES = EDIT_FAMILIES.flatMap(([, rows]) => rows)
type PresetRecipe = [[number, number, number], [number, number, number], number, number, number?]
const RECIPES = new Map<string, PresetRecipe>()
for (const row of LOOK_RECIPES) {
  RECIPES.set(row[0], [row[2], row[3], row[4], row[5], row[6]])
}
RECIPES.set('film', [[12, 22, 25], [255, 239, 213], 1.14, 0.87])
RECIPES.set('fade', [[34, 35, 44], [246, 244, 231], 0.96, 0.72])
RECIPES.set('noir', [[10, 10, 10], [246, 246, 246], 1.28, 0])
RECIPES.set('sunset', [[21, 5, 15], [255, 224, 179], 1.1, 1.14])
RECIPES.set('teal', [[0, 27, 37], [255, 238, 201], 1.21, 1.09])
RECIPES.set('sakura', [[37, 15, 30], [255, 237, 247], 1.03, 0.93])
RECIPES.set('vivid', [[0, 0, 0], [255, 255, 255], 1.12, 1.28])
RECIPES.set('mist', [[27, 38, 53], [241, 249, 255], 0.92, 0.78])

export function bloomStrength(edit: PhotoEdit): number {
  const row = LOOK_RECIPES.find(([id]) => id === edit.preset)
  return (row?.[6] ?? 0) * clamp01((edit.presetStrength ?? 100) / 100)
}

export function hasHsl(hsl: PhotoEdit['hsl']): boolean {
  return Object.values(hsl).some((entry) => entry?.some(Boolean))
}

/* ------------------------------ 色彩空间 / 曲线 ------------------------------ */

const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const linearToSrgb = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)

/** Fritsch-Carlson 单调三次样条，与曲线图/导出共用同一张 0..255 表 */
export function curveValues(points: Array<[number, number]> = [[0, 0], [255, 255]]): Uint8Array {
  const pts = points.filter((p, i) => i === 0 || p[0] > points[i - 1][0])
  if (pts.length < 2) return Uint8Array.from({ length: 256 }, (_, i) => i)
  const n = pts.length
  const xs = pts.map((_, i) => i / (n - 1))
  const ys = pts.map((p) => p[1])
  const d: number[] = []
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]))
  const m = new Array<number>(n).fill(0)
  m[0] = d[0]
  m[n - 1] = d[n - 2]
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0
    else {
      const w1 = 2 * (xs[i + 1] - xs[i]) + (xs[i] - xs[i - 1])
      const w2 = (xs[i + 1] - xs[i]) + 2 * (xs[i] - xs[i - 1])
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
    }
  }
  const evaluate = (t: number): number => {
    if (t <= xs[0]) return ys[0]
    if (t >= xs[n - 1]) return ys[n - 1]
    let i = 0
    while (i < n - 2 && t > xs[i + 1]) i++
    const h = xs[i + 1] - xs[i]
    const u = (t - xs[i]) / h
    const u2 = u * u
    const u3 = u2 * u
    const h00 = 2 * u3 - 3 * u2 + 1
    const h10 = u3 - 2 * u2 + u
    const h01 = -2 * u3 + 3 * u2
    const h11 = u3 - u2
    return h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1]
  }
  const out = new Uint8Array(256)
  for (let i = 0; i < 256; i++) {
    let left = 0
    while (left < pts.length - 2 && i > pts[left + 1][0]) left++
    const a = pts[left][0]
    const b = pts[left + 1][0]
    const frac = b === a ? 0 : (i - a) / (b - a)
    const u = (left + Math.min(1, Math.max(0, frac))) / (n - 1)
    out[i] = Math.round(clampValue(evaluate(u), 0, 255))
  }
  return out
}

export const HUE_STOPS = [0, 30, 60, 120, 180, 240, 275, 310]

export function nearestBand(hex: string): EditBand | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return null
  const r = parseInt(m[1], 16) / 255
  const g = parseInt(m[2], 16) / 255
  const b = parseInt(m[3], 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min
  if (!delta) return null
  let h = (max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta) / 6
  if (h < 0) h++
  const hue = h * 360
  const distances = HUE_STOPS.map((stop) => Math.min(Math.abs(hue - stop), 360 - Math.abs(hue - stop)))
  const minD = Math.min(...distances)
  return EDIT_BANDS[distances.indexOf(minD)] ?? null
}

/* ------------------------------ 调色 ------------------------------ */

interface ToneSettings {
  exposure: number
  temperature: number
  denoise: number
  curve: boolean
  curves?: PhotoEdit['curves']
  shadows: [number, number, number]
  highlights: [number, number, number]
  contrast: number
  saturation: number
}

function toneSettings(edit: PhotoEdit): ToneSettings {
  const power = num(edit.presetStrength, 0, 100, 100) / 100
  const preset = power && edit.preset !== 'none' ? RECIPES.get(edit.preset) : undefined
  let shadows: [number, number, number] = preset ? preset[0] : [0, 0, 0]
  let highlights: [number, number, number] = preset ? preset[1] : [255, 255, 255]
  let contrast = preset ? preset[2] : 1
  let saturation = preset ? preset[3] : 1
  if (preset && power < 1) {
    shadows = shadows.map((x) => x * power) as [number, number, number]
    highlights = highlights.map((x) => 255 + (x - 255) * power) as [number, number, number]
    contrast = 1 + (contrast - 1) * power
    saturation = 1 + (saturation - 1) * power
  }
  const curves = edit.curves && Object.keys(edit.curves).length ? edit.curves : undefined
  const exposure = num(edit.exposure, -3, 3)
  const temperature = num(edit.temperature, -100, 100)
  const strength = num(edit.contrast, -100, 100)
  const denoise = num(edit.denoise, 0, 100)
  const curve = Boolean(preset || exposure || temperature || strength || curves)
  return {
    exposure,
    temperature,
    denoise,
    curve,
    curves,
    shadows,
    highlights,
    contrast: contrast * (1 + strength / 100),
    saturation: saturation * (1 + num(edit.saturation, -100, 100) / 100)
  }
}

function toneTable(settings: ToneSettings): Uint8Array {
  const table = new Uint8Array(256 * 4)
  const master = curveValues(settings.curves?.rgb)
  const luts = (['r', 'g', 'b'] as const).map((key) => curveValues(settings.curves?.[key]))
  const warmth = 2 ** (settings.temperature / 185)
  for (let i = 0; i < 256; i++) {
    const level = srgbToLinear(i / 255) * 2 ** settings.exposure
    const channels = [linearToSrgb(level * warmth), linearToSrgb(level), linearToSrgb(level / warmth)]
    for (let j = 0; j < 3; j++) {
      const c = clampValue(channels[j], 0, 1)
      const t = Math.min(1, Math.max(0, (c - 0.5) * settings.contrast + 0.5))
      const pixel = Math.round(settings.shadows[j] * (1 - t) + settings.highlights[j] * t)
      const ch = j === 0 ? luts[0] : j === 1 ? luts[1] : luts[2]
      table[i * 4 + j] = ch[master[Math.min(255, Math.max(0, pixel))]]
    }
    table[i * 4 + 3] = i
  }
  return table
}

function hueTable(hsl: PhotoEdit['hsl']): Float32Array {
  const lut = new Float32Array(360 * 3)
  const neutral: [number, number, number] = [0, 0, 0]
  for (let i = 0; i < EDIT_BANDS.length; i++) {
    const from = HUE_STOPS[i]
    const to = HUE_STOPS[i + 1] ?? 360
    const a = hsl[EDIT_BANDS[i]] ?? neutral
    const b = hsl[EDIT_BANDS[(i + 1) % EDIT_BANDS.length]] ?? neutral
    for (let h = from; h < to; h++) {
      const t = (h - from) / (to - from)
      const w = t * t * (3 - 2 * t)
      for (let c = 0; c < 3; c++) lut[3 * h + c] = (a[c] + (b[c] - a[c]) * w) / (c ? 100 : 360)
    }
  }
  return lut
}

function channel(hue: number, amp: number, light: number): number {
  const k = ((hue % 12) + 12) % 12
  return Math.round(255 * (light - amp * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
}

function adjustHsl(data: Uint8ClampedArray, hsl: PhotoEdit['hsl']): void {
  const lut = hueTable(hsl)
  const copy = new Uint8ClampedArray(data)
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]
    const hi = Math.max(r, g, b)
    const lo = Math.min(r, g, b)
    const delta = hi - lo
    if (!delta || !data[i + 3]) continue
    let h = (hi === r ? (g - b) / delta : hi === g ? 2 + (b - r) / delta : 4 + (r - g) / delta) / 6
    if (h < 0) h++
    const offset = (Math.round(h * 360) % 360) * 3
    const hue = lut[offset]
    const sat = lut[offset + 1]
    const light = lut[offset + 2]
    if (!hue && !sat && !light) continue
    const sum = hi + lo
    const s = delta / Math.min(sum, 510 - sum)
    const l = sum / 510
    const newL = l + light * (light < 0 ? l : 1 - l) * Math.min(1, s * 5)
    const newS = s + sat * (sat < 0 ? s : 1 - s) * Math.min(1, s * 5)
    const a = newS * Math.min(newL, 1 - newL)
    const k = ((h + hue + 1) % 1) * 12
    copy[i] = channel(k, a, newL)
    copy[i + 1] = channel(k + 8, a, newL)
    copy[i + 2] = channel(k + 4, a, newL)
  }
  data.set(copy)
}

/* ------------------------------ 卷积类操作 ------------------------------ */

function boxBlur(data: Uint8ClampedArray, w: number, h: number, radius: number): Uint8ClampedArray {
  const r = Math.max(1, Math.round(radius))
  const tmp = new Uint8ClampedArray(data.length)
  const out = new Uint8ClampedArray(data.length)
  const stride = 4
  const win = r * 2 + 1
  for (let y = 0; y < h; y++) {
    const row = y * w * 4
    let a = 0
    let rr = 0
    let gg = 0
    let bb = 0
    for (let x = -r; x < w; x++) {
      if (x + r < w) {
        const i = row + (x + r) * stride
        const m = data[i + 3]
        a += m
        rr += data[i] * m
        gg += data[i + 1] * m
        bb += data[i + 2] * m
      }
      if (x - r - 1 >= 0) {
        const i = row + (x - r - 1) * stride
        const m = data[i + 3]
        a -= m
        rr -= data[i] * m
        gg -= data[i + 1] * m
        bb -= data[i + 2] * m
      }
      if (x < 0 || !a) continue
      const j = row + x * stride
      tmp[j] = rr / a
      tmp[j + 1] = gg / a
      tmp[j + 2] = bb / a
      tmp[j + 3] = a / Math.min(win, x + r + 1)
    }
  }
  for (let x = 0; x < w; x++) {
    let a = 0
    let rr = 0
    let gg = 0
    let bb = 0
    for (let y = -r; y < h; y++) {
      if (y + r < h) {
        const i = ((y + r) * w + x) * 4
        const m = tmp[i + 3]
        a += m
        rr += tmp[i] * m
        gg += tmp[i + 1] * m
        bb += tmp[i + 2] * m
      }
      if (y - r - 1 >= 0) {
        const i = ((y - r - 1) * w + x) * 4
        const m = tmp[i + 3]
        a -= m
        rr -= tmp[i] * m
        gg -= tmp[i + 1] * m
        bb -= tmp[i + 2] * m
      }
      if (y < 0 || !a) continue
      const j = (y * w + x) * 4
      out[j] = rr / a
      out[j + 1] = gg / a
      out[j + 2] = bb / a
      out[j + 3] = a / Math.min(win, y + r + 1)
    }
  }
  return out
}

function denoiseInPlace(data: Uint8ClampedArray, w: number, h: number, amount: number): void {
  const strength = clampValue(amount, 0, 100) / 100
  if (strength <= 0) return
  const src = new Uint8ClampedArray(data)
  const blurred = boxBlur(src, w, h, 1 + Math.round(amount / 45))
  for (let i = 0; i < data.length; i += 4) {
    for (let k = 0; k < 3; k++) {
      data[i + k] = src[i + k] * (1 - strength * 0.85) + blurred[i + k] * strength * 0.85
    }
    data[i + 3] = src[i + 3]
  }
}

function sharpenInPlace(data: Uint8ClampedArray, w: number, h: number, amount: number): void {
  const strength = clampValue(amount, 0, 100) / 100
  if (strength <= 0) return
  const src = new Uint8ClampedArray(data)
  const blurred = boxBlur(src, w, h, 1 + Math.round(strength * 1.2))
  const k = strength * 1.15
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      data[i + c] = src[i + c] + (src[i + c] - blurred[i + c]) * k
    }
    data[i + 3] = src[i + 3]
  }
}

function bloomInPlace(data: Uint8ClampedArray, w: number, h: number, power: number): void {
  if (power <= 0) return
  const light = new Float32Array(w * h)
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    const y = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
    light[j] = Math.max(0, (y - 145) / 110) * (data[i + 3] / 255)
  }
  const radius = Math.max(0.6, Math.min(160, Math.min(w, h) * 0.021))
  // 两次盒式模糊近似高斯
  const blurFloat = (input: Float32Array, r: number): Float32Array => {
    const rr = Math.max(1, Math.round(r))
    const tmp = new Float32Array(input.length)
    const out = new Float32Array(input.length)
    for (let y = 0; y < h; y++) {
      let sum = 0
      for (let x = -rr; x < w; x++) {
        if (x + rr < w) sum += input[y * w + x + rr]
        if (x - rr - 1 >= 0) sum -= input[y * w + x - rr - 1]
        if (x >= 0) tmp[y * w + x] = sum / Math.min(rr * 2 + 1, x + rr + 1)
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0
      for (let y = -rr; y < h; y++) {
        if (y + rr < h) sum += tmp[(y + rr) * w + x]
        if (y - rr - 1 >= 0) sum -= tmp[(y - rr - 1) * w + x]
        if (y >= 0) out[y * w + x] = sum / Math.min(rr * 2 + 1, y + rr + 1)
      }
    }
    return out
  }
  const map = blurFloat(blurFloat(light, radius / 2), radius / 2)
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    if (!map[j] || !data[i + 3]) continue
    const factor = clamp01((map[j] * power) / 255)
    for (let c = 0; c < 3; c++) data[i + c] = data[i + c] + (255 - data[i + c]) * factor
  }
}

/* ------------------------------ Lab / 仿色 / 色卡 ------------------------------ */

function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const lr = srgbToLinear(r / 255)
  const lg = srgbToLinear(g / 255)
  const lb = srgbToLinear(b / 255)
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  const fx = f(x)
  const fy = f(y)
  const fz = f(z)
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

function labToRgb(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116
  const fx = fy + a / 500
  const fz = fy - b / 200
  const inv = (t: number): number => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787)
  const x = inv(fx) * 0.95047
  const y = inv(fy)
  const z = inv(fz) * 1.08883
  const lr = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z
  const lg = -0.969266 * x + 1.8760108 * y + 0.041556 * z
  const lb = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z
  return [
    Math.round(clamp01(linearToSrgb(clamp01(lr))) * 255),
    Math.round(clamp01(linearToSrgb(clamp01(lg))) * 255),
    Math.round(clamp01(linearToSrgb(clamp01(lb))) * 255)
  ]
}

interface LabStats {
  mean: [number, number, number]
  dev: [number, number, number]
}

function sampleCanvas(source: PhotoSource, edge: number): HTMLCanvasElement {
  const sw = sourceWidth(source)
  const sh = sourceHeight(source)
  const scale = Math.min(1, edge / Math.max(sw, sh, 1))
  const w = Math.max(1, Math.round(sw * scale))
  const h = Math.max(1, Math.round(sh * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d')?.drawImage(source, 0, 0, w, h)
  return canvas
}

function labStatsFromPixels(pixels: Array<[number, number, number]>): LabStats {
  const n = Math.max(1, pixels.length)
  const mean: [number, number, number] = [0, 0, 0]
  const sq: [number, number, number] = [0, 0, 0]
  for (const [r, g, b] of pixels) {
    const [L, a, bb] = rgbToLab(r, g, b)
    mean[0] += L
    mean[1] += a
    mean[2] += bb
    sq[0] += L * L
    sq[1] += a * a
    sq[2] += bb * bb
  }
  mean[0] /= n
  mean[1] /= n
  mean[2] /= n
  return {
    mean,
    dev: [
      Math.sqrt(Math.max(0, sq[0] / n - mean[0] * mean[0])),
      Math.sqrt(Math.max(0, sq[1] / n - mean[1] * mean[1])),
      Math.sqrt(Math.max(0, sq[2] / n - mean[2] * mean[2]))
    ]
  }
}

function labStatsOfCanvas(canvas: HTMLCanvasElement): LabStats {
  const ctx = canvas.getContext('2d')
  if (!ctx) return { mean: [50, 0, 0], dev: [10, 1, 1] }
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const pixels: Array<[number, number, number]> = []
  const step = Math.max(1, Math.floor(data.length / 4 / 30000))
  for (let i = 0, n = 0; i < data.length; i += 4) {
    if (data[i + 3] < 13) continue
    if (n++ % step) continue
    pixels.push([data[i], data[i + 1], data[i + 2]])
  }
  return labStatsFromPixels(pixels)
}

const referenceStatsCache = new WeakMap<HTMLCanvasElement, LabStats>()

function referenceStats(reference: PhotoSource): LabStats {
  const canvas = sampleCanvas(reference, 360)
  const cached = referenceStatsCache.get(canvas)
  if (cached) return cached
  const stats = labStatsOfCanvas(canvas)
  referenceStatsCache.set(canvas, stats)
  return stats
}

function transferColor(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  edit: PhotoEdit,
  reference?: PhotoSource | null
): void {
  const amount = clampValue(edit.match, 0, 100) / 100
  if (amount <= 0) return
  let dst: LabStats | null = null
  if (reference) dst = referenceStats(reference)
  else {
    const colors = edit.targetColors.filter((c) => /^#[0-9a-f]{6}$/i.test(c))
    if (!colors.length) return
    dst = labStatsFromPixels(
      colors.map((hex) => [
        parseInt(hex.slice(1, 3), 16),
        parseInt(hex.slice(3, 5), 16),
        parseInt(hex.slice(5, 7), 16)
      ])
    )
  }
  const sample = sampleCanvas(
    (() => {
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(data), w, h), 0, 0)
      return canvas
    })(),
    360
  )
  const src = labStatsOfCanvas(sample)
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue
    const or = data[i]
    const og = data[i + 1]
    const ob = data[i + 2]
    const [L, a, b] = rgbToLab(or, og, ob)
    const labs: [number, number, number] = [L, a, b]
    const corrected: [number, number, number] = [0, 0, 0]
    for (let c = 0; c < 3; c++) {
      const spread = dst.dev[c] < 0.5 ? 1 : dst.dev[c] / Math.max(1, src.dev[c])
      const strength = amount * (c === 0 ? (edit.matchLight ? 0 : 0.65) : 1)
      const gain = 1 + (Math.min(2.5, Math.max(0.4, spread)) - 1) * strength
      const bias = (dst.mean[c] - src.mean[c]) * strength + (1 - gain) * src.mean[c]
      corrected[c] = labs[c] * gain + bias
    }
    const [rr, gg, bb] = labToRgb(corrected[0], corrected[1], corrected[2])
    let keep = 0
    if (edit.matchSkin) {
      const cb = -0.169 * or - 0.331 * og + 0.5 * ob + 128
      const cr = 0.5 * or - 0.419 * og - 0.081 * ob + 128
      const d = Math.hypot((cb - 104) / 33, (cr - 154) / 27)
      keep = 0.86 * Math.min(1, Math.max(0, (1.2 - d) * 2.6)) * Math.min(1, Math.max(0, (or - ob) / 24))
    }
    data[i] = Math.round(rr * (1 - keep) + or * keep)
    data[i + 1] = Math.round(gg * (1 - keep) + og * keep)
    data[i + 2] = Math.round(bb * (1 - keep) + ob * keep)
  }
}

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.round(clampValue(v, 0, 255)).toString(16).padStart(2, '0')).join('')}`
}

/** 从照片提取主色（Lab 空间 k-means） */
export function extractPalette(source: PhotoSource, count = 5): string[] {
  const canvas = sampleCanvas(source, 140)
  const ctx = canvas.getContext('2d')
  if (!ctx) return []
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const samples: Array<[number, number, number]> = []
  const step = Math.max(1, Math.floor(data.length / 4 / 5000))
  for (let i = 0, n = 0; i < data.length; i += 4) {
    if (data[i + 3] < 13) continue
    if (n++ % step) continue
    samples.push(rgbToLab(data[i], data[i + 1], data[i + 2]))
  }
  if (!samples.length) return []
  const k = Math.min(samples.length, Math.max(1, Math.min(10, Math.round(count))))
  let seed = 42
  const rand = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const dist2 = (a: [number, number, number], b: [number, number, number]): number => {
    const x = a[0] - b[0]
    const y = a[1] - b[1]
    const z = a[2] - b[2]
    return x * x + y * y + z * z
  }
  const centers: Array<[number, number, number]> = [samples[Math.floor(rand() * samples.length)]]
  while (centers.length < k) {
    const weights = samples.map((s) => Math.min(...centers.map((c) => dist2(s, c))))
    const total = weights.reduce((sum, v) => sum + v, 0)
    if (!total) break
    let pick = rand() * total
    let index = 0
    for (let i = 0; i < weights.length; i++) {
      pick -= weights[i]
      if (pick <= 0) {
        index = i
        break
      }
    }
    centers.push(samples[index])
  }
  const labels = new Uint16Array(samples.length)
  for (let iter = 0; iter < 12; iter++) {
    let moved = false
    for (let i = 0; i < samples.length; i++) {
      let best = 0
      let bestD = Infinity
      for (let c = 0; c < centers.length; c++) {
        const d = dist2(samples[i], centers[c])
        if (d < bestD) {
          bestD = d
          best = c
        }
      }
      if (labels[i] !== best) {
        labels[i] = best
        moved = true
      }
    }
    if (!moved) break
    const sums = centers.map(() => [0, 0, 0, 0])
    for (let i = 0; i < samples.length; i++) {
      const c = labels[i]
      const s = samples[i]
      sums[c][0] += s[0]
      sums[c][1] += s[1]
      sums[c][2] += s[2]
      sums[c][3] += 1
    }
    for (let c = 0; c < centers.length; c++) {
      const countSum = sums[c][3]
      if (countSum) {
        centers[c] = [sums[c][0] / countSum, sums[c][1] / countSum, sums[c][2] / countSum]
      }
    }
  }
  const weights = new Array(centers.length).fill(0)
  for (let i = 0; i < samples.length; i++) weights[labels[i]]++
  const seen = new Map<string, number>()
  centers.forEach((center, i) => {
    const [r, g, b] = labToRgb(center[0], center[1], center[2])
    const hex = toHex(r, g, b)
    seen.set(hex, (seen.get(hex) ?? 0) + weights[i])
  })
  return [...seen].sort((a, b) => b[1] - a[1]).map(([hex]) => hex)
}

/* ------------------------------ 局部 / 消除 ------------------------------ */

function applyTone(data: Uint8ClampedArray, settings: ToneSettings): void {
  const table = settings.curve ? toneTable(settings) : null
  const sat = settings.saturation
  for (let i = 0; i < data.length; i += 4) {
    if (table) {
      data[i] = table[data[i] * 4]
      data[i + 1] = table[data[i + 1] * 4 + 1]
      data[i + 2] = table[data[i + 2] * 4 + 2]
    }
    if (sat !== 1) {
      const gray = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
      data[i] = gray + (data[i] - gray) * sat
      data[i + 1] = gray + (data[i + 1] - gray) * sat
      data[i + 2] = gray + (data[i + 2] - gray) * sat
    }
  }
}

function localToneSettings(edits: LocalEdits): ToneSettings | null {
  const exposure = num(edits.exposure ?? 0, -3, 3)
  const temperature = num(edits.temperature ?? 0, -100, 100)
  const strength = num(edits.contrast ?? 0, -100, 100)
  const saturation = 1 + num(edits.saturation ?? 0, -100, 100) / 100
  const hslOn = hasHsl(edits.hsl ?? {})
  if (!exposure && !temperature && !strength && saturation === 1 && !hslOn) return null
  return {
    exposure,
    temperature,
    denoise: 0,
    curve: Boolean(exposure || temperature || strength),
    shadows: [0, 0, 0],
    highlights: [255, 255, 255],
    contrast: 1 + strength / 100,
    saturation
  }
}

function applyLocalLayers(data: Uint8ClampedArray, w: number, h: number, edit: PhotoEdit): void {
  if (edit.local.length > 32) throw new Error('局部调整区域超过 32 个')
  for (const layer of edit.local) {
    const amount = num(layer.opacity, 0, 100, 100) / 100
    if (!amount || layer.hidden) continue
    const edits = layer.edits ?? {}
    const settings = localToneSettings(edits)
    const hslOn = hasHsl(edits.hsl ?? {})
    if (!settings && !hslOn) continue
    const tinted = new Uint8ClampedArray(data)
    if (settings) applyTone(tinted, settings)
    if (hslOn) adjustHsl(tinted, edits.hsl ?? {})
    let alpha = rasterLocalMask(layer, edit, w, h)
    const feather = num(layer.feather, 0, 100) * Math.min(w, h) / 600
    if (feather >= 0.3) alpha = blurMask(alpha, w, h, Math.min(200, feather))
    for (let i = 0; i < alpha.length; i++) {
      if (!alpha[i]) continue
      const a = amount * (alpha[i] / 255)
      const start = i * 4
      for (let j = start; j < start + 3; j++) data[j] = Math.round(data[j] * (1 - a) + tinted[j] * a)
    }
  }
}

function applyProtect(data: Uint8ClampedArray, original: Uint8ClampedArray, w: number, h: number, edit: PhotoEdit): void {
  if (edit.protect.length < 6) return
  const mask = rasterPolygonMask(edit.protect, edit, w, h)
  const blurred = blurMask(mask, w, h, Math.max(1, Math.round((Math.min(w, h) / 500) * 2)))
  for (let i = 0; i < blurred.length; i++) {
    if (!blurred[i]) continue
    const alpha = blurred[i] / 255
    const start = i * 4
    for (let j = start; j < start + 3; j++) data[j] = Math.round(data[j] * (1 - alpha) + original[j] * alpha)
  }
}

function decodeBase64Bytes(input: string): Uint8Array {
  const binary = atob(input)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

const healSourceCache = new WeakMap<PhotoSource, { key: string; canvas: HTMLCanvasElement }>()

function healedSource(source: PhotoSource, erasures: HealPatch[]): PhotoSource {
  if (!erasures.length) return source
  const key = erasures.map((patch) => `${patch.x},${patch.y},${patch.w},${patch.h},${patch.rgba.length},${patch.rgba.slice(0, 16)}`).join('|')
  const cached = healSourceCache.get(source)
  if (cached && cached.key === key) return cached.canvas
  const canvas = document.createElement('canvas')
  canvas.width = sourceWidth(source)
  canvas.height = sourceHeight(source)
  const ctx = canvas.getContext('2d')
  if (!ctx) return source
  ctx.drawImage(source, 0, 0)
  const patchCanvas = document.createElement('canvas')
  const patchCtx = patchCanvas.getContext('2d')
  if (!patchCtx) return source
  for (const patch of erasures) {
    if (!patch.pw || !patch.ph) continue
    let bytes: Uint8Array
    try {
      bytes = decodeBase64Bytes(patch.rgba)
    } catch {
      continue
    }
    if (bytes.length !== patch.pw * patch.ph * 4) continue
    patchCanvas.width = patch.pw
    patchCanvas.height = patch.ph
    patchCtx.putImageData(new ImageData(new Uint8ClampedArray(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength), patch.pw, patch.ph), 0, 0)
    ctx.drawImage(patchCanvas, patch.x, patch.y, patch.w, patch.h)
  }
  healSourceCache.set(source, { key, canvas })
  return canvas
}

/* ------------------------------ 几何 / 合成 ------------------------------ */

/** 按旋转/翻转后的方向输出图片（不含裁切与调色），裁切工具与合成共用 */
export function orientedCanvas(source: PhotoSource, edit: Pick<PhotoEdit, 'rotate' | 'flipX' | 'flipY'>): HTMLCanvasElement {
  const sw = sourceWidth(source)
  const sh = sourceHeight(source)
  const swap = edit.rotate === 90 || edit.rotate === 270
  const w = Math.max(1, swap ? sh : sw)
  const h = Math.max(1, swap ? sw : sh)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.translate(w / 2, h / 2)
  if (edit.flipX) ctx.scale(-1, 1)
  if (edit.flipY) ctx.scale(1, -1)
  if (edit.rotate) ctx.rotate((edit.rotate * Math.PI) / 180)
  ctx.drawImage(source, -sw / 2, -sh / 2, sw, sh)
  return canvas
}

export interface BuildEditOptions {
  /** 参考图（仿色） */
  reference?: PhotoSource | null
  /** 只处理几何，不应用调色/特效（裁切工具预览） */
  geometryOnly?: boolean
}

function portraitPlacements(edit: PhotoEdit, w: number, h: number): PortraitPlacement[] {
  const placements: PortraitPlacement[] = []
  for (const layer of edit.portraits ?? []) {
    if (layer.hidden) continue
    const [ax, ay] = sourceToOutput(edit, layer.x, layer.y)
    const [bx, by] = sourceToOutput(edit, layer.x + layer.w, layer.y + layer.h)
    placements.push({
      layer,
      box: {
        x: Math.min(ax, bx) * w,
        y: Math.min(ay, by) * h,
        w: Math.abs(bx - ax) * w,
        h: Math.abs(by - ay) * h
      }
    })
  }
  return placements
}

function parseHex(color: string, fallback = '#ffffff'): [number, number, number] {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return parseHex(fallback)
  return [parseInt(color.slice(1, 3), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(5, 7), 16)]
}

function applyCutoutAlpha(canvas: HTMLCanvasElement, matte: Uint8Array): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const data = image.data
  for (let i = 0; i < matte.length && i * 4 + 3 < data.length; i++) {
    data[i * 4 + 3] = Math.round((data[i * 4 + 3] * matte[i]) / 255)
  }
  ctx.putImageData(image, 0, 0)
}

function applyOutline(canvas: HTMLCanvasElement, matte: Uint8Array, strokePx: number, color: string): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.width
  const h = canvas.height
  const image = ctx.getImageData(0, 0, w, h)
  const data = image.data
  const dist = new Float32Array(w * h)
  const INF = 1e6
  let any = false
  for (let i = 0; i < w * h; i++) {
    if (matte[i] >= 128) {
      dist[i] = 0
      any = true
    } else {
      dist[i] = INF
    }
  }
  if (!any) return
  const d1 = 1
  const d2 = 1.4142
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      let d = dist[i]
      if (x > 0 && dist[i - 1] + d1 < d) d = dist[i - 1] + d1
      if (y > 0 && dist[i - w] + d1 < d) d = dist[i - w] + d1
      if (x > 0 && y > 0 && dist[i - w - 1] + d2 < d) d = dist[i - w - 1] + d2
      if (x + 1 < w && y > 0 && dist[i - w + 1] + d2 < d) d = dist[i - w + 1] + d2
      dist[i] = d
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x
      let d = dist[i]
      if (x + 1 < w && dist[i + 1] + d1 < d) d = dist[i + 1] + d1
      if (y + 1 < h && dist[i + w] + d1 < d) d = dist[i + w] + d1
      if (x + 1 < w && y + 1 < h && dist[i + w + 1] + d2 < d) d = dist[i + w + 1] + d2
      if (x > 0 && y + 1 < h && dist[i + w - 1] + d2 < d) d = dist[i + w - 1] + d2
      dist[i] = d
    }
  }
  const [r, g, b] = parseHex(color)
  const reach = strokePx + 0.5
  for (let i = 0; i < w * h; i++) {
    if (matte[i] >= 128) continue
    const d = dist[i]
    if (d > reach) continue
    const alpha = Math.max(0, Math.min(1, reach - d))
    const k = i * 4
    const a = Math.round(255 * alpha)
    if (a > data[k + 3]) {
      data[k] = r
      data[k + 1] = g
      data[k + 2] = b
      data[k + 3] = a
    }
  }
  ctx.putImageData(image, 0, 0)
}

function applyBreakoutAlpha(canvas: HTMLCanvasElement, matte: Uint8Array): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.width
  const h = canvas.height
  let minX = w
  let minY = h
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (matte[y * w + x] < 128) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  if (maxX < 0) return
  const bx = minX / w
  const by = minY / h
  const bx2 = (maxX + 1) / w
  const by2 = (maxY + 1) / h
  const gaps = [by, 1 - bx2, 1 - by2, bx]
  const side = gaps.indexOf(Math.min(...gaps))
  const depth = side % 2 === 1 ? bx2 - bx : by2 - by
  const bound = gaps[side] + Math.min(0.12, depth * 0.25)
  let inStrip: (x: number, y: number) => boolean
  if (side === 0) {
    const cut = Math.round(bound * h)
    inStrip = (_x, y) => y < cut
  } else if (side === 1) {
    const cut = Math.round(bound * w)
    inStrip = (x) => x > w - cut
  } else if (side === 2) {
    const cut = Math.round(bound * h)
    inStrip = (_x, y) => y > h - cut
  } else {
    const cut = Math.round(bound * w)
    inStrip = (x) => x < cut
  }
  const image = ctx.getImageData(0, 0, w, h)
  const data = image.data
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (inStrip(x, y) && matte[i] < 128) data[i * 4 + 3] = 0
    }
  }
  ctx.putImageData(image, 0, 0)
}

function decorateEditCanvas(
  photo: HTMLCanvasElement,
  edit: PhotoEdit,
  matte: Uint8Array | null
): HTMLCanvasElement {
  const layout = frameLayoutFor(photo.width, photo.height, edit)
  const subject = edit.subject?.matte && matte ? matte : null
  const hasShape = Boolean(subject && (edit.outline > 0 || edit.breakout))
  const needsLayer = edit.cutout || hasShape
  let layer = photo
  if (needsLayer) {
    layer = document.createElement('canvas')
    layer.width = photo.width
    layer.height = photo.height
    layer.getContext('2d')?.drawImage(photo, 0, 0)
    if (edit.cutout && matte) applyCutoutAlpha(layer, matte)
    if (subject && edit.breakout) applyBreakoutAlpha(layer, subject)
    if (subject && edit.outline > 0) {
      const strokePx = Math.max(1, Math.round((edit.outline * Math.min(photo.width, photo.height)) / 1000))
      applyOutline(layer, subject, strokePx, edit.outlineColor || '#ffffff')
    }
  }
  if (layout.frame === 'none') return layer
  const canvas = document.createElement('canvas')
  canvas.width = layout.width
  canvas.height = layout.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return layer
  const opts = edit.frameOptions ?? {}
  const frameColor = /^#[0-9a-f]{6}$/i.test(edit.frameColor) ? edit.frameColor : '#ffffff'
  const endColor = /^#[0-9a-f]{6}$/i.test(opts.endColor ?? '') ? (opts.endColor as string) : '#debddc'
  const fillFrame = (alpha = 1): void => {
    ctx.save()
    ctx.globalAlpha = alpha
    if (opts.gradient) {
      const gradient = ctx.createLinearGradient(0, 0, layout.width, layout.height)
      gradient.addColorStop(0, frameColor)
      gradient.addColorStop(1, endColor)
      ctx.fillStyle = gradient
    } else {
      ctx.fillStyle = frameColor
    }
    ctx.fillRect(0, 0, layout.width, layout.height)
    ctx.restore()
  }
  if (layout.frame === 'glass') {
    const scale = Math.max(layout.width / photo.width, layout.height / photo.height)
    const dw = photo.width * scale
    const dh = photo.height * scale
    ctx.save()
    ctx.filter = `blur(${Math.max(1, layout.short / 32)}px)`
    ctx.drawImage(photo, (layout.width - dw) / 2, (layout.height - dh) / 2, dw, dh)
    ctx.restore()
    fillFrame(0.25)
  } else {
    fillFrame(1)
  }
  const radius = Math.max(0, Math.round((num(opts.radius, 0, 30) * layout.short) / 100))
  const depth = num(opts.shadow, 0, 30) * layout.short / 500
  if (depth > 0) {
    ctx.save()
    ctx.shadowColor = 'rgba(7,13,28,.46)'
    ctx.shadowBlur = Math.min(400, Math.max(0.5, depth))
    ctx.fillStyle = 'rgba(7,13,28,.46)'
    ctx.beginPath()
    ctx.roundRect(layout.left, layout.top + depth * 0.6, photo.width, photo.height, radius)
    ctx.fill()
    ctx.restore()
  }
  ctx.save()
  if (radius > 0) {
    ctx.beginPath()
    ctx.roundRect(layout.left, layout.top, photo.width, photo.height, radius)
    ctx.clip()
  }
  ctx.drawImage(layer, layout.left, layout.top)
  ctx.restore()
  if (layout.footer && edit.caption.trim()) {
    const caption = [...edit.caption.replace(/\p{Cc}/gu, ' ').trim()].slice(0, 160).join('')
    const [fr, fg, fb] = parseHex(frameColor)
    const luminance = (0.2126 * fr + 0.7152 * fg + 0.0722 * fb) / 255
    const size = Math.max(10, Math.round((layout.short * num(opts.fontSize, 1,8, 4.2)) / 100))
    ctx.fillStyle = luminance > 0.5 ? '#14181e' : '#ffffff'
    ctx.textBaseline = 'alphabetic'
    const align = opts.align === 'left' || opts.align === 'right' ? opts.align : 'center'
    ctx.textAlign = align
    const x = align === 'left' ? layout.left : align === 'right' ? layout.left + photo.width : layout.left + photo.width / 2
    const y = layout.top + photo.height + (layout.bottom + layout.footer) / 2 + size * 0.35
    ctx.font = `600 ${size}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
    ctx.fillText(caption, x, y, photo.width * 0.92)
  }
  return canvas
}

/**
 * 把单张照片按编辑参数渲染为画布：几何 → 降噪 → 调色 LUT → 饱和度 → 锐化 → 光晕 → HSL → 仿色 → 特效
 */
export function renderEdited(
  source: PhotoSource,
  edit: PhotoEdit,
  maxEdge: number,
  options: BuildEditOptions = {}
): HTMLCanvasElement {
  const base = healedSource(source, edit.erasures ?? [])
  const sw = sourceWidth(base)
  const sh = sourceHeight(base)
  const swap = edit.rotate === 90 || edit.rotate === 270
  const ow = Math.max(1, swap ? sh : sw)
  const oh = Math.max(1, swap ? sw : sh)
  const crop = edit.crop ?? { x: 0, y: 0, w: 1, h: 1 }
  const cx = clampValue(crop.x, 0, 1)
  const cy = clampValue(crop.y, 0, 1)
  const cw = clampValue(crop.w, 0.01, 1 - cx)
  const ch = clampValue(crop.h, 0.01, 1 - cy)
  const cropX = cx * ow
  const cropY = cy * oh
  const cropW = ow * cw
  const cropH = oh * ch
  const croppedW = Math.max(1, Math.round(cropW))
  const croppedH = Math.max(1, Math.round(cropH))
  const scale = maxEdge > 0 ? Math.min(1, maxEdge / Math.max(croppedW, croppedH)) : 1
  const w = Math.max(1, Math.round(croppedW * scale))
  const h = Math.max(1, Math.round(croppedH * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  // 旋转/翻转/裁切/缩放合并成一次变换，直接画到目标分辨率，避免先分配整张原尺寸中间画布
  ctx.translate(
    w / 2 + scale * (ow / 2 - (cropX + cropW / 2)),
    h / 2 + scale * (oh / 2 - (cropY + cropH / 2))
  )
  ctx.scale(scale, scale)
  if (edit.flipX) ctx.scale(-1, 1)
  if (edit.flipY) ctx.scale(1, -1)
  if (edit.rotate) ctx.rotate((edit.rotate * Math.PI) / 180)
  ctx.drawImage(base, -sw / 2, -sh / 2, sw, sh)
  if (options.geometryOnly) return canvas

  const settings = toneSettings(edit)
  const glow = bloomStrength(edit)
  const hslOn = hasHsl(edit.hsl)
  const sharpen = num(edit.sharpen, 0, 100)
  const denoise = num(edit.denoise, 0, 100)
  const matchOn = num(edit.match, 0, 100) > 0 && (Boolean(options.reference) || edit.targetColors.length > 0)
  const effectsOn = edit.effects.length > 0
  const toneOn = settings.curve || settings.saturation !== 1
  const localOn = (edit.local?.length ?? 0) > 0
  const protectOn = (edit.protect?.length ?? 0) >= 6
  const portraitsOn = hasPortraitEdit(edit.portraits ?? [])
  const needsMatte = Boolean(edit.subject?.matte) && (effectsOn || edit.cutout || edit.outline > 0 || edit.breakout)
  const subjectMatte = needsMatte
    ? rasterMatteMatte(edit.subject!.matte, edit.subject!.basis, edit, w, h, edit.subject!.size)
    : null
  const decorate = (target: HTMLCanvasElement): HTMLCanvasElement =>
    options.geometryOnly ? target : decorateEditCanvas(target, edit, subjectMatte)
  if (!toneOn && !hslOn && !sharpen && !denoise && !glow && !matchOn && !effectsOn && !localOn && !protectOn && !portraitsOn) {
    return decorate(canvas)
  }

  const imageData = ctx.getImageData(0, 0, w, h)
  const data = imageData.data
  const original = protectOn ? new Uint8ClampedArray(data) : null
  if (portraitsOn) retouchPortraits(data, w, h, portraitPlacements(edit, w, h))
  if (denoise > 0) denoiseInPlace(data, w, h, denoise)
  if (toneOn) applyTone(data, settings)
  if (sharpen > 0) sharpenInPlace(data, w, h, sharpen)
  if (glow > 0) bloomInPlace(data, w, h, glow)
  if (hslOn) adjustHsl(data, edit.hsl)
  if (matchOn) transferColor(data, w, h, edit, options.reference)
  if (localOn) applyLocalLayers(data, w, h, edit)
  if (original) applyProtect(data, original, w, h, edit)
  if (effectsOn) applyEffects(data, w, h, edit.effects, 0, { subject: subjectMatte })
  ctx.putImageData(imageData, 0, 0)
  return decorate(canvas)
}

export interface EditCacheEntry {
  canvas: HTMLCanvasElement
  bytes: number
}

/** 有界编辑缓存：预览/合成/导出共用，避免滑块每次重算整张图 */
export class EditCache {
  private map = new Map<string, HTMLCanvasElement>()
  private bytes = 0
  private limit: number
  constructor(limit = 220 * 1024 * 1024) {
    this.limit = limit
  }
  get(key: string): HTMLCanvasElement | null {
    const hit = this.map.get(key)
    if (!hit) return null
    this.map.delete(key)
    this.map.set(key, hit)
    return hit
  }
  set(key: string, canvas: HTMLCanvasElement): void {
    const bytes = canvas.width * canvas.height * 4
    if (this.map.has(key)) {
      this.bytes -= (this.map.get(key)?.width ?? 0) * (this.map.get(key)?.height ?? 0) * 4
      this.map.delete(key)
    }
    this.map.set(key, canvas)
    this.bytes += bytes
    while (this.bytes > this.limit && this.map.size > 1) {
      const oldest = this.map.keys().next().value
      if (!oldest) break
      const entry = this.map.get(oldest)
      if (entry) this.bytes -= entry.width * entry.height * 4
      this.map.delete(oldest)
    }
  }
}

export function renderEditedCached(
  cache: EditCache,
  source: PhotoSource,
  edit: PhotoEdit,
  maxEdge: number,
  reference?: PhotoSource | null,
  sourceKey = ''
): HTMLCanvasElement {
  const key = `${sourceKey}|${maxEdge}|${editKey(edit)}|${edit.referenceId ?? ''}`
  const hit = cache.get(key)
  if (hit) return hit
  const canvas = renderEdited(source, edit, maxEdge, { reference })
  cache.set(key, canvas)
  return canvas
}

export function effectCount(edit: PhotoEdit): number {
  return edit.effects.length
}

export function canAddEffect(edit: PhotoEdit): boolean {
  return edit.effects.length < MAX_EFFECTS
}
