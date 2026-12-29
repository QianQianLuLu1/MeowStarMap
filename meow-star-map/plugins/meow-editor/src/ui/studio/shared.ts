// Adapted from MeowStarMap nikki-photostudio-plugin, a1c5a90b (MIT).
// Copyright (c) 2026 QianLu. See licenses/MeowStarMap.txt.
export interface MediaFile {
  id: number
  filePath: string
  fileName: string
  width: number | null
  height: number | null
  createdAt: string
  thumbnailPath?: string | null
  fileType?: 'image' | 'video' | null
  duration?: number | null
}

export interface PhotoExif {
  make: string | null
  model: string | null
  lens?: string | null
  iso: number | null
  aperture: string | null
  exposureTime: string | null
  focalLength: string | null
  takenAt: string | null
}

export interface PhotoMeta {
  width: number | null
  height: number | null
  exif: PhotoExif | null
}

export interface DecodedPhoto {
  taken: { day: number; hour: number; minute: number; second: number } | null
  location: { x: number; y: number; z: number } | null
  worldId: number | null
  /** 解码器给出的「世界 · 地点」完整地点名 */
  place?: string | null
  /** 解码器给出的城市名（世界名） */
  city?: string | null
  camera: {
    focalLength: number
    aperture: string | null
    zoom: number
    vignette: number | null
    filterId: string | null
    filterStrength: number | null
    lightId: string | null
    lightStrength: number | null
    rotation: number
  } | null
  /** 解码器顺带返回的 EXIF（格式与宿主 media:get-metadata 一致） */
  exif?: PhotoExif | null
}

export type PhotoSource = HTMLImageElement | HTMLCanvasElement

export function sourceWidth(source: PhotoSource): number {
  return source instanceof HTMLCanvasElement ? source.width : source.naturalWidth
}

export function sourceHeight(source: PhotoSource): number {
  return source instanceof HTMLCanvasElement ? source.height : source.naturalHeight
}

/** 单张图片的手动调整：zoom 为相对铺满(cover)的倍率，dx/dy 为相对单元格宽高的偏移 */
export interface ImageAdjustment {
  zoom: number
  dx: number
  dy: number
  /** 顺时针旋转角度（度）；旋转后自动放大到无空隙 */
  rotation?: number
  /** 水平镜像 */
  flipX?: boolean
  flipY?: boolean
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function drawCover(
  ctx: CanvasRenderingContext2D,
  image: PhotoSource,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  adjust?: ImageAdjustment
): void {
  const zoom = adjust?.zoom ?? 1
  const rotation = ((adjust?.rotation ?? 0) * Math.PI) / 180
  const cos = Math.abs(Math.cos(rotation))
  const sin = Math.abs(Math.sin(rotation))
  const imgW = sourceWidth(image)
  const imgH = sourceHeight(image)
  // Project the cell into the image axes. Clamp panning there, including
  // for diagonal rotations, so even the farthest corner stays covered.
  const boxW = width * cos + height * sin
  const boxH = width * sin + height * cos
  const scale = Math.max(boxW / imgW, boxH / imgH) * zoom
  const dw = imgW * scale
  const dh = imgH * scale
  const lx = Math.max(0, (dw - boxW) / 2), ly = Math.max(0, (dh - boxH) / 2)
  const s = Math.sin(rotation), c = Math.cos(rotation)
  const ax = (adjust?.dx ?? 0) * width, ay = (adjust?.dy ?? 0) * height
  const u = clamp(ax * c + ay * s, -lx, lx), v = clamp(ay * c - ax * s, -ly, ly)
  const dx = u * c - v * s, dy = u * s + v * c
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, width, height, radius)
  ctx.clip()
  ctx.translate(x + width / 2 + dx, y + height / 2 + dy)
  if (rotation !== 0) ctx.rotate(rotation)
  ctx.scale(adjust?.flipX ? -1 : 1, adjust?.flipY ? -1 : 1)
  ctx.drawImage(image, -dw / 2, -dh / 2, dw, dh)
  ctx.restore()
}

export function ellipsis(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let value = text
  while (value.length > 1 && ctx.measureText(`${value}…`).width > maxWidth) {
    value = value.slice(0, -1)
  }
  return `${value}…`
}

/** 按空白切分后贪心换行；超出 maxLines 时把剩余内容压到末行并省略 */
export function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const tokens = text.split(/(\s+)/).filter((token) => token.length > 0)
  const lines: string[] = []
  let line = ''
  for (let i = 0; i < tokens.length; i++) {
    let token = tokens[i]
    if (!line) {
      if (/^\s+$/.test(token)) continue
      if (ctx.measureText(token).width > maxWidth) token = ellipsis(ctx, token, maxWidth)
    }
    const candidate = line + token
    if (!line || ctx.measureText(candidate.trimEnd()).width <= maxWidth) {
      line = candidate
      continue
    }
    lines.push(line.trimEnd())
    line = ''
    if (lines.length === maxLines) {
      let rest = ''
      for (let j = i; j < tokens.length; j++) rest += tokens[j]
      lines[maxLines - 1] = ellipsis(ctx, `${lines[maxLines - 1]}${rest.trim()}`, maxWidth)
      return lines
    }
    i--
  }
  if (line.trim()) lines.push(line.trimEnd())
  return lines
}

export function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}.${pad2(date.getMonth() + 1)}.${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function formatClock(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`
}

// Draw the same logical page directly at the requested resolution.
export function setCanvasSize(ctx: CanvasRenderingContext2D, w:number, h:number, edge:number) {
  const scale = edge / Math.max(w,h)
  ctx.canvas.width = Math.max(1, Math.round(w*scale))
  ctx.canvas.height = Math.max(1, Math.round(h*scale))
  ctx.scale(scale,scale)
  ctx.imageSmoothingQuality = 'high'
}
