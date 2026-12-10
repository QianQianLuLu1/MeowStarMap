import bannerUrl from '../assets/launcher/banner.png'
import iconUrl from '../assets/launcher/icon.png'
import logoUrl from '../assets/launcher/logo.png'
import moreUrl from '../assets/launcher/more.png'
import pillUrl from '../assets/launcher/pill.png'
import railUrl from '../assets/launcher/rail.png'

export interface VideoTemplateDef {
  id: string
  name: string
  tagline: string
  render(ctx: CanvasRenderingContext2D, width: number, height: number): void
}

const ASSET_URLS = {
  banner: bannerUrl,
  icon: iconUrl,
  logo: logoUrl,
  more: moreUrl,
  pill: pillUrl,
  rail: railUrl
} as const
type AssetName = keyof typeof ASSET_URLS

const assets = {} as Record<AssetName, HTMLImageElement>
let loaded = 0
const ready = new Promise<void>((resolve) => {
  for (const name of Object.keys(ASSET_URLS) as AssetName[]) {
    const image = new Image()
    const done = (): void => {
      loaded += 1
      if (loaded === Object.keys(ASSET_URLS).length) resolve()
    }
    image.onload = done
    image.onerror = done
    image.src = ASSET_URLS[name]
    assets[name] = image
  }
})

export function videoAssetsReady(): Promise<void> {
  return ready
}

/** 参考 1280×720 的启动器界面；图片素材取自启动器资源，文字与图标按原版重绘保证清晰 */
const REF_W = 1280
const REF_H = 720
const FONT_STACK = '"Microsoft YaHei UI","Microsoft YaHei","PingFang SC",sans-serif'

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

function plusMark(ctx: CanvasRenderingContext2D, x: number, y: number, arm: number): void {
  ctx.beginPath()
  ctx.moveTo(x - arm, y)
  ctx.lineTo(x + arm, y)
  ctx.moveTo(x, y - arm)
  ctx.lineTo(x, y + arm)
  ctx.stroke()
}

function drawTopLeft(
  ctx: CanvasRenderingContext2D,
  s: number,
  version: string
): void {
  const iw = 20 * s
  const ih = 27 * s
  const icon = assets.icon
  if (icon?.complete && icon.naturalWidth > 0) {
    ctx.save()
    roundRect(ctx, 13 * s, 10 * s, iw, ih, 5 * s)
    ctx.clip()
    const cover = Math.max(iw / icon.naturalWidth, ih / icon.naturalHeight)
    const dw = icon.naturalWidth * cover
    const dh = icon.naturalHeight * cover
    ctx.drawImage(icon, 13 * s + (iw - dw) / 2, 10 * s + (ih - dh) / 2, dw, dh)
    ctx.restore()
  }
  ctx.save()
  ctx.font = `500 ${16 * s}px ${FONT_STACK}`
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = 'rgba(255,255,255,.94)'
  ctx.shadowColor = 'rgba(0,0,0,.4)'
  ctx.shadowBlur = 4 * s
  ctx.shadowOffsetY = 1 * s
  ctx.fillText(version, 44 * s, 36 * s)
  ctx.restore()
}

function drawChrome(ctx: CanvasRenderingContext2D, width: number, s: number): void {
  const X = (ref: number): number => width - (REF_W - ref) * s
  ctx.save()
  ctx.strokeStyle = 'rgba(255,255,255,.93)'
  ctx.fillStyle = 'rgba(255,255,255,.93)'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  ctx.fillRect(X(1070), 22 * s, 3 * s, 13 * s)
  ctx.fillRect(X(1084), 22 * s, 3 * s, 13 * s)

  ctx.lineWidth = 1.4 * s
  ctx.beginPath()
  ctx.arc(X(1120.5), 27 * s, 6.5 * s, Math.PI, 2 * Math.PI)
  ctx.stroke()
  roundRect(ctx, X(1111.5), 27.5 * s, 3.4 * s, 6.5 * s, 1.7 * s)
  ctx.fill()
  roundRect(ctx, X(1125.5), 27.5 * s, 3.4 * s, 6.5 * s, 1.7 * s)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(X(1126.5), 31 * s, 3 * s, 0.05 * Math.PI, 0.8 * Math.PI)
  ctx.stroke()

  ctx.lineWidth = 1.3 * s
  for (const y of [22, 28, 34]) {
    ctx.beginPath()
    ctx.moveTo(X(1166), y * s)
    ctx.lineTo(X(1184), y * s)
    ctx.stroke()
  }
  ctx.save()
  ctx.translate(X(1189.5), 28 * s)
  ctx.rotate(Math.PI / 4)
  ctx.fillRect(-1.7 * s, -1.7 * s, 3.4 * s, 3.4 * s)
  ctx.restore()

  ctx.lineWidth = 1.5 * s
  ctx.beginPath()
  ctx.moveTo(X(1209), 28.5 * s)
  ctx.lineTo(X(1227), 28.5 * s)
  ctx.stroke()

  ctx.lineWidth = 1.7 * s
  ctx.beginPath()
  ctx.moveTo(X(1241.5), 20 * s)
  ctx.lineTo(X(1257.5), 36 * s)
  ctx.moveTo(X(1257.5), 20 * s)
  ctx.lineTo(X(1241.5), 36 * s)
  ctx.stroke()
  ctx.restore()
}

