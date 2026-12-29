// Adapted from MeowStarMap nikki-photostudio-plugin, a1c5a90b (MIT).
// Copyright (c) 2026 QianLu. See licenses/MeowStarMap.txt.
import {
  setCanvasSize,
  ellipsis,
  formatClock,
  formatDate,
  sourceHeight,
  sourceWidth,
  wrapText,
  type DecodedPhoto,
  type MediaFile,
  type PhotoExif,
  type PhotoSource
} from './shared.ts'

export interface CardData {
  date: string
  location: string
  camera: string
  device: string
}

export type CameraPart =
  | 'focal'
  | 'zoom'
  | 'aperture'
  | 'vignette'
  | 'filter'
  | 'filterStrength'
  | 'light'
  | 'lightStrength'
  | 'rotation'
  | 'exposure'
  | 'iso'

export interface CameraPartItem {
  key: CameraPart
  /** 勾选项文案，含数值（如「焦距 31mm」）；无数据时为「焦距 无数据」 */
  text: string
  available: boolean
}

import {FILTER_NAMES,LIGHT_NAMES} from '../../cameraNames.js'

/** 相机参数列表：固定列出全部项，缺数据的显示「无数据」 */
export function cameraPartItems(
  exif: PhotoExif | null,
  decoded: DecodedPhoto | null
): CameraPartItem[] {
  const items: CameraPartItem[] = []
  const camera = decoded?.camera
  const add = (key: CameraPart, label: string, value: string | null | undefined): void => {
    items.push({ key, text: value ? `${label} ${value}` : `${label} 无数据`, available: Boolean(value) })
  }
  const focal =
    camera && camera.focalLength > 0 ? `${Number(camera.focalLength).toFixed(0)}mm` : exif?.focalLength
  add('focal', '焦距', focal)
  add('zoom', '变焦', camera && camera.zoom > 0.1 ? `${Number(camera.zoom).toFixed(1)}×` : null)
  add('aperture', '光圈', camera?.aperture || exif?.aperture)
  add(
    'vignette',
    '晕影',
    camera && Number.isFinite(camera.vignette) ? `${Math.round(camera.vignette * 100)}%` : null
  )
  add(
    'filter',
    '滤镜',
    camera?.filterId ? (FILTER_NAMES[camera.filterId] ?? camera.filterId) : null
  )
  add(
    'filterStrength',
    '滤镜强度',
    camera && Number.isFinite(camera.filterStrength)
      ? `${Math.round(camera.filterStrength * 100)}%`
      : null
  )
  add('light', '灯光', camera?.lightId ? (LIGHT_NAMES[camera.lightId] ?? camera.lightId) : null)
  add(
    'lightStrength',
    '灯光强度',
    camera && Number.isFinite(camera.lightStrength)
      ? `${Math.round(camera.lightStrength * 100)}%`
      : null
  )
  add('rotation', '镜头旋转', Number.isFinite(camera?.rotation) ? `${Math.round(camera.rotation)}°` : null)
  add('exposure', '曝光', exif?.exposureTime)
  add('iso', 'ISO', exif?.iso ? String(exif.iso) : null)
  return items
}

type CardStyle = 'frame' | 'watermark' | 'polaroid'


export function buildCardData(
  file: MediaFile,
  exif: PhotoExif | null,
  decoded: DecodedPhoto | null,
  options: { date: boolean; location: boolean; camera: boolean; device: boolean; cameraParts?: CameraPart[] }
): CardData {
  let date = ''
  if (Number.isFinite(decoded?.taken?.hour) && Number.isFinite(decoded?.taken?.minute)) {
    const clock = formatClock(decoded.taken.hour, decoded.taken.minute)
    const fileDay = formatDate(file.createdAt).split(' ')[0]
    date = fileDay ? `${fileDay} ${clock}` : Number.isFinite(decoded.taken.day) ? `第 ${decoded.taken.day} 天 ${clock}` : clock
  } else if (exif?.takenAt) {
    date = formatDate(exif.takenAt)
  } else {
    date = formatDate(file.createdAt)
  }

  const location = decoded?.place || decoded?.city || ''

  const cameraItems = cameraPartItems(exif, decoded)
  const enabledParts = new Set<CameraPart>(
    options.cameraParts ?? cameraItems.map((item) => item.key)
  )
  const cameraParts = cameraItems
    .filter((item) => item.available && enabledParts.has(item.key))
    .map((item) => item.text)

  const device = [exif?.make, exif?.model].filter(Boolean).join(' ')

  return {
    date: options.date ? date : '',
    location: options.location ? location : '',
    camera: options.camera ? cameraParts.join('  ') : '',
    device: options.device ? device : ''
  }
}

