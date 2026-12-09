import {
  ellipsis,
  formatClock,
  formatDate,
  sourceHeight,
  sourceWidth,
  type DecodedPhoto,
  type MediaFile,
  type PhotoExif,
  type PhotoSource
} from './shared'
import { placeNameFor } from './place-name'

export interface CardData {
  date: string
  location: string
  camera: string
  device: string
}

type CardStyle = 'frame' | 'watermark' | 'polaroid'


export function buildCardData(
  file: MediaFile,
  exif: PhotoExif | null,
  decoded: DecodedPhoto | null,
  options: { date: boolean; location: boolean; camera: boolean; device: boolean }
): CardData {
  let date = ''
  if (decoded?.taken) {
    const clock = formatClock(decoded.taken.hour, decoded.taken.minute)
    const fileDay = formatDate(file.createdAt).split(' ')[0]
    date = fileDay ? `${fileDay} ${clock}` : `第 ${decoded.taken.day} 天 ${clock}`
  } else if (exif?.takenAt) {
    date = formatDate(exif.takenAt)
  } else {
    date = formatDate(file.createdAt)
  }

  let location = ''
  if (decoded?.location) {
    const place = placeNameFor(decoded.worldId, decoded.location.x, decoded.location.y)
    if (place) {
      location = place
    } else {
      const world = decoded.worldId ? `世界 ${decoded.worldId} · ` : ''
      location = `${world}${decoded.location.x.toFixed(0)}, ${decoded.location.y.toFixed(0)}`
    }
  }

  const cameraParts: string[] = []
  const decodedCamera = decoded?.camera
  if (decodedCamera && decodedCamera.focalLength > 0) {
    cameraParts.push(`焦距 ${decodedCamera.focalLength.toFixed(0)}mm`)
  } else if (exif?.focalLength) {
    cameraParts.push(`焦距 ${exif.focalLength}`)
  }
  if (decodedCamera && decodedCamera.zoom > 0.1) {
    cameraParts.push(`变焦 ${decodedCamera.zoom.toFixed(1)}×`)
  }
  const aperture = decodedCamera?.aperture || exif?.aperture
  if (aperture) cameraParts.push(`光圈 ${aperture}`)
  if (decodedCamera && decodedCamera.vignette !== null && decodedCamera.vignette > 0) {
    cameraParts.push(`晕影 ${Math.round(decodedCamera.vignette * 100)}%`)
  }
  if (exif?.exposureTime) cameraParts.push(`曝光 ${exif.exposureTime}`)
  if (exif?.iso) cameraParts.push(`ISO ${exif.iso}`)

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
  theme: 'light' | 'dark'
): HTMLCanvasElement {
  const light = theme === 'light'
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')

  const photoW = Math.min(1800, Math.max(640, sourceWidth(image)))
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
  canvas.width = Math.round(boxW + pagePad * 2)
  canvas.height = Math.round(boxH + pagePad * 2)

  const paper = light ? '#f2eadb' : '#161418'
  const cardColor = light ? '#fcf8f0' : '#242128'
  const ink = light ? '#3a332b' : '#f1eae0'
  const subInk = light ? 'rgba(58,51,43,.62)' : 'rgba(241,234,224,.62)'

  ctx.fillStyle = paper
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  drawPaperDecor(
    ctx,
    canvas.width,
    canvas.height,
    light ? 'rgba(150,120,86,.10)' : 'rgba(220,205,185,.06)',
    light ? 'rgba(150,120,86,.13)' : 'rgba(220,205,185,.07)'
  )

  ctx.save()
  ctx.translate(canvas.width / 2, canvas.height / 2)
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
    ellipsis(ctx, data.date || file.fileName, capWidth),
    capLeft,
    capTop + bottomPad * 0.42
  )
  const meta = [data.location, data.camera, data.device].filter(Boolean).join('   ·   ')
  if (meta) {
    ctx.fillStyle = subInk
    ctx.font = `400 ${Math.round(photoW * 0.021)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
    ctx.fillText(ellipsis(ctx, meta, capWidth), capLeft, capTop + bottomPad * 0.66)
  }
  ctx.textAlign = 'right'
  ctx.fillStyle = light ? 'rgba(58,51,43,.38)' : 'rgba(241,234,224,.4)'
  ctx.font = `500 ${Math.round(photoW * 0.017)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillText(
    'INFINITY NIKKI · 喵星图',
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
  theme: 'light' | 'dark'
): HTMLCanvasElement {
  if (style === 'polaroid') return renderPolaroid(image, file, data, theme)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  const light = theme === 'light'
  const metaText = [data.location, data.camera, data.device].filter(Boolean).join('  ·  ')
  const brand = 'INFINITY NIKKI  ·  喵星图'

  if (style === 'frame') {
    const width = 1600
    const photoHeight = 1056
    const caption = 320
    canvas.width = width
    canvas.height = photoHeight + caption
    ctx.fillStyle = light ? '#f7f2ea' : '#121216'
    ctx.fillRect(0, 0, canvas.width, canvas.height)

    const scale = Math.max(width / sourceWidth(image), photoHeight / sourceHeight(image))
    const dw = sourceWidth(image) * scale
    const dh = sourceHeight(image) * scale
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, width, photoHeight)
    ctx.clip()
    ctx.drawImage(image, (width - dw) / 2, (photoHeight - dh) / 2, dw, dh)
    ctx.restore()

    ctx.textBaseline = 'alphabetic'
    ctx.fillStyle = light ? '#8a7355' : 'rgba(240,226,198,.85)'
    ctx.font = '600 22px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif'
    ctx.fillText(brand, 72, photoHeight + 64)

    ctx.fillStyle = light ? '#2b2622' : '#f5f2ec'
    ctx.font = '700 58px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif'
    ctx.fillText(ellipsis(ctx, data.date || file.fileName, width - 144), 72, photoHeight + 146)

    ctx.font = '400 28px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif'
    ctx.fillStyle = light ? 'rgba(43,38,34,.72)' : 'rgba(245,242,236,.72)'
    if (metaText) ctx.fillText(ellipsis(ctx, metaText, width - 144), 72, photoHeight + 204)

    ctx.fillStyle = light ? 'rgba(43,38,34,.16)' : 'rgba(245,242,236,.18)'
    ctx.fillRect(72, photoHeight + 246, width - 144, 1)

    ctx.fillStyle = light ? 'rgba(43,38,34,.5)' : 'rgba(245,242,236,.5)'
    ctx.font = '400 22px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif'
    const resolution = file.width && file.height ? `${file.width} × ${file.height}` : ''
    ctx.fillText(ellipsis(ctx, [resolution, file.fileName].filter(Boolean).join('   '), width - 144), 72, photoHeight + 288)
    return canvas
  }

  const width = Math.min(2000, Math.max(1200, sourceWidth(image)))
  const height = Math.round((width * sourceHeight(image)) / sourceWidth(image))
  canvas.width = width
  canvas.height = height
  ctx.drawImage(image, 0, 0, width, height)

  const gradient = ctx.createLinearGradient(0, height * 0.52, 0, height)
  gradient.addColorStop(0, 'rgba(0,0,0,0)')
  gradient.addColorStop(1, light ? 'rgba(10,8,6,.68)' : 'rgba(0,0,0,.78)')
  ctx.fillStyle = gradient
  ctx.fillRect(0, height * 0.52, width, height * 0.48)

  const margin = Math.round(width * 0.045)
  const base = height - margin
  ctx.textBaseline = 'alphabetic'
  ctx.shadowColor = 'rgba(0,0,0,.35)'
  ctx.shadowBlur = 12
  ctx.fillStyle = 'rgba(255,255,255,.8)'
  ctx.font = `${Math.round(width / 72)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillText(brand, margin, base - Math.round(width / 22))

  ctx.fillStyle = '#ffffff'
  ctx.font = `700 ${Math.round(width / 38)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillText(ellipsis(ctx, data.date || file.fileName, width - margin * 2), margin, base - Math.round(width / 46))

  ctx.font = `${Math.round(width / 66)}px "HarmonyOS Sans SC", "Microsoft YaHei", sans-serif`
  ctx.fillStyle = 'rgba(255,255,255,.85)'
  if (metaText) ctx.fillText(ellipsis(ctx, metaText, width - margin * 2), margin, base)
  return canvas
}
