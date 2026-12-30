import { loadImage, type PhotoSource, type PluginContext } from './shared'

export function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 16384) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  }
  return btoa(binary)
}

/** 主体 matte 网格边长；旧草稿固定为 320，新结果由宿主模型输出后再解码到这里 */
export const MATTE_SIZE = 1024

function canvasImageData(canvas: HTMLCanvasElement): ImageData {
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('画布不可用')
  return context.getImageData(0, 0, canvas.width, canvas.height)
}

async function dataUrlToCanvas(
  dataUrl: string,
  width: number,
  height: number
): Promise<HTMLCanvasElement> {
  const image = await loadImage(dataUrl)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('画布不可用')
  context.drawImage(image, 0, 0, width, height)
  return canvas
}

/** 主体分割：把几何处理后的画面交给宿主统一 AI 入口，返回与请求网格同尺寸的 alpha base64 */
export async function segmentSubject(
  ctx: PluginContext,
  source: PhotoSource
): Promise<{ matte: string; size: number }> {
  const canvas = document.createElement('canvas')
  canvas.width = MATTE_SIZE
  canvas.height = MATTE_SIZE
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('画布不可用')
  context.fillStyle = '#000'
  context.fillRect(0, 0, MATTE_SIZE, MATTE_SIZE)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, MATTE_SIZE, MATTE_SIZE)
  const result = await ctx.ai.run('segment', { image: canvas.toDataURL('image/jpeg', 0.92) })
  const mask = canvasImageData(await dataUrlToCanvas(result.dataUrl, MATTE_SIZE, MATTE_SIZE))
  const alpha = new Uint8Array(MATTE_SIZE * MATTE_SIZE)
  for (let i = 0; i < alpha.length; i += 1) alpha[i] = mask.data[i * 4] ?? 0
  return { matte: encodeBase64(alpha), size: MATTE_SIZE }
}

/** AI 消除：把裁区画面与白色编辑区蒙版交给宿主统一 AI 入口，返回与输入同尺寸的 RGB 结果 */
export async function inpaintRegion(
  ctx: PluginContext,
  pixels: Uint8ClampedArray | Uint8Array,
  mask: Uint8Array,
  w: number,
  h: number
): Promise<Uint8Array> {
  const n = w * h
  if (pixels.length < 4 * n || mask.length !== n) throw new Error('选区数据无效')
  const imageCanvas = document.createElement('canvas')
  imageCanvas.width = w
  imageCanvas.height = h
  const imageContext = imageCanvas.getContext('2d', { willReadFrequently: true })
  if (!imageContext) throw new Error('画布不可用')
  const source = new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, 4 * n)
  imageContext.putImageData(new ImageData(new Uint8ClampedArray(source), w, h), 0, 0)

  const maskCanvas = document.createElement('canvas')
  maskCanvas.width = w
  maskCanvas.height = h
  const maskContext = maskCanvas.getContext('2d', { willReadFrequently: true })
  if (!maskContext) throw new Error('画布不可用')
  const maskImage = maskContext.createImageData(w, h)
  for (let i = 0; i < n; i += 1) {
    const value = mask[i] >= 128 ? 255 : 0
    maskImage.data[i * 4] = value
    maskImage.data[i * 4 + 1] = value
    maskImage.data[i * 4 + 2] = value
    maskImage.data[i * 4 + 3] = 255
  }
  maskContext.putImageData(maskImage, 0, 0)

  const result = await ctx.ai.run('inpaint', {
    image: imageCanvas.toDataURL('image/png'),
    mask: maskCanvas.toDataURL('image/png')
  })
  const output = canvasImageData(await dataUrlToCanvas(result.dataUrl, w, h))
  const rgb = new Uint8Array(3 * n)
  for (let i = 0; i < n; i += 1) {
    rgb[i * 3] = output.data[i * 4] ?? 0
    rgb[i * 3 + 1] = output.data[i * 4 + 1] ?? 0
    rgb[i * 3 + 2] = output.data[i * 4 + 2] ?? 0
  }
  return rgb
}
