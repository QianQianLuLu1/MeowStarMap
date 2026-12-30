/** 动图帧与纯 JS 编码：GIF89a（中位切分调色板 + LZW）和动画 WebP（画布 WebP 帧重封装） */
export interface AnimFrame {
  canvas: HTMLCanvasElement
  /** 毫秒 */
  delay: number
}

const u16 = (value: number): number[] => [value & 0xff, (value >> 8) & 0xff]
const u24 = (value: number): number[] => [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff]
const str = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0))

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/* ------------------------------ 调色板 ------------------------------ */

type Rgb = [number, number, number]

function medianCut(samples: Rgb[], maxColors: number): Rgb[] {
  if (!samples.length) return [[0, 0, 0]]
  const boxes: Rgb[][] = [samples]
  while (boxes.length < maxColors) {
    let target = -1
    let bestRange = -1
    let axis = 0
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i]
      if (box.length < 2) continue
      let minR = 255, minG = 255, minB = 255
      let maxR = 0, maxG = 0, maxB = 0
      for (const [r, g, b] of box) {
        if (r < minR) minR = r
        if (r > maxR) maxR = r
        if (g < minG) minG = g
        if (g > maxG) maxG = g
        if (b < minB) minB = b
        if (b > maxB) maxB = b
      }
      const ranges = [maxR - minR, maxG - minG, maxB - minB]
      const localAxis = ranges.indexOf(Math.max(...ranges))
      const range = ranges[localAxis]
      if (range > bestRange) {
        bestRange = range
        target = i
        axis = localAxis
      }
    }
    if (target < 0 || bestRange <= 0) break
    const box = boxes[target]
    box.sort((a, b) => a[axis] - b[axis])
    const mid = box.length >> 1
    boxes.splice(target, 1, box.slice(0, mid), box.slice(mid))
  }
  return boxes.map((box) => {
    let r = 0, g = 0, b = 0
    for (const p of box) {
      r += p[0]
      g += p[1]
      b += p[2]
    }
    const n = Math.max(1, box.length)
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)] as Rgb
  })
}

function buildLookup(palette: Rgb[]): Uint8Array {
  const lut = new Uint8Array(32768)
  for (let key = 0; key < 32768; key++) {
    const r = ((key >> 10) & 31) * 8 + 4
    const g = ((key >> 5) & 31) * 8 + 4
    const b = (key & 31) * 8 + 4
    let best = 0
    let bestDist = 1e9
    for (let i = 0; i < palette.length; i++) {
      const p = palette[i]
      const dr = r - p[0]
      const dg = g - p[1]
      const db = b - p[2]
      const dist = dr * dr + dg * dg + db * db
      if (dist < bestDist) {
        bestDist = dist
        best = i
      }
    }
    lut[key] = best
  }
  return lut
}

function quantizeFrame(canvas: HTMLCanvasElement, maxColors: number): {
  indices: Uint8Array
  palette: Rgb[]
  transparentIndex: number | null
} {
  const w = canvas.width
  const h = canvas.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('画布不可用')
  const { data } = ctx.getImageData(0, 0, w, h)
  let hasAlpha = false
  const step = Math.max(1, Math.floor((w * h) / 40000))
  const samples: Rgb[] = []
  for (let p = 0; p < w * h; p += step) {
    const i = p * 4
    if (data[i + 3] < 128) {
      hasAlpha = true
      continue
    }
    samples.push([data[i], data[i + 1], data[i + 2]])
  }
  const colors = medianCut(samples, hasAlpha ? Math.min(255, maxColors) : Math.min(256, maxColors))
  const palette = colors.slice(0, hasAlpha ? 255 : 256)
  const transparentIndex = hasAlpha ? 255 : null
  const lut = buildLookup(palette)
  const indices = new Uint8Array(w * h)
  for (let p = 0; p < w * h; p++) {
    const i = p * 4
    if (data[i + 3] < 128) {
      indices[p] = 255
      continue
    }
    const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3)
    const idx = lut[key]
    indices[p] = Math.min(transparentIndex === null ? 255 : 254, idx)
  }
  return { indices, palette, transparentIndex }
}

/* ------------------------------ GIF ------------------------------ */

function lzwEncode(indices: Uint8Array, minCodeSize: number): Uint8Array {
  const clearCode = 1 << minCodeSize
  const eoiCode = clearCode + 1
  let codeSize = minCodeSize + 1
  let nextCode = eoiCode + 1
  let dict = new Map<number, number>()
  const bytes: number[] = []
  let bitBuffer = 0
  let bitCount = 0
  const writeCode = (code: number): void => {
    bitBuffer |= code << bitCount
    bitCount += codeSize
    while (bitCount >= 8) {
      bytes.push(bitBuffer & 0xff)
      bitBuffer >>= 8
      bitCount -= 8
    }
  }
  writeCode(clearCode)
  if (!indices.length) {
    writeCode(eoiCode)
  } else {
    let prefix = indices[0]
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i]
      const key = (prefix << 8) | k
      const hit = dict.get(key)
      if (hit !== undefined) {
        prefix = hit
        continue
      }
      writeCode(prefix)
      if (nextCode < 4096) {
        dict.set(key, nextCode++)
        if (nextCode === 1 << codeSize && codeSize < 12) codeSize++
      } else {
        writeCode(clearCode)
        dict = new Map()
        codeSize = minCodeSize + 1
        nextCode = eoiCode + 1
      }
      prefix = k
    }
    writeCode(prefix)
    writeCode(eoiCode)
  }
  if (bitCount > 0) bytes.push(bitBuffer & 0xff)
  return Uint8Array.from(bytes)
}

