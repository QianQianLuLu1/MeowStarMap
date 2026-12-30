import type { PhotoEdit } from './photo-edit'

export interface GeometryBasis {
  rotate: 0 | 90 | 180 | 270
  flipX: boolean
  flipY: boolean
  crop: { x: number; y: number; w: number; h: number } | null
}

export type MaskGeometry = Pick<PhotoEdit, 'rotate' | 'flipX' | 'flipY' | 'crop'>

export const basisOf = (edit: MaskGeometry): GeometryBasis => ({
  rotate: edit.rotate,
  flipX: edit.flipX,
  flipY: edit.flipY,
  crop: edit.crop ? { ...edit.crop } : null
})

const FULL = { x: 0, y: 0, w: 1, h: 1 }
const clamp = (value: number, min = 0, max = 1): number => Math.min(max, Math.max(min, value))

/* 仿射矩阵 [a,b,e,c,d,f]：x' = ax+by+e，y' = cx+dy+f（均在 0..1 归一坐标内） */
type Mat = [number, number, number, number, number, number]
const IDENTITY: Mat = [1, 0, 0, 0, 1, 0]

function rotateMat(rotate: number): Mat {
  const r = ((rotate % 360) + 360) % 360
  if (r === 90) return [0, -1, 1, 1, 0, 0]
  if (r === 180) return [-1, 0, 1, 0, -1, 1]
  if (r === 270) return [0, 1, 0, -1, 0, 1]
  return IDENTITY
}

function mul(m: Mat, n: Mat): Mat {
  return [
    m[0] * n[0] + m[1] * n[3],
    m[0] * n[1] + m[1] * n[4],
    m[0] * n[2] + m[1] * n[5] + m[2],
    m[3] * n[0] + m[4] * n[3],
    m[3] * n[1] + m[4] * n[4],
    m[3] * n[2] + m[4] * n[5] + m[5]
  ]
}

function applyMat(m: Mat, x: number, y: number): [number, number] {
  return [m[0] * x + m[1] * y + m[2], m[3] * x + m[4] * y + m[5]]
}

function invertMat(m: Mat): Mat {
  const det = m[0] * m[4] - m[1] * m[3]
  if (!det) return IDENTITY
  const a = m[4] / det
  const b = -m[1] / det
  const c = -m[3] / det
  const d = m[0] / det
  return [a, b, -(a * m[2] + b * m[5]), c, d, -(c * m[2] + d * m[5])]
}

/** 源图归一坐标 → 显示（旋转/翻转/裁切后）归一坐标，与 renderEdited 的 Canvas 变换一致 */
export function sourceToOutputMat(geometry: MaskGeometry): Mat {
  let m = rotateMat(geometry.rotate)
  if (geometry.flipX) m = mul([-1, 0, 1, 0, 1, 0], m)
  if (geometry.flipY) m = mul([1, 0, 0, 0, -1, 1], m)
  const crop = geometry.crop ?? FULL
  const w = Math.max(1e-4, crop.w)
  const h = Math.max(1e-4, crop.h)
  m = mul([1 / w, 0, -crop.x / w, 0, 1 / h, -crop.y / h], m)
  return m
}

export function sourceToOutput(geometry: MaskGeometry, x: number, y: number): [number, number] {
  return applyMat(sourceToOutputMat(geometry), x, y)
}

export function outputToSource(geometry: MaskGeometry, x: number, y: number): [number, number] {
  return applyMat(invertMat(sourceToOutputMat(geometry)), x, y)
}

/** 显示坐标下的参考尺寸（未裁切整图在当前缩放下的短边），用于画笔半径换算 */
export function referenceSize(geometry: MaskGeometry, w: number, h: number): number {
  const crop = geometry.crop ?? FULL
  return Math.min(w / Math.max(1e-4, crop.w), h / Math.max(1e-4, crop.h))
}

/* ------------------------------ 蒙版栅格化 ------------------------------ */

function segment(
  alpha: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  erase: boolean
): void {
  const dx = x1 - x0
  const dy = y1 - y0
  const d = dx * dx + dy * dy
  const top = Math.max(0, Math.floor(Math.min(y0, y1) - r - 1))
  const bottom = Math.min(h, Math.ceil(Math.max(y0, y1) + r + 1))
  const left = Math.max(0, Math.floor(Math.min(x0, x1) - r - 1))
  const right = Math.min(w, Math.ceil(Math.max(x0, x1) + r + 1))
  const radius2 = (r + 0.5) ** 2
  for (let j = top; j < bottom; j++) {
    const y = j + 0.5 - y0
    for (let i = left; i < right; i++) {
      const x = i + 0.5 - x0
      const t = d ? clamp((x * dx + y * dy) / d) : 0
      const dd = (x - t * dx) ** 2 + (y - t * dy) ** 2
      if (dd > radius2) continue
      const k = j * w + i
      const c = Math.round(255 * clamp(r + 0.5 - Math.sqrt(dd)))
      alpha[k] = erase ? Math.min(255 - c, alpha[k]) : Math.max(c, alpha[k])
    }
  }
}

