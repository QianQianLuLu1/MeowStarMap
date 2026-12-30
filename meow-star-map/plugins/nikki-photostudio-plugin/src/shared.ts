import type { ComponentType } from 'react'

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
  outfit?: string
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
  /** 解码器给出的天气 */
  weather?: string | number | null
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

export interface PluginContext {
  invoke(channel: string, input?: unknown): Promise<unknown>
  handlers: {
    call(name: string, payload?: unknown): Promise<unknown>
    callOther(plugin: string, name: string, payload?: unknown): Promise<unknown>
  }
  ui: {
    openOverlay(descriptor: {
      id?: string
      title: string
      size?: 'sm' | 'md' | 'lg'
      component: ComponentType<Record<string, unknown>>
      props?: Record<string, unknown>
    }): string
    closeOverlay(id?: string): void
  }
  ai: {
    run(
      task: 'segment' | 'inpaint' | 'upscale',
      input: { image: string; mask?: string; scale?: 2 | 4 }
    ): Promise<{ dataUrl: string }>
  }
  /** 插件命名空间存储（宿主持久化） */
  storage: {
    get<T = unknown>(key: string): Promise<T | null>
    set(key: string, value: unknown): Promise<void>
    remove(key: string): Promise<void>
  }
}

export function ensureStyle(id: string, css: string): void {
  if (document.getElementById(id)) return
  const style = document.createElement('style')
  style.id = id
  style.textContent = css
  document.head.appendChild(style)
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片加载失败'))
    image.src = src
  })
}

/** 截取视频帧并转成图片，统一走后续画布流程 */
export function loadVideoFrame(src: string, ratio = 0.25): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video')
    video.crossOrigin = 'anonymous'
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    let settled = false
    const timer = window.setTimeout(() => fail('视频帧提取超时'), 12000)
    const cleanup = (): void => {
      window.clearTimeout(timer)
      video.onerror = null
      video.onloadedmetadata = null
      video.onloadeddata = null
      video.onseeked = null
      video.removeAttribute('src')
      video.load()
    }
    const fail = (message: string): void => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error(message))
    }
    const grab = (): void => {
      if (settled) return
      try {
        const width = video.videoWidth
        const height = video.videoHeight
        if (!width || !height) throw new Error('无法读取视频画面')
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) throw new Error('画布不可用')
        context.drawImage(video, 0, 0, width, height)
        const dataUrl = canvas.toDataURL('image/jpeg', 0.92)
        settled = true
        cleanup()
        loadImage(dataUrl).then(resolve, reject)
      } catch (err) {
        fail(err instanceof Error ? err.message : String(err))
      }
    }
    video.onerror = () => fail('视频加载失败')
    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0
      if (duration > 0.2) video.currentTime = Math.min(duration * ratio, 2)
      else grab()
    }
    video.onloadeddata = () => {
      if (video.currentTime < 0.05) grab()
    }
    video.onseeked = grab
    video.src = src
  })
}

/** 模板/信息卡可以接收照片或拼图结果画布 */
export type PhotoSource = HTMLImageElement | HTMLCanvasElement

export function sourceWidth(source: PhotoSource): number {
  return source instanceof HTMLCanvasElement ? source.width : source.naturalWidth
}

export function sourceHeight(source: PhotoSource): number {
  return source instanceof HTMLCanvasElement ? source.height : source.naturalHeight
}

/** 单张图片的手动调整：zoom 为相对铺满(cover)的倍率，dx/dy 为画布像素偏移 */
export interface ImageAdjustment {
  zoom: number
  dx: number
  dy: number
  /** 顺时针旋转角度（度）；旋转后自动放大到无空隙 */
  rotation?: number
  /** 水平镜像 */
  flipX?: boolean
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** 当前倍率下图片可平移的最大偏移（画布像素） */
export function coverOffsetLimit(
  image: PhotoSource,
  width: number,
  height: number,
  zoom: number
): { x: number; y: number } {
  const imgW = sourceWidth(image)
  const imgH = sourceHeight(image)
  const cover = Math.max(width / imgW, height / imgH)
  const dw = imgW * cover * zoom
  const dh = imgH * cover * zoom
  return { x: Math.max(0, (dw - width) / 2), y: Math.max(0, (dh - height) / 2) }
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
  // 旋转后要让旋转矩形的包围盒铺满单元格，否则四角会露底
  const scale =
    (cos === 1 && sin === 0
      ? Math.max(width / imgW, height / imgH)
      : Math.max(width / (imgW * cos + imgH * sin), height / (imgW * sin + imgH * cos))) * zoom
  const dw = imgW * scale
  const dh = imgH * scale
  const limit = coverOffsetLimit(image, width, height, zoom)
  const dx = clamp(adjust?.dx ?? 0, -limit.x, limit.x)
  const dy = clamp(adjust?.dy ?? 0, -limit.y, limit.y)
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, width, height, radius)
  ctx.clip()
  ctx.translate(x + width / 2 + dx, y + height / 2 + dy)
  if (rotation !== 0) ctx.rotate(rotation)
  if (adjust?.flipX) ctx.scale(-1, 1)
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

export type ExportFormat = 'jpeg' | 'png' | 'webp'

export const EXPORT_MIME: Record<ExportFormat, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp'
}

export const EXPORT_EXT: Record<ExportFormat, string> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp'
}

export async function exportPng(
  canvas: HTMLCanvasElement,
  ctx: PluginContext,
  suggestedName: string,
  targetDir?: string,
  format: ExportFormat = 'png',
  quality = 92
): Promise<{ cancelled: boolean; path?: string }> {
  const dataUrl =
    format === 'png' ? canvas.toDataURL('image/png') : canvas.toDataURL(EXPORT_MIME[format], quality / 100)
  return (await ctx.invoke('media:save-image', {
    suggestedName,
    mimeType: EXPORT_MIME[format],
    dataBase64: dataUrl.slice(dataUrl.indexOf(',') + 1),
    ...(targetDir ? { targetDir } : {})
  })) as { cancelled: boolean; path?: string }
}
