import type { PluginContext, PhotoSource } from './shared'

const CHUNK = 480 * 1024

const newId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

export function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 16384) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  }
  return btoa(binary)
}

export function decodeBase64(text: string): Uint8Array {
  const binary = atob(text)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

async function upload(ctx: PluginContext, id: string, bytes: Uint8Array): Promise<void> {
  const encoded = encodeBase64(bytes)
  for (let offset = 0; offset < encoded.length; offset += CHUNK) {
    await ctx.handlers.call('ai-upload', { id, offset, data: encoded.slice(offset, offset + CHUNK) })
  }
}

/** 主体分割：把几何处理后的画面压到 320x320 送 U²-NetP，返回 320x320 alpha base64 */
export async function segmentSubject(ctx: PluginContext, source: PhotoSource): Promise<string> {
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 320
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('画布不可用')
  context.fillStyle = '#000'
  context.fillRect(0, 0, 320, 320)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, 320, 320)
  const pixels = new Uint8Array(context.getImageData(0, 0, 320, 320).data)
  const id = newId()
  try {
    await upload(ctx, id, pixels)
    const result = (await ctx.handlers.call('ai-segment', { id, width: 320, height: 320 })) as { matte?: string }
    if (typeof result?.matte !== 'string' || result.matte.length < 1024) throw new Error('主体分割结果无效')
    return result.matte
  } catch (err) {
    void ctx.handlers.call('ai-discard', { id }).catch(() => {})
    throw err
  }
}

/** AI 消除：送裁区 RGBA + 单通道蒙版给 MI-GAN，返回与输入同尺寸的 RGB 结果 */
export async function inpaintRegion(
  ctx: PluginContext,
  rgba: Uint8ClampedArray | Uint8Array,
  mask: Uint8Array,
  w: number,
  h: number
): Promise<Uint8Array> {
  const n = w * h
  const packed = new Uint8Array(5 * n)
  packed.set(rgba.subarray(0, 4 * n), 0)
  packed.set(mask.subarray(0, n), 4 * n)
  const id = newId()
  try {
    await upload(ctx, id, packed)
    const meta = (await ctx.handlers.call('ai-inpaint', { id, width: w, height: h })) as { total?: number }
    const total = Number(meta?.total)
    if (!Number.isFinite(total) || total <= 0) throw new Error('消除结果无效')
    const out = new Uint8Array(total)
    let offset = 0
    while (offset < total) {
      const chunk = (await ctx.handlers.call('ai-result', { id, offset })) as {
        data?: string
        next?: number
        done?: boolean
      }
      if (typeof chunk?.data !== 'string') throw new Error('消除结果读取失败')
      const bytes = decodeBase64(chunk.data)
      if (offset + bytes.length > total) throw new Error('消除结果长度异常')
      out.set(bytes, offset)
      offset = typeof chunk.next === 'number' ? chunk.next : offset + bytes.length
      if (chunk.done) break
    }
    if (offset < total) throw new Error('消除结果不完整，请重试')
    return out
  } catch (err) {
    void ctx.handlers.call('ai-discard', { id }).catch(() => {})
    throw err
  }
}