export function encodeGif(frames: AnimFrame[], loop = 0): Uint8Array {
  if (!frames.length) throw new Error('动图至少需要一帧')
  const width = frames[0].canvas.width
  const height = frames[0].canvas.height
  if (width < 1 || height < 1 || width > 2048 || height > 2048) throw new Error('动图宽高应在 1 到 2048 像素之间')
  const parts: Uint8Array[] = []
  parts.push(Uint8Array.from([
    ...str('GIF89a'),
    ...u16(width), ...u16(height), 0x70, 0, 0,
    0x21, 0xff, 0x0b, ...str('NETSCAPE2.0'), 0x03, 0x01, ...u16(loop), 0x00
  ]))
  for (const frame of frames) {
    if (frame.canvas.width !== width || frame.canvas.height !== height) {
      throw new Error('所有动图帧尺寸必须一致')
    }
    const { indices, palette, transparentIndex } = quantizeFrame(frame.canvas, 256)
    const hasAlpha = transparentIndex !== null
    const delayCs = Math.max(1, Math.round(frame.delay / 10))
    const disposal = hasAlpha ? 2 : 1
    parts.push(Uint8Array.from([
      0x21, 0xf9, 0x04, (disposal << 2) | (hasAlpha ? 1 : 0), ...u16(delayCs), transparentIndex ?? 0, 0x00,
      0x2c, ...u16(0), ...u16(0), ...u16(width), ...u16(height), 0x87
    ]))
    const table = new Uint8Array(768)
    for (let i = 0; i < 256; i++) {
      const color = palette[i] ?? [0, 0, 0]
      table[i * 3] = color[0]
      table[i * 3 + 1] = color[1]
      table[i * 3 + 2] = color[2]
    }
    parts.push(table)
    parts.push(Uint8Array.from([8]))
    const lzw = lzwEncode(indices, 8)
    for (let offset = 0; offset < lzw.length; offset += 255) {
      const block = lzw.subarray(offset, offset + 255)
      const framed = new Uint8Array(1 + block.length)
      framed[0] = block.length
      framed.set(block, 1)
      parts.push(framed)
    }
    parts.push(Uint8Array.from([0]))
  }
  parts.push(Uint8Array.from([0x3b]))
  return concatBytes(parts)
}

/* ------------------------------ 动画 WebP ------------------------------ */

function canvasWebpChunks(canvas: HTMLCanvasElement, quality: number): Promise<{
  chunks: Array<{ id: string; data: Uint8Array }>
}> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('无法编码 WebP 帧'))
          return
        }
        try {
          const buffer = new Uint8Array(await blob.arrayBuffer())
          const view = new DataView(buffer.buffer)
          const chunks: Array<{ id: string; data: Uint8Array }> = []
          let offset = 12
          while (offset + 8 <= buffer.length) {
            const id = String.fromCharCode(buffer[offset], buffer[offset + 1], buffer[offset + 2], buffer[offset + 3])
            const size = view.getUint32(offset + 4, true)
            const data = buffer.subarray(offset + 8, offset + 8 + size)
            if (id === 'ALPH' || id === 'VP8 ' || id === 'VP8L') chunks.push({ id, data })
            offset += 8 + size + (size & 1)
          }
          resolve({ chunks })
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)))
        }
      },
      'image/webp',
      Math.max(1, Math.min(100, quality)) / 100
    )
  })
}

function riffChunk(id: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length + (payload.length & 1))
  out.set(str(id), 0)
  new DataView(out.buffer).setUint32(4, payload.length, true)
  out.set(payload, 8)
  return out
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** 把每帧 canvas 编码的 WebP 重新封装为动画 WebP（ANIM + ANMF） */
export async function encodeAnimatedWebp(
  frames: AnimFrame[],
  options: { quality?: number; loop?: number } = {}
): Promise<Uint8Array> {
  if (!frames.length) throw new Error('动图至少需要一帧')
  const width = frames[0].canvas.width
  const height = frames[0].canvas.height
  if (width < 1 || height < 1 || width > 16383 || height > 16383) throw new Error('动图宽高超出 WebP 限制')
  const quality = options.quality ?? 88
  const loop = options.loop ?? 0
  const anmf: Uint8Array[] = []
  let anyAlpha = false
  for (const frame of frames) {
    if (frame.canvas.width !== width || frame.canvas.height !== height) {
      throw new Error('所有动图帧尺寸必须一致')
    }
    const { chunks } = await canvasWebpChunks(frame.canvas, quality)
    if (!chunks.length) throw new Error('当前环境无法生成 WebP 帧')
    if (chunks.some((chunk) => chunk.id === 'ALPH')) anyAlpha = true
    const header = new Uint8Array(16)
    // x=0, y=0, width-1, height-1, duration, flags(no blend)
    header.set(u24(0), 0)
    header.set(u24(0), 3)
    header.set(u24(width - 1), 6)
    header.set(u24(height - 1), 9)
    header.set(u24(Math.max(1, Math.round(frame.delay))), 12)
    header[15] = 0x02
    const payload = concatBytes([header, ...chunks.map((chunk) => riffChunk(chunk.id, chunk.data))])
    anmf.push(riffChunk('ANMF', payload))
  }
  const vp8x = new Uint8Array(10)
  vp8x[0] = 0x02 | (anyAlpha ? 0x10 : 0)
  vp8x.set(u24(width - 1), 4)
  vp8x.set(u24(height - 1), 7)
  const anim = new Uint8Array(6)
  anim.set(u16(loop), 4)
  const body = concatBytes([riffChunk('VP8X', vp8x), riffChunk('ANIM', anim), ...anmf])
  const out = new Uint8Array(12 + body.length)
  out.set(str('RIFF'), 0)
  new DataView(out.buffer).setUint32(4, 4 + body.length, true)
  out.set(str('WEBP'), 8)
  out.set(body, 12)
  return out
}

export { bytesToBase64 }