function polygon(mask: Uint8Array, points: Array<[number, number]>, w: number, h: number): void {
  for (let y = 0; y < h; y++) {
    const hits: number[] = []
    const v = y + 0.5
    for (let i = 0; i < points.length; i++) {
      const [x0, y0] = points[i]
      const [x1, y1] = points[(i + 1) % points.length]
      if (y0 > v !== y1 > v) hits.push(x0 + ((v - y0) * (x1 - x0)) / (y1 - y0))
    }
    hits.sort((a, b) => a - b)
    for (let i = 0; i + 1 < hits.length; i += 2) {
      const from = clamp(Math.round(hits[i]), 0, w)
      const to = clamp(Math.round(hits[i + 1]), 0, w)
      if (to > from) mask.fill(255, y * w + from, y * w + to)
    }
  }
}

function decodeBase64(data: string): Uint8Array {
  const binary = atob(data)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

/** 方形主体 matte 从生成时的几何 basis 映射到当前显示几何；旧草稿固定 320 网格 */
export function rasterMatteMatte(
  matte: string,
  basis: GeometryBasis | undefined,
  geometry: MaskGeometry,
  w: number,
  h: number,
  gridSize = 320
): Uint8Array {
  const out = new Uint8Array(w * h)
  let data: Uint8Array
  try {
    data = decodeBase64(matte)
  } catch {
    return out
  }
  const grid = Number.isSafeInteger(gridSize) && gridSize > 0 ? gridSize : 320
  if (data.length !== grid * grid) return out
  const toBasis = mul(sourceToOutputMat(basis ?? { rotate: 0, flipX: false, flipY: false, crop: null }), invertMat(sourceToOutputMat(geometry)))
  // 每个输出像素中心 → basis 归一坐标 → 方形网格双线性采样
  const [ax, bx, ex, ay, by, ey] = toBasis
  const sx = 1 / w
  const sy = 1 / h
  for (let j = 0; j < h; j++) {
    const ny = (j + 0.5) * sy
    const rowU = Math.fround(bx * ny + ex)
    const rowV = Math.fround(by * ny + ey)
    for (let i = 0; i < w; i++) {
      const nx = (i + 0.5) * sx
      const u = (ax * nx + rowU) * grid
      const v = (ay * nx + rowV) * grid
      if (u < 0 || v < 0 || u >= grid || v >= grid) continue
      const a = clamp(u - 0.5, 0, grid - 1)
      const b = clamp(v - 0.5, 0, grid - 1)
      const k = (b | 0) * grid + (a | 0)
      const rightStep = a >= grid - 1 ? 0 : 1
      const downStep = b >= grid - 1 ? 0 : grid
      const fx = a % 1
      const fy = b % 1
      out[j * w + i] = Math.round(
        (data[k] * (1 - fx) + data[k + rightStep] * fx) * (1 - fy) +
          (data[k + downStep] * (1 - fx) + data[k + downStep + rightStep] * fx) * fy
      )
    }
  }
  return out
}

export interface MaskStroke {
  points: number[]
  size: number
  erase?: boolean
}

export interface LocalEdits {
  exposure?: number
  contrast?: number
  saturation?: number
  temperature?: number
  hsl?: PhotoEdit['hsl']
}

export interface LocalLayer {
  id: string
  name: string
  type: 'brush' | 'polygon' | 'linear' | 'radial' | 'subject' | 'background'
  hidden?: boolean
  invert?: boolean
  feather: number
  opacity: number
  edits: LocalEdits
  strokes: MaskStroke[]
  points?: number[]
  line?: number[] | null
  matte?: string
  matteSize?: number
  basis?: GeometryBasis
}

export interface HealPatch {
  /** 源图像素坐标与尺寸（用于贴回源图） */
  x: number
  y: number
  w: number
  h: number
  /** 补丁栅格像素尺寸（≤512） */
  pw: number
  ph: number
  /** base64 RGBA(pw*ph*4)，alpha 为消除蒙版 */
  rgba: string
}

export function rasterPolygonMask(
  points: number[],
  geometry: MaskGeometry,
  w: number,
  h: number
): Uint8Array {
  const mask = new Uint8Array(w * h)
  if (points.length < 6) return mask
  const m = sourceToOutputMat(geometry)
  const projected: Array<[number, number]> = []
  for (let i = 0; i + 1 < points.length; i += 2) {
    const [px, py] = applyMat(m, points[i], points[i + 1])
    projected.push([px * w, py * h])
  }
  polygon(mask, projected, w, h)
  return mask
}

export function rasterBrushMask(
  strokes: MaskStroke[],
  geometry: MaskGeometry,
  w: number,
  h: number
): Uint8Array {
  const mask = new Uint8Array(w * h)
  const m = sourceToOutputMat(geometry)
  const factor = referenceSize(geometry, w, h) / 200
  let count = 0
  for (const stroke of strokes) {
    if (++count > 4096) throw new Error('画笔笔画过多')
    const points: Array<[number, number]> = []
    for (let i = 0; i + 1 < stroke.points.length; i += 2) {
      const [px, py] = applyMat(m, stroke.points[i], stroke.points[i + 1])
      points.push([px * w, py * h])
    }
    if (!points.length) continue
    const r = clamp(stroke.size, 0.1, 100) * factor
    if (points.length === 1) {
      segment(mask, w, h, points[0][0], points[0][1], points[0][0], points[0][1], r, !!stroke.erase)
      continue
    }
    for (let i = 0; i < points.length; i++) {
      const prev = points[Math.max(0, i - 1)]
      segment(mask, w, h, prev[0], prev[1], points[i][0], points[i][1], r, !!stroke.erase)
    }
  }
  return mask
}

export function rasterLocalMask(layer: LocalLayer, geometry: MaskGeometry, w: number, h: number): Uint8Array {
  let mask: Uint8Array
  if (layer.type === 'brush') {
    mask = rasterBrushMask(layer.strokes, geometry, w, h)
    if (layer.invert) invertMask(mask)
    return mask
  }
  if (layer.type === 'polygon' && layer.points && layer.points.length >= 6) {
    mask = rasterPolygonMask(layer.points, geometry, w, h)
  } else if ((layer.type === 'subject' || layer.type === 'background') && layer.matte) {
    mask = rasterMatteMatte(layer.matte, layer.basis, geometry, w, h, layer.matteSize)
  } else if ((layer.type === 'linear' || layer.type === 'radial') && layer.line && layer.line.length === 4) {
    mask = new Uint8Array(w * h)
    const m = sourceToOutputMat(geometry)
    const [x, y] = applyMat(m, layer.line[0], layer.line[1])
    const [u, v] = applyMat(m, layer.line[2], layer.line[3])
    const x0 = x * w
    const y0 = y * h
    const x1 = u * w
    const y1 = v * h
    const dx = x1 - x0
    const dy = y1 - y0
    const d = dx * dx + dy * dy
    if (d > 0) {
      for (let j = 0; j < h; j++) {
        const b = j + 0.5 - y0
        for (let i = 0; i < w; i++) {
          const a = i + 0.5 - x0
          const t = layer.type === 'linear' ? (a * dx + b * dy) / d : 1 - Math.sqrt((a * a + b * b) / d)
          mask[j * w + i] = Math.round(255 * clamp(t))
        }
      }
    }
  } else {
    mask = new Uint8Array(w * h)
  }
  if (layer.invert) invertMask(mask)
  return mask
}

export function invertMask(mask: Uint8Array): void {
  for (let i = 0; i < mask.length; i++) mask[i] = 255 - mask[i]
}

/** 单通道蒙版模糊（羽化），r 为盒式半径 */
export function blurMask(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const r = Math.round(radius)
  if (r < 1) return mask
  const tmp = new Uint8Array(mask.length)
  const out = new Uint8Array(mask.length)
  const win = r * 2 + 1
  for (let y = 0; y < h; y++) {
    let sum = 0
    const row = y * w
    for (let x = -r; x < w; x++) {
      if (x + r < w) sum += mask[row + x + r]
      if (x - r - 1 >= 0) sum -= mask[row + x - r - 1]
      if (x >= 0) tmp[row + x] = sum / Math.min(win, x + r + 1)
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0
    for (let y = -r; y < h; y++) {
      if (y + r < h) sum += tmp[(y + r) * w + x]
      if (y - r - 1 >= 0) sum -= tmp[(y - r - 1) * w + x]
      if (y >= 0) out[y * w + x] = sum / Math.min(win, y + r + 1)
    }
  }
  return out
}
