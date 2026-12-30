export const SHARE_SIZES: Array<[string, string, number, number]> = [
  ['note', '小红书竖图', 1080, 1440],
  ['square', '朋友圈方图', 1080, 1080],
  ['wide', '微博横图', 1920, 1080],
  ['phone', '手机壁纸 / 竖屏', 1080, 1920],
  ['desktop', '电脑壁纸', 2560, 1440],
  ['uhd', '4K 壁纸', 3840, 2160]
]

export interface ShareOutput {
  id: string
  width: number
  height: number
  fit: 'contain' | 'cover'
}

export function validOutput(output: ShareOutput | null | undefined, video = false): boolean {
  if (!output) return true
  const { width, height } = output
  const max = video ? 3840 : 6144
  if (!Number.isInteger(width) || !Number.isInteger(height)) return false
  if (width < 64 || height < 64 || width > max || height > max) return false
  if (video && (width % 2 !== 0 || height % 2 !== 0 || width * height > 3840 * 2160)) return false
  if (output.fit !== 'contain' && output.fit !== 'cover') return false
  return output.id === 'custom' || SHARE_SIZES.some(([id, , w, h]) => id === output.id && width === w && height === h)
}

export function targetSize(output: ShareOutput, maxEdge = Infinity): [number, number] {
  if (!validOutput(output)) throw new Error('分享尺寸无效')
  const scale = Math.min(1, maxEdge / Math.max(output.width, output.height))
  return output.width === output.height && scale === 1
    ? [output.width, output.height]
    : [Math.max(1, Math.round(output.width * scale)), Math.max(1, Math.round(output.height * scale))]
}

export function fitCanvas(
  source: PhotoSource,
  output: ShareOutput | null | undefined,
  background: string | null,
  maxEdge = Infinity
): HTMLCanvasElement {
  if (!output) {
    if (!Number.isFinite(maxEdge)) return source as HTMLCanvasElement
    const longest = Math.max(source.width, source.height)
    if (longest <= maxEdge) return source as HTMLCanvasElement
    const scale = maxEdge / longest
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(source.width * scale))
    canvas.height = Math.max(1, Math.round(source.height * scale))
    canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height)
    return canvas
  }
  const [width, height] = targetSize(output, maxEdge)
  const scale = (output.fit === 'contain' ? Math.min : Math.max)(width / source.width, height / source.height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  if (background) {
    ctx.fillStyle = background
    ctx.fillRect(0, 0, width, height)
  }
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  const w = source.width * scale
  const h = source.height * scale
  ctx.drawImage(source, (width - w) / 2, (height - h) / 2, w, h)
  return canvas
}

type PhotoSource = HTMLImageElement | HTMLCanvasElement
