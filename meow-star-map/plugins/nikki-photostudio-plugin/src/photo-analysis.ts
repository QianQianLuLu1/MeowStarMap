import { sourceHeight, sourceWidth, type PhotoSource } from './shared'

export interface ToneAuto {
  exposure: number
  contrast: number
  temperature: number
  saturation: number
}

export type AutoMode = 'all' | 'exposure' | 'temperature' | 'contrast'

export const AUTO_MODES: Array<[AutoMode, string]> = [
  ['all', '一键增强'],
  ['exposure', '自动曝光'],
  ['temperature', '自动白平衡'],
  ['contrast', '自动对比度']
]

export interface SourceAnalysis {
  histogram: number[]
  brightness: number
  sharpness: number
  darkRatio: number
  brightRatio: number
  flags: string[]
  auto: ToneAuto
}

const AUTO_KEYS = ['exposure', 'contrast', 'saturation', 'temperature'] as const
const FALLBACK_AUTO: ToneAuto = { exposure: 0, contrast: 0, temperature: 0, saturation: 0 }

function samplePixels(source: PhotoSource, edge: number): ImageData | null {
  const sw = sourceWidth(source)
  const sh = sourceHeight(source)
  const scale = Math.min(1, edge / Math.max(sw, sh, 1))
  const w = Math.max(1, Math.round(sw * scale))
  const h = Math.max(1, Math.round(sh * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(source, 0, 0, w, h)
  return ctx.getImageData(0, 0, w, h)
}

function limit(value: number, max: number): number {
  return Math.min(max, Math.max(-max, value))
}

/** 与 meow-editor 原版一致的自动调色估算：中间调做中性平衡，高光留余量 */
function lighting(histogram: number[], brightness: number, rgba: Uint8ClampedArray): ToneAuto {
  const count = histogram.reduce((n, v) => n + v, 0)
  if (!count) return { ...FALLBACK_AUTO }
  const point = (fraction: number): number => {
    let left = fraction * count
    for (let i = 0; i < histogram.length; i++) {
      left -= histogram[i]
      if (left <= 0) return i
    }
    return histogram.length - 1
  }
  const high = point(0.975)
  const low = point(0.025)
  const mid = point(0.5) * 0.45 + brightness * 0.55
  const headroom = Math.log2(253 / Math.max(high, 1)) * 2.2
  const correction = Math.log2(124 / Math.max(1, mid)) * 1.45
  const exposure = limit(Math.min(correction, 0.27 + headroom), 1.65)
  let warmth = 0
  let weight = 0
  let color = 0
  let total = 0
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i]
    const g = rgba[i + 1]
    const b = rgba[i + 2]
    const alpha = rgba[i + 3] / 255
    if (alpha < 0.05) continue
    const top = Math.max(r, g, b)
    const chroma = (top - Math.min(r, g, b)) / Math.max(1, top)
    color += chroma * alpha
    total += alpha
    if (top < 20 || top > 249) continue
    const w = alpha * (1 - chroma) ** 4
    warmth += Math.log2((b + 14) / (r + 14)) * w
    weight += w
  }
  const temperature = weight ? limit((104 * warmth) / Math.max(weight, total * 0.14), 48) : 0
  return {
    exposure: Math.round(exposure * 20) / 20,
    contrast: high - low < 12 ? 0 : Math.round(limit((204 - high + low) * 0.23, 26)),
    temperature: Math.round(temperature),
    saturation: Math.round(limit((0.35 - color / Math.max(total, 1)) * 24, 9))
  }
}

/** 按模式把自动参数叠到当前手动参数上；power 为自动强度百分比 */
export function enhancedTone(
  auto: ToneAuto,
  base: Partial<ToneAuto>,
  mode: AutoMode = 'all',
  power = 100
): Partial<ToneAuto> {
  const changes: Partial<ToneAuto> = {}
  for (const key of AUTO_KEYS) {
    if (mode !== 'all' && mode !== key) continue
    const start = base[key] ?? 0
    const unit = key === 'exposure' ? 20 : 1
    changes[key] =
      power === 0 ? start : Math.round((start + ((auto[key] - start) * power) / 100) * unit) / unit
  }
  return changes
}

function reflect101(index: number, length: number): number {
  if (index < 0) return Math.min(length - 1, -index)
  if (index >= length) return Math.max(0, 2 * length - 2 - index)
  return index
}

const analysisCache = new WeakMap<object, SourceAnalysis>()

/** 原图分析：亮度直方图、清晰/暗光/过曝标记与自动调色参数（对应原版 OpenCV 分析流程） */
export function analyzeSource(source: PhotoSource): SourceAnalysis {
  const cached = analysisCache.get(source)
  if (cached) return cached
  const image = samplePixels(source, 1024)
  if (!image) throw new Error('无法读取图片像素')
  const { data, width, height } = image
  const total = width * height
  const gray = new Uint8Array(total)
  const mask = new Uint8Array(total)
  const histogram = new Array<number>(256).fill(0)
  let count = 0
  let sumGray = 0
  for (let i = 0, p = 0; p < total; i += 4, p++) {
    if (data[i + 3] <= 12) continue
    mask[p] = 1
    // OpenCV COLOR_RGBA2GRAY 8U 定点系数
    const y = (data[i] * 4899 + data[i + 1] * 9617 + data[i + 2] * 1868 + 8192) >> 14
    gray[p] = y
    histogram[y]++
    count++
    sumGray += y
  }
  if (!count) throw new Error('图片没有可分析的可见像素')
  // 3x3 拉普拉斯（BORDER_REFLECT_101）在可见像素上的方差
  let lapSum = 0
  let lapSq = 0
  for (let y = 0; y < height; y++) {
    const up = reflect101(y - 1, height) * width
    const down = reflect101(y + 1, height) * width
    const row = y * width
    for (let x = 0; x < width; x++) {
      const p = row + x
      if (!mask[p]) continue
      const left = reflect101(x - 1, width)
      const right = reflect101(x + 1, width)
      const lap = gray[up + x] + gray[down + x] + gray[row + left] + gray[row + right] - 4 * gray[p]
      lapSum += lap
      lapSq += lap * lap
    }
  }
  const lapMean = lapSum / count
  const sharpness = Math.max(0, lapSq / count - lapMean * lapMean)
  const brightness = sumGray / count
  let dark = 0
  for (let i = 0; i < 24; i++) dark += histogram[i]
  let bright = 0
  for (let i = 240; i < 256; i++) bright += histogram[i]
  const darkRatio = dark / count
  const brightRatio = bright / count
  const flags: string[] = []
  if (sharpness < 60) flags.push('模糊')
  if (brightness < 48 || darkRatio > 0.55) flags.push('暗光')
  if (brightness > 225 || brightRatio > 0.4) flags.push('过曝')
  const small = samplePixels(source, 140)
  const auto = small ? lighting(histogram, brightness, small.data) : { ...FALLBACK_AUTO }
  const result: SourceAnalysis = { histogram, brightness, sharpness, darkRatio, brightRatio, flags, auto }
  analysisCache.set(source, result)
  return result
}
