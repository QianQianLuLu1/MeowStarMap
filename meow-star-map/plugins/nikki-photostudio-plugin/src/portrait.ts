import { clamp, loadImage, sourceHeight, sourceWidth, type PhotoSource } from './shared'

export type PortraitPart = 'skin' | 'eye' | 'lip'

export interface PortraitLayer {
  id: string
  part: PortraitPart
  /** 源图归一坐标（与主体蒙版一致的几何基准之前，即自动方向原图） */
  x: number
  y: number
  w: number
  h: number
  hidden?: boolean
  color?: string
  soften?: number
  detail?: number
  even?: number
  brighten?: number
  blush?: number
  warmth?: number
  clarity?: number
  size?: number
  tint?: number
  saturation?: number
}

export const PORTRAIT_PARTS: Record<PortraitPart, string> = {
  skin: '肤质',
  eye: '眼部',
  lip: '唇部'
}

export const PORTRAIT_CONTROLS: Record<PortraitPart, Array<[string, string, number?]>> = {
  skin: [
    ['soften', '自然磨皮'],
    ['detail', '保留细节'],
    ['even', '均匀肤色'],
    ['brighten', '美白提亮'],
    ['blush', '红润'],
    ['warmth', '冷暖', -100]
  ],
  eye: [
    ['brighten', '眼部提亮'],
    ['clarity', '眼神增强'],
    ['size', '微调大小', -100]
  ],
  lip: [
    ['tint', '唇色强度'],
    ['saturation', '唇色饱和度', -100],
    ['brighten', '明亮度', -100],
    ['size', '微调大小', -100]
  ]
}

export const MAX_PORTRAITS = 32
export const DEFAULT_LIP_COLOR = '#b04455'

export function portraitDefaults(part: PortraitPart): Partial<PortraitLayer> {
  const values: Partial<PortraitLayer> = {}
  for (const [key] of PORTRAIT_CONTROLS[part]) {
    ;(values as Record<string, number>)[key] = key === 'detail' ? 50 : 0
  }
  if (part === 'lip') values.color = DEFAULT_LIP_COLOR
  return values
}