export function drawPaw(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  angle: number,
  color: string
): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.ellipse(0, size * 0.2, size * 0.42, size * 0.32, 0, 0, Math.PI * 2)
  ctx.fill()
  for (const [tx, ty, tr] of [
    [-0.46, -0.16, 0.16],
    [-0.17, -0.42, 0.17],
    [0.17, -0.42, 0.17],
    [0.46, -0.16, 0.16]
  ]) {
    ctx.beginPath()
    ctx.arc(tx * size, ty * size, tr * size, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

/** 手账底纸的装饰：横排手写曲线 + 爪印，压到很低的透明度，避免抢主体 */
function drawPaperDecor(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  inkColor: string,
  pawColor: string
): void {
  let seed = 20261209
  const rand = (): number => {
    seed = (seed * 9301 + 49297) % 233280
    return seed / 233280
  }

  const rows = Math.max(4, Math.round(height / 140))
  ctx.strokeStyle = inkColor
  ctx.lineCap = 'round'
  for (let row = 0; row < rows; row++) {
    const baseY = ((row + 0.5) / rows) * height
    const amplitude = 3 + rand() * 5
    const step = 26 + rand() * 10
    ctx.beginPath()
    ctx.lineWidth = 1.5 + rand() * 1.5
    for (let x = -20; x < width + 20; x += step) {
      const y = baseY + Math.sin(x / (34 + rand() * 18) + row) * amplitude
      if (x < 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.stroke()
  }

  const paws = 3 + Math.floor(rand() * 3)
  for (let i = 0; i < paws; i++) {
    drawPaw(
      ctx,
      rand() * width,
      rand() * height,
      40 + rand() * 60,
      (rand() - 0.5) * 0.8,
      pawColor
    )
  }
}

export function renderPolaroid(
  image: PhotoSource,
  file: MediaFile,
  data: CardData,
  theme: 'light' | 'dark',
  edge = 1800
): HTMLCanvasElement {
  const light = theme === 'light'
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')

  const photoW = 1800
  const photoH = Math.round((photoW * sourceHeight(image)) / sourceWidth(image))
  const side = Math.round(photoW * 0.055)
  const topPad = side
  const bottomPad = Math.round(photoW * 0.19)
  const cardW = photoW + side * 2
  const cardH = topPad + photoH + bottomPad
  const pagePad = Math.round(photoW * 0.09)
  const tilt = (-1.2 * Math.PI) / 180
  const cos = Math.abs(Math.cos(tilt))
  const sin = Math.abs(Math.sin(tilt))
  const boxW = cardW * cos + cardH * sin
  const boxH = cardW * sin + cardH * cos
  const pageW = Math.round(boxW + pagePad * 2)
  const pageH = Math.round(boxH + pagePad * 2)
  setCanvasSize(ctx,pageW,pageH,edge)

  const paper = light ? '#f2eadb' : '#161418'
  const cardColor = light ? '#fcf8f0' : '#242128'
  const ink = light ? '#3a332b' : '#f1eae0'
  const subInk = light ? 'rgba(58,51,43,.62)' : 'rgba(241,234,224,.62)'

  ctx.fillStyle = paper
  ctx.fillRect(0, 0, pageW, pageH)
  drawPaperDecor(
    ctx,
    pageW,
    pageH,
    light ? 'rgba(150,120,86,.10)' : 'rgba(220,205,185,.06)',
    light ? 'rgba(150,120,86,.13)' : 'rgba(220,205,185,.07)'
  )

  ctx.save()
  ctx.translate(pageW / 2, pageH / 2)
  ctx.rotate(tilt)

  const cut = Math.round(cardW * 0.07)
  const x0 = -cardW / 2
  const y0 = -cardH / 2
  ctx.shadowColor = light ? 'rgba(96,72,44,.30)' : 'rgba(0,0,0,.55)'
  ctx.shadowBlur = Math.round(photoW * 0.022)
  ctx.shadowOffsetY = Math.round(photoW * 0.009)
  ctx.beginPath()
  ctx.moveTo(x0, y0)
  ctx.lineTo(x0 + cardW, y0)
  ctx.lineTo(x0 + cardW, y0 + cardH - cut)
  ctx.lineTo(x0 + cardW - cut, y0 + cardH)
  ctx.lineTo(x0, y0 + cardH)
  ctx.closePath()
  ctx.fillStyle = cardColor
  ctx.fill()
  ctx.shadowColor = 'transparent'
  ctx.shadowBlur = 0
  ctx.shadowOffsetY = 0

  // 右下角翻折：露出纸背，折线处压一道浅阴影
  ctx.beginPath()
  ctx.moveTo(x0 + cardW, y0 + cardH - cut)
  ctx.lineTo(x0 + cardW - cut, y0 + cardH)
  ctx.lineTo(x0 + cardW - cut, y0 + cardH - cut)
  ctx.closePath()
  ctx.fillStyle = light ? '#eae1d0' : '#2e2a33'
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(x0 + cardW - cut, y0 + cardH - cut)
  ctx.lineTo(x0 + cardW - cut, y0 + cardH)
  ctx.strokeStyle = light ? 'rgba(120,96,66,.25)' : 'rgba(0,0,0,.4)'
  ctx.lineWidth = Math.max(2, Math.round(photoW * 0.002))
  ctx.stroke()

  const px = x0 + side
  const py = y0 + topPad
  const scale = Math.max(photoW / sourceWidth(image), photoH / sourceHeight(image))
  const dw = sourceWidth(image) * scale
  const dh = sourceHeight(image) * scale
  ctx.save()
  ctx.beginPath()
  ctx.rect(px, py, photoW, photoH)
  ctx.clip()
  ctx.drawImage(image, px + (photoW - dw) / 2, py + (photoH - dh) / 2, dw, dh)
  ctx.restore()

  const capTop = py + photoH
  const capLeft = px
  const capWidth = photoW
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = ink
  ctx.font = `700 ${Math.round(photoW * 0.034)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillText(
    ellipsis(ctx, data.date, capWidth),
    capLeft,
    capTop + bottomPad * 0.42
  )
  const meta = [data.location, data.camera, data.device].filter(Boolean).join('   ·   ')
  if (meta) {
    ctx.fillStyle = subInk
    ctx.font = `400 ${Math.round(photoW * 0.021)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
    const metaLines = wrapText(ctx, meta, capWidth, 2)
    const metaStart = capTop + bottomPad * (metaLines.length > 1 ? 0.56 : 0.66)
    const metaStep = bottomPad * 0.14
    metaLines.forEach((text, index) => ctx.fillText(text, capLeft, metaStart + index * metaStep))
  }
  ctx.textAlign = 'right'
  ctx.fillStyle = light ? 'rgba(58,51,43,.38)' : 'rgba(241,234,224,.4)'
  ctx.font = `500 ${Math.round(photoW * 0.017)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillText(
    'PHOTO STUDIO · 喵星图',
    px + photoW - Math.round(photoW * 0.03),
    capTop + bottomPad * 0.88
  )
  ctx.restore()
  return canvas
}

export function renderCard(
  image: PhotoSource,
  file: MediaFile,
  data: CardData,
  style: CardStyle,
  theme: 'light' | 'dark',
  edge = 1800
): HTMLCanvasElement {
  if (style === 'polaroid') return renderPolaroid(image, file, data, theme, edge)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  const light = theme === 'light'
  const metaText = [data.location, data.camera, data.device].filter(Boolean).join('  ·  ')
  const brand = 'PHOTO STUDIO  ·  喵星图'

  if (style === 'frame') {
    // 按原图比例布局（长边 1600）：竖屏走竖版，不做横版裁剪
    const longEdge = 1600
    const ratio = sourceHeight(image) / Math.max(1, sourceWidth(image))
    const photoW = ratio >= 1 ? Math.max(1, Math.round(longEdge / ratio)) : longEdge
    const photoH = ratio >= 1 ? longEdge : Math.max(1, Math.round(longEdge * ratio))
    const pad = Math.max(40, Math.round(photoW * 0.045))
    const brandSize = Math.max(16, Math.round(photoW / 72))
    const dateSize = Math.max(34, Math.round(photoW / 28))
    const metaSize = Math.max(18, Math.round(photoW / 57))
    const caption = Math.max(180, Math.round(photoW * 0.2))
    const metaStep = Math.round(metaSize * 1.45)
    const pageW = photoW
    const pageH = photoH + caption
    setCanvasSize(ctx,pageW,pageH,edge)
    ctx.fillStyle = light ? '#f7f2ea' : '#121216'
    ctx.fillRect(0, 0, pageW, pageH)
    ctx.drawImage(image, 0, 0, photoW, photoH)

    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = light ? '#8a7355' : 'rgba(240,226,198,.85)'
    ctx.font = `600 ${brandSize}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
    ctx.fillText(brand, pad, photoH + Math.round(caption * 0.2))

    ctx.fillStyle = light ? '#2b2622' : '#f5f2ec'
    ctx.font = `700 ${dateSize}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
    ctx.fillText(
      ellipsis(ctx, data.date, photoW - pad * 2),
      pad,
      photoH + Math.round(caption * 0.456)
    )

    ctx.font = `400 ${metaSize}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
    ctx.fillStyle = light ? 'rgba(43,38,34,.72)' : 'rgba(245,242,236,.72)'
    if (metaText) {
      const metaLines = wrapText(ctx, metaText, photoW - pad * 2, 2)
      const metaTop = photoH + Math.round(caption * 0.6375)
      metaLines.forEach((text, index) =>
        ctx.fillText(text, pad, metaTop + index * metaStep)
      )
    }
    return canvas
  }

  const width = 2000
  const height = Math.round((width * sourceHeight(image)) / sourceWidth(image))
  const pageW = width
  const pageH = height
  setCanvasSize(ctx,pageW,pageH,edge)
  ctx.drawImage(image, 0, 0, width, height)

  const gradient = ctx.createLinearGradient(0, height * 0.52, 0, height)
  gradient.addColorStop(0, 'rgba(0,0,0,0)')
  gradient.addColorStop(1, light ? 'rgba(10,8,6,.68)' : 'rgba(0,0,0,.78)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, height * 0.52, width, height * 0.48)

  const margin = Math.round(width * 0.045)
  const base = height - margin
  const brandSize = Math.round(width / 72)
  const dateSize = Math.round(width / 38)
  const metaMax = Math.round(width / 58)
  const metaMin = Math.round(width / 90)
  ctx.textBaseline = 'alphabetic'
  ctx.shadowColor = 'rgba(0,0,0,.35)'
  ctx.shadowBlur = 12

  // 信息行按内容量自适应：内容少时放大到画满两行以内，内容多时缩小，避免小字挤在一起
  let metaSize = metaText ? metaMax : Math.round(width / 66)
  let metaLines: string[] = []
  if (metaText) {
    for (;;) {
      ctx.font = `${metaSize}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
      metaLines = wrapText(ctx, metaText, width - margin * 2, 2)
      const truncated = metaLines[metaLines.length - 1]?.endsWith('…') ?? false
      if (!truncated || metaSize <= metaMin) break
      metaSize = Math.max(metaMin, metaSize - Math.max(2, Math.round(width / 500)))
    }
  }
  const metaLineHeight = Math.round(metaSize * 1.45)
  const metaTop = base - metaLineHeight * Math.max(0, metaLines.length - 1)
  const dateBaseline = metaTop - Math.round(metaSize * 2.1)
  const brandBaseline = dateBaseline - Math.round(dateSize * 1.15)

  ctx.fillStyle = 'rgba(255,255,255,.8)'
  ctx.font = `${brandSize}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillText(brand, margin, brandBaseline)

  ctx.fillStyle = '#ffffff'
  ctx.font = `700 ${dateSize}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillText(ellipsis(ctx, data.date, width - margin * 2), margin, dateBaseline)

  ctx.font = `${metaSize}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillStyle = 'rgba(255,255,255,.85)'
  metaLines.forEach((text, index) =>
    ctx.fillText(text, margin, metaTop + index * metaLineHeight)
  )
  return canvas
}