function drawNotice(
  ctx: CanvasRenderingContext2D,
  nx: number,
  ny: number,
  s: number
): void {
  const px = (ref: number): number => nx + (ref - 34) * s
  const py = (ref: number): number => ny + (ref - 464) * s

  ctx.save()
  roundRect(ctx, nx, ny, 386 * s, 196 * s, 10 * s)
  ctx.fillStyle = 'rgba(255,255,255,.2)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,.42)'
  ctx.lineWidth = Math.max(1, s)
  ctx.stroke()

  ctx.strokeStyle = 'rgba(255,255,255,.9)'
  ctx.lineWidth = 1.2 * s
  plusMark(ctx, px(39), py(469), 3.5 * s)
  plusMark(ctx, px(415), py(469), 3.5 * s)
  plusMark(ctx, px(39), py(655), 3.5 * s)
  plusMark(ctx, px(415), py(655), 3.5 * s)

  roundRect(ctx, px(44), py(474), 366 * s, 176 * s, 6 * s)
  ctx.fillStyle = 'rgba(255,255,255,.9)'
  ctx.fill()

  ctx.save()
  roundRect(ctx, px(44), py(474), 366 * s, 176 * s, 6 * s)
  ctx.clip()
  ctx.fillStyle = 'rgba(246,239,231,.92)'
  ctx.fillRect(px(52), py(474), 354 * s, 38 * s)
  ctx.restore()

  const tabStripX = px(52)
  const cellW = 118.67 * s
  roundRect(ctx, px(56), py(478), 114.7 * s, 32 * s, 4 * s)
  const grad = ctx.createLinearGradient(px(56), 0, px(171), 0)
  grad.addColorStop(0, 'rgba(247,203,146,.95)')
  grad.addColorStop(1, 'rgba(238,171,110,.95)')
  ctx.fillStyle = grad
  ctx.fill()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.font = `500 ${16 * s}px ${FONT_STACK}`
  ctx.fillStyle = '#ffffff'
  ctx.fillText('公告', px(113.4), py(504))
  ctx.fillStyle = 'rgba(153,143,132,.92)'
  ctx.fillText('新闻', tabStripX + cellW * 1.5, py(504))
  ctx.fillText('活动', tabStripX + cellW * 2.5, py(504))

  ctx.textAlign = 'left'
  ctx.font = `400 ${13 * s}px ${FONT_STACK}`
  ctx.fillStyle = '#6b5e52'
  ctx.fillText('《无限暖暖》 机型配置说明', px(57), py(541))
  ctx.textAlign = 'right'
  ctx.font = `400 ${11.5 * s}px ${FONT_STACK}`
  ctx.fillStyle = '#b5aca2'
  ctx.fillText('11/25', px(403), py(541))

  ctx.strokeStyle = 'rgba(150,140,128,.45)'
  ctx.lineWidth = Math.max(1, s)
  ctx.setLineDash([2 * s, 3 * s])
  ctx.beginPath()
  ctx.moveTo(px(57), py(555))
  ctx.lineTo(px(403), py(555))
  ctx.stroke()
  ctx.setLineDash([])

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.font = `400 ${12.5 * s}px ${FONT_STACK}`
  ctx.fillStyle = '#b6ada2'
  ctx.fillText('点击查看更多 >', px(227), py(629))
  ctx.restore()
}

export const VIDEO_TEMPLATES: VideoTemplateDef[] = [
  {
    id: 'launcher',
    name: '无限暖暖启动器',
    tagline: '像素级复刻启动器 UI 风格',
    render(ctx, width, height) {
      if (width < 16 || height < 16) return
      const s = Math.min(width / REF_W, height / REF_H)
      const draw = (name: AssetName, x: number, y: number, w: number, h: number): void => {
        const image = assets[name]
        if (!image?.complete || image.naturalWidth === 0) return
        ctx.drawImage(image, x, y, w * s, h * s)
      }

      const bannerY = height * 0.3236
      draw('banner', 33 * s, bannerY, 388, 214)
      drawNotice(ctx, 34 * s, bannerY + 231 * s, s)
      draw('rail', width - 82 * s, height / 2 - 234 * s, 82, 468)
      draw('logo', 37 * s, 77 * s, 192, 89)

      draw('pill', width - 323 * s, height - 108 * s, 202, 57)
      ctx.save()
      ctx.font = `500 ${16.5 * s}px ${FONT_STACK}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = 'rgba(255,255,255,.98)'
      ctx.shadowColor = 'rgba(120,70,20,.4)'
      ctx.shadowBlur = 2 * s
      ctx.shadowOffsetY = 1 * s
      const spaced = ctx as CanvasRenderingContext2D & { letterSpacing?: string }
      spaced.letterSpacing = `${1.2 * s}px`
      ctx.fillText('启动游戏', width - 222 * s, height - 77.5 * s)
      spaced.letterSpacing = '0px'
      ctx.restore()

      draw('more', width - 106 * s, height - 110 * s, 57, 57)
      drawChrome(ctx, width, s)
      drawTopLeft(ctx, s, 'v1.3.4')
    }
  }
]

export function videoTemplateById(id: string): VideoTemplateDef {
  return VIDEO_TEMPLATES.find((template) => template.id === id) ?? VIDEO_TEMPLATES[0]
}