export function newPortrait(
  part: PortraitPart,
  box: { x: number; y: number; w: number; h: number },
  index: number
): PortraitLayer {
  return {
    id: typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 8)}`,
    part,
    ...box,
    ...portraitDefaults(part)
  }
}

export function clampBox(box: { x: number; y: number; w: number; h: number }): {
  x: number
  y: number
  w: number
  h: number
} {
  const x = clamp(box.x, 0, 1)
  const y = clamp(box.y, 0, 1)
  const w = clamp(box.w, 0.001, 1 - x)
  const h = clamp(box.h, 0.001, 1 - y)
  return { x, y, w, h }
}

export interface PortraitPlacement {
  layer: PortraitLayer
  /** 输出像素坐标（与当前渲染画布一致） */
  box: { x: number; y: number; w: number; h: number }
}

type Rgba = Uint8ClampedArray

function sample(area: Rgba, width: number, height: number, x: number, y: number, c: number): number {
  const xx = Math.max(0, Math.min(width - 1, x))
  const yy = Math.max(0, Math.min(height - 1, y))
  const a = xx | 0
  const b = yy | 0
  const fx = xx - a
  const fy = yy - b
  const i = (b * width + a) * 4 + c
  const dx = a + 1 < width ? 4 : 0
  const dy = b + 1 < height ? width * 4 : 0
  return (area[i] * (1 - fx) + area[i + dx] * fx) * (1 - fy) + (area[i + dy] * (1 - fx) + area[i + dy + dx] * fx) * fy
}

function boxBlurArea(input: Rgba, width: number, height: number, radius: number): Rgba {
  const r = Math.max(1, Math.min(48, Math.round(radius)))
  const tmp = new Float32Array(input.length)
  const out = new Uint8ClampedArray(input.length)
  const win = r * 2 + 1
  for (let y = 0; y < height; y++) {
    const row = y * width * 4
    let a = 0
    let rr = 0
    let gg = 0
    let bb = 0
    for (let x = -r; x < width; x++) {
      if (x + r < width) {
        const i = row + (x + r) * 4
        const m = input[i + 3]
        a += m
        rr += input[i] * m
        gg += input[i + 1] * m
        bb += input[i + 2] * m
      }
      if (x - r - 1 >= 0) {
        const i = row + (x - r - 1) * 4
        const m = input[i + 3]
        a -= m
        rr -= input[i] * m
        gg -= input[i + 1] * m
        bb -= input[i + 2] * m
      }
      if (x < 0 || !a) continue
      const j = row + x * 4
      tmp[j] = rr / a
      tmp[j + 1] = gg / a
      tmp[j + 2] = bb / a
      tmp[j + 3] = a / Math.min(win, x + r + 1)
    }
  }
  for (let x = 0; x < width; x++) {
    let a = 0
    let rr = 0
    let gg = 0
    let bb = 0
    for (let y = -r; y < height; y++) {
      if (y + r < height) {
        const i = ((y + r) * width + x) * 4
        const m = tmp[i + 3]
        a += m
        rr += tmp[i] * m
        gg += tmp[i + 1] * m
        bb += tmp[i + 2] * m
      }
      if (y - r - 1 >= 0) {
        const i = ((y - r - 1) * width + x) * 4
        const m = tmp[i + 3]
        a -= m
        rr -= tmp[i] * m
        gg -= tmp[i + 1] * m
        bb -= tmp[i + 2] * m
      }
      if (y < 0 || !a) continue
      const j = (y * width + x) * 4
      out[j] = rr / a
      out[j + 1] = gg / a
      out[j + 2] = bb / a
      out[j + 3] = a / Math.min(win, y + r + 1)
    }
  }
  return out
}

const clampByte = (value: number): number => Math.max(0, Math.min(255, Math.round(value)))

/** 人像区域修饰：按椭圆羽化，直接写入 data；返回是否实际处理了区域 */
export function retouchPortraits(data: Rgba, width: number, height: number, placements: PortraitPlacement[]): boolean {
  let changed = false
  for (const { layer, box } of placements) {
    if (layer.hidden) continue
    const rx = (box.w * width) / 2
    const ry = (box.h * height) / 2
    const cx = box.x * width + rx
    const cy = box.y * height + ry
    if (rx < 1 || ry < 1) continue
    const x0 = Math.max(0, Math.floor(cx - rx))
    const x1 = Math.min(width, Math.ceil(cx + rx))
    const y0 = Math.max(0, Math.floor(cy - ry))
    const y1 = Math.min(height, Math.ceil(cy + ry))
    if (x1 <= x0 || y1 <= y0) continue
    const {
      soften = 0,
      detail = 50,
      even = 0,
      warmth = 0,
      blush = 0,
      clarity = 0,
      brighten = 0,
      size = 0,
      tint = 0,
      saturation = 0,
      color = layer.part === 'lip' ? DEFAULT_LIP_COLOR : '#b04455'
    } = layer
    if (![soften, even, warmth, blush, clarity, brighten, size, tint, saturation].some(Boolean)) continue
    const aw = x1 - x0
    const ah = y1 - y0
    const area = new Uint8ClampedArray(aw * ah * 4)
    for (let y = y0; y < y1; y++) {
      const from = (y * width + x0) * 4
      area.set(data.subarray(from, from + aw * 4), (y - y0) * aw * 4)
    }
    const smooth = soften || even || clarity
      ? boxBlurArea(area, aw, ah, Math.min(rx, ry) * (clarity ? 0.05 : 0.035))
      : null
    const target = [1, 3, 5].map((offset) => parseInt(color.slice(offset, offset + 2), 16))
    const offset = [warmth * 0.22 + blush * 0.22, -blush * 0.07, -warmth * 0.22 + blush * 0.025]
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const dx = x + 0.5 - cx
        const dy = y + 0.5 - cy
        const r = (dx / rx) ** 2 + (dy / ry) ** 2
        const i = (y * width + x) * 4
        const j = ((y - y0) * aw + (x - x0)) * 4
        if (r >= 1 || !data[i + 3]) continue
        const fade = Math.min(1, (1 - r) * 1.8)
        const influence = fade * fade * (3 - 2 * fade)
        const warp = size * 0.0016 * (1 - r) ** 2
        const luma = 0.299 * area[j] + 0.587 * area[j + 1] + 0.114 * area[j + 2]
        let edge = 0
        let base = 0
        if (smooth) {
          base = 0.299 * smooth[j] + 0.587 * smooth[j + 1] + 0.114 * smooth[j + 2]
          edge = 1 / (1 + ((luma - base) / (42 - detail * 0.3)) ** 2)
        }
        for (let c = 0; c < 3; c++) {
          const orig = area[j + c]
          let v = warp ? sample(area, aw, ah, x - x0 - dx * warp, y - y0 - dy * warp, c) : orig
          if (smooth) {
            const diff = smooth[j + c] - orig
            v += diff * (soften * 0.01 * edge - clarity * 0.012) + (diff - (base - luma)) * even * 0.01 * edge
          }
          v += (v - luma) * saturation * 0.01 + offset[c]
          v += (target[c] - v) * tint * 0.008
          v += brighten * 0.004 * (brighten > 0 ? 255 - v : v)
          data[i + c] = clampByte(orig + influence * (v - orig))
        }
      }
    }
    changed = true
  }
  return changed
}

export interface FaceBox {
  x: number
  y: number
  w: number
  h: number
  score: number
}

function isSkin(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (r <= 95 || g <= 40 || b <= 20 || max - min <= 15 || Math.abs(r - g) <= 15 || r <= g || r <= b) return false
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b
  return cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173
}

/**
 * 本机近似人脸检测：缩略图肤色连通区域，仅用于给出候选框（可再手动框选/调整）。
 * 不联网、不识别身份。
 */
export async function detectFaces(source: PhotoSource): Promise<FaceBox[]> {
  const sw = sourceWidth(source)
  const sh = sourceHeight(source)
  if (!sw || !sh) return []
  const scale = Math.min(1, 160 / Math.max(sw, sh))
  const w = Math.max(1, Math.round(sw * scale))
  const h = Math.max(1, Math.round(sh * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return []
  ctx.drawImage(source, 0, 0, w, h)
  const { data } = ctx.getImageData(0, 0, w, h)
  const mask = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const k = i * 4
    if (data[k + 3] > 40 && isSkin(data[k], data[k + 1], data[k + 2])) mask[i] = 1
  }
  const seen = new Uint8Array(w * h)
  const boxes: Array<{ x: number; y: number; w: number; h: number; count: number }> = []
  const stack: number[] = []
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || seen[i]) continue
    seen[i] = 1
    stack.length = 0
    stack.push(i)
    let minX = w
    let minY = h
    let maxX = 0
    let maxY = 0
    let count = 0
    while (stack.length) {
      const p = stack.pop() as number
      const x = p % w
      const y = (p / w) | 0
      count++
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const np = ny * w + nx
        if (mask[np] && !seen[np]) {
          seen[np] = 1
          stack.push(np)
        }
      }
    }
    if (count < w * h * 0.004) continue
    const bw = maxX - minX + 1
    const bh = maxY - minY + 1
    const aspect = bw / Math.max(1, bh)
    if (aspect < 0.55 || aspect > 1.9) continue
    const fill = count / (bw * bh)
    if (fill < 0.32) continue
    boxes.push({ x: minX / w, y: minY / h, w: bw / w, h: bh / h, count })
  }
  boxes.sort((a, b) => b.count - a.count)
  const result: FaceBox[] = []
  for (const box of boxes.slice(0, 5)) {
    const cx = box.x + box.w / 2
    const cy = box.y + box.h / 2
    // 肤色区域常只覆盖脸部中下部，按常见脸型向外扩一圈并上移少量
    const fw = Math.min(1, box.w * 1.22)
    const fh = Math.min(1, box.h * 1.38)
    const x = Math.max(0, Math.min(1 - fw, cx - fw / 2))
    const y = Math.max(0, Math.min(1 - fh, cy - fh * 0.56))
    const areaRatio = (fw * fh) / 1
    result.push({
      x,
      y,
      w: fw,
      h: fh,
      score: Math.max(0.35, Math.min(0.95, 0.35 + Math.min(0.45, areaRatio * 5) + (box.count / (box.w * w * box.h * h)) * 0.15))
    })
  }
  return result
}

export async function loadPortraitSource(source: PhotoSource): Promise<HTMLImageElement> {
  if (source instanceof HTMLImageElement) return source
  const image = await loadImage(source.toDataURL('image/png'))
  return image
}
