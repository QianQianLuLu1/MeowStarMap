import fsp from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'
import type { AiTask } from '../../shared/contracts/domains/ai'
import type { AiModelAdapter } from './catalog'

interface AiWorkerRequest {
  type: 'run'
  id: number
  task: AiTask
  adapter: AiModelAdapter
  modelPath: string
  runtimeDir: string
  image: string
  mask?: string
  scale?: number
}

interface AiWorkerResponse {
  type: 'ready' | 'result' | 'error'
  id?: number
  dataUrl?: string
  message?: string
}

interface OrtTensor {
  data?: Float32Array | Uint8Array
}

interface OrtSession {
  inputNames: string[]
  outputNames: string[]
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensor>>
}

interface OrtModule {
  env: { wasm: { numThreads: number; proxy: boolean; wasmBinary: Uint8Array } }
  Tensor: new (type: string, data: Float32Array | Uint8Array, dims: number[]) => unknown
  InferenceSession: {
    create(data: Uint8Array, options: { executionProviders: string[] }): Promise<OrtSession>
  }
}

interface WorkerSession {
  mtimeMs: number
  session: Promise<OrtSession>
}

const MAX_IMAGE_PIXELS = 16_000_000
const MAX_INPUT_DIMENSION = 4096
const MAX_DATA_URL_BYTES = 18 * 1024 * 1024
const INPAINT_MAX_EDGE = 512
const LAMA_EDGE = 512

const nativeImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string
) => Promise<unknown>

let runtimePromise: Promise<OrtModule> | null = null
let runtimeDirLoaded: string | null = null
const sessions = new Map<string, WorkerSession>()

function dataUrlToBuffer(value: string): Buffer {
  const match = /^data:image\/(?:png|jpeg|webp);base64,(.+)$/i.exec(value)
  if (!match?.[1]) throw new Error('图片数据格式无效')
  const buffer = Buffer.from(match[1], 'base64')
  if (buffer.length === 0) throw new Error('图片内容为空')
  if (buffer.length > MAX_DATA_URL_BYTES) throw new Error('图片数据超过 AI 处理上限')
  return buffer
}

function bufferToDataUrl(buffer: Buffer): string {
  return `data:image/png;base64,${buffer.toString('base64')}`
}

async function loadRuntime(runtimeDir: string): Promise<OrtModule> {
  if (runtimePromise && runtimeDirLoaded === runtimeDir) return runtimePromise
  runtimeDirLoaded = runtimeDir
  runtimePromise = (async () => {
    const moduleUrl = pathToFileURL(path.join(runtimeDir, 'ort.wasm.bundle.min.mjs')).href
    const imported = (await nativeImport(moduleUrl)) as {
      default?: OrtModule
    } & Partial<OrtModule>
    const ort = (imported.default ?? imported) as OrtModule
    if (!ort?.InferenceSession || !ort?.Tensor || !ort?.env) {
      throw new Error('本机 AI 运行库加载失败')
    }
    ort.env.wasm.numThreads = 1
    ort.env.wasm.proxy = false
    ort.env.wasm.wasmBinary = new Uint8Array(
      await fsp.readFile(path.join(runtimeDir, 'ort-wasm-simd-threaded.wasm'))
    )
    return ort
  })()
  try {
    return await runtimePromise
  } catch (error) {
    runtimePromise = null
    throw error
  }
}

async function modelSession(
  modelPath: string,
  runtimeDir: string
): Promise<{ session: OrtSession; ort: OrtModule }> {
  const ort = await loadRuntime(runtimeDir)
  const stats = await fsp.stat(modelPath)
  const existing = sessions.get(modelPath)
  if (existing && existing.mtimeMs === stats.mtimeMs) {
    try {
      return { session: await existing.session, ort }
    } catch {
      sessions.delete(modelPath)
    }
  }
  const data = await fsp.readFile(modelPath)
  const promise = ort.InferenceSession.create(new Uint8Array(data), {
    executionProviders: ['wasm']
  })
  sessions.set(modelPath, { mtimeMs: stats.mtimeMs, session: promise })
  try {
    return { session: await promise, ort }
  } catch (error) {
    sessions.delete(modelPath)
    throw error
  }
}

async function validateImage(buffer: Buffer): Promise<{ width: number; height: number }> {
  const metadata = await sharp(buffer, { failOn: 'error' }).metadata()
  const width = metadata.width ?? 0
  const height = metadata.height ?? 0
  if (width < 1 || height < 1) throw new Error('无法读取图片尺寸')
  if (
    width > MAX_INPUT_DIMENSION ||
    height > MAX_INPUT_DIMENSION ||
    width * height > MAX_IMAGE_PIXELS
  ) {
    throw new Error(`图片尺寸超出 AI 处理上限（最大 ${MAX_INPUT_DIMENSION}px / 1600 万像素）`)
  }
  return { width, height }
}

async function runSegment(
  modelPath: string,
  runtimeDir: string,
  adapter: Extract<AiModelAdapter, { kind: 'segment' }>,
  imageDataUrl: string
): Promise<string> {
  const image = dataUrlToBuffer(imageDataUrl)
  const { width, height } = await validateImage(image)
  const size = adapter.inputSize
  const n = size * size
  const rgb = await sharp(image, { failOn: 'error' })
    .flatten({ background: '#000' })
    .resize(size, size, { fit: 'contain', background: '#000' })
    .removeAlpha()
    .raw()
    .toBuffer()
  if (rgb.length !== n * 3) throw new Error('主体分割输入预处理失败')
  let maximum = 1
  for (let i = 0; i < rgb.length; i += 1) {
    const value = rgb[i] ?? 0
    if (value > maximum) maximum = value
  }
  const input = new Float32Array(3 * n)
  for (let c = 0; c < 3; c += 1) {
    const offset = c * n
    const mean = adapter.mean[c] ?? 0
    const std = adapter.std[c] ?? 1
    for (let i = 0; i < n; i += 1) {
      input[offset + i] = ((rgb[i * 3 + c] ?? 0) / maximum - mean) / std
    }
  }
  const { session, ort } = await modelSession(modelPath, runtimeDir)
  const tensor = new ort.Tensor('float32', input, [1, 3, size, size])
  const output = await session.run({ [session.inputNames[0] ?? 'input']: tensor })
  const first = output[session.outputNames[0] ?? '']?.data ?? Object.values(output)[0]?.data
  if (!first || first.length !== n) throw new Error('主体分割模型输出异常')
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < n; i += 1) {
    const value = first[i] ?? 0
    if (value < min) min = value
    if (value > max) max = value
  }
  if (!(max - min > 0.05)) throw new Error('未能分离主体，请换一张主体更清晰的照片')
  const alpha = Buffer.alloc(n)
  for (let i = 0; i < n; i += 1) {
    const value = ((first[i] ?? 0) - min) / (max - min)
    alpha[i] = Math.max(0, Math.min(255, Math.round(255 * value)))
  }
  const maskPng = await sharp(alpha, { raw: { width: size, height: size, channels: 1 } })
    .resize(width, height, { fit: 'fill' })
    .png()
    .toBuffer()
  return bufferToDataUrl(maskPng)
}

async function runInpaintMigan(
  modelPath: string,
  runtimeDir: string,
  imageDataUrl: string,
  maskDataUrl: string | undefined
): Promise<string> {
  if (!maskDataUrl) throw new Error('图像消除需要提供蒙版')
  const imageBuffer = dataUrlToBuffer(imageDataUrl)
  const maskBuffer = dataUrlToBuffer(maskDataUrl)
  const { width, height } = await validateImage(imageBuffer)
  let imageRaw = await sharp(imageBuffer, { failOn: 'error' })
    .ensureAlpha()
    .resize(width, height, { fit: 'fill' })
    .raw()
    .toBuffer()
  if (imageRaw.length !== width * height * 4) throw new Error('图像消除输入预处理失败')
  let maskRaw: Buffer
  try {
    maskRaw = await sharp(maskBuffer, { failOn: 'error' })
      .resize(width, height, { fit: 'fill', kernel: 'nearest' })
      .removeAlpha()
      .greyscale()
      .raw()
      .toBuffer()
  } catch {
    throw new Error('蒙版数据无效')
  }
  if (maskRaw.length !== width * height) throw new Error('蒙版尺寸与图片不一致')
  let scaledWidth = width
  let scaledHeight = height
  if (Math.max(width, height) > INPAINT_MAX_EDGE) {
    const scale = INPAINT_MAX_EDGE / Math.max(width, height)
    scaledWidth = Math.max(8, Math.round(width * scale))
    scaledHeight = Math.max(8, Math.round(height * scale))
    imageRaw = await sharp(imageRaw, {
      raw: { width, height, channels: 4 }
    })
      .resize(scaledWidth, scaledHeight, { fit: 'fill' })
      .ensureAlpha()
      .raw()
      .toBuffer()
    maskRaw = await sharp(maskRaw, {
      raw: { width, height, channels: 1 }
    })
      .resize(scaledWidth, scaledHeight, { fit: 'fill', kernel: 'nearest' })
      .raw()
      .toBuffer()
  }
  const n = scaledWidth * scaledHeight
  const planar = new Uint8Array(3 * n)
  const known = new Uint8Array(n)
  let unknown = 0
  for (let i = 0; i < n; i += 1) {
    const source = i * 4
    planar[i] = imageRaw[source] ?? 0
    planar[n + i] = imageRaw[source + 1] ?? 0
    planar[2 * n + i] = imageRaw[source + 2] ?? 0
    const covered = (maskRaw[i] ?? 0) >= 128
    known[i] = covered ? 0 : 255
    if (covered) unknown += 1
  }
  if (unknown === 0) throw new Error('选区太小，请扩大画笔')
  if (unknown === n) throw new Error('请在选区周围保留部分背景')
  const { session, ort } = await modelSession(modelPath, runtimeDir)
  const imageName = session.inputNames.includes('image') ? 'image' : session.inputNames[0] ?? 'image'
  const maskName =
    session.inputNames.includes('mask')
      ? 'mask'
      : session.inputNames.find((name) => name !== imageName) ?? 'mask'
  const output = await session.run({
    [imageName]: new ort.Tensor('uint8', planar, [1, 3, scaledHeight, scaledWidth]),
    [maskName]: new ort.Tensor('uint8', known, [1, 1, scaledHeight, scaledWidth])
  })
  const tensor =
    output.result ?? output[session.outputNames[0] ?? ''] ?? Object.values(output)[0]
  if (!tensor?.data || tensor.data.length !== 3 * n) throw new Error('图像修复模型输出异常')
  const rgb = Buffer.alloc(3 * n)
  for (let i = 0; i < rgb.length; i += 1) {
    const value = tensor.data[i] ?? 0
    rgb[i] = Math.round(Math.max(0, Math.min(255, value)))
  }
  let outputRaw = rgb
  if (scaledWidth !== width || scaledHeight !== height) {
    outputRaw = await sharp(rgb, {
      raw: { width: scaledWidth, height: scaledHeight, channels: 3 }
    })
      .resize(width, height, { fit: 'fill' })
      .raw()
      .toBuffer()
  }
  const png = await sharp(outputRaw, {
    raw: { width, height, channels: 3 }
  })
    .png()
    .toBuffer()
  return bufferToDataUrl(png)
}

async function runInpaintLama(
  modelPath: string,
  runtimeDir: string,
  imageDataUrl: string,
  maskDataUrl: string | undefined
): Promise<string> {
  if (!maskDataUrl) throw new Error('图像消除需要提供蒙版')
  const imageBuffer = dataUrlToBuffer(imageDataUrl)
  const maskBuffer = dataUrlToBuffer(maskDataUrl)
  const { width, height } = await validateImage(imageBuffer)
  const n = LAMA_EDGE * LAMA_EDGE
  const rgb = await sharp(imageBuffer, { failOn: 'error' })
    .flatten({ background: '#000' })
    .removeAlpha()
    .resize(LAMA_EDGE, LAMA_EDGE, { fit: 'fill' })
    .raw()
    .toBuffer()
  if (rgb.length !== 3 * n) throw new Error('图像消除输入预处理失败')
  let maskRaw: Buffer
  try {
    maskRaw = await sharp(maskBuffer, { failOn: 'error' })
      .resize(LAMA_EDGE, LAMA_EDGE, { fit: 'fill', kernel: 'nearest' })
      .removeAlpha()
      .greyscale()
      .raw()
      .toBuffer()
  } catch {
    throw new Error('蒙版数据无效')
  }
  if (maskRaw.length !== n) throw new Error('蒙版尺寸与图片不一致')
  const imageInput = new Float32Array(3 * n)
  const maskInput = new Float32Array(n)
  let unknown = 0
  for (let i = 0; i < n; i += 1) {
    const covered = (maskRaw[i] ?? 0) >= 128
    maskInput[i] = covered ? 1 : 0
    if (covered) unknown += 1
    for (let c = 0; c < 3; c += 1) {
      imageInput[c * n + i] = (rgb[i * 3 + c] ?? 0) / 255
    }
  }
  if (unknown === 0) throw new Error('选区太小，请扩大画笔')
  if (unknown === n) throw new Error('请在选区周围保留部分背景')
  const { session, ort } = await modelSession(modelPath, runtimeDir)
  const imageName = session.inputNames.includes('image') ? 'image' : session.inputNames[0] ?? 'image'
  const maskName =
    session.inputNames.includes('mask')
      ? 'mask'
      : session.inputNames.find((name) => name !== imageName) ?? 'mask'
  const output = await session.run({
    [imageName]: new ort.Tensor('float32', imageInput, [1, 3, LAMA_EDGE, LAMA_EDGE]),
    [maskName]: new ort.Tensor('float32', maskInput, [1, 1, LAMA_EDGE, LAMA_EDGE])
  })
  const tensor = output.output ?? output[session.outputNames[0] ?? ''] ?? Object.values(output)[0]
  if (!tensor?.data || tensor.data.length !== 3 * n) throw new Error('图像修复模型输出异常')
  const rgbOut = Buffer.alloc(3 * n)
  for (let i = 0; i < rgbOut.length; i += 1) {
    rgbOut[i] = Math.round(Math.max(0, Math.min(255, tensor.data[i] ?? 0)))
  }
  let outputRaw = rgbOut
  if (width !== LAMA_EDGE || height !== LAMA_EDGE) {
    outputRaw = await sharp(rgbOut, {
      raw: { width: LAMA_EDGE, height: LAMA_EDGE, channels: 3 }
    })
      .resize(width, height, { fit: 'fill' })
      .raw()
      .toBuffer()
  }
  const png = await sharp(outputRaw, { raw: { width, height, channels: 3 } }).png().toBuffer()
  return bufferToDataUrl(png)
}

async function runUpscale(
  modelPath: string,
  runtimeDir: string,
  adapter: Extract<AiModelAdapter, { kind: 'upscale' }>,
  imageDataUrl: string,
  requestedScale: number | undefined
): Promise<string> {
  const image = dataUrlToBuffer(imageDataUrl)
  const { width, height } = await validateImage(image)
  const outWidth = width * 4
  const outHeight = height * 4
  if (
    outWidth > MAX_INPUT_DIMENSION ||
    outHeight > MAX_INPUT_DIMENSION ||
    outWidth * outHeight > MAX_IMAGE_PIXELS
  ) {
    throw new Error('图片尺寸过大，无法进行 4× 超分（输出上限 4096px / 1600 万像素）')
  }
  const rgb = await sharp(image, { failOn: 'error' })
    .flatten({ background: '#000' })
    .removeAlpha()
    .raw()
    .toBuffer()
  if (rgb.length !== width * height * 3) throw new Error('图像超分输入预处理失败')
  const tile = adapter.tileSize
  const overlap = adapter.overlap
  if (tile < 16 || overlap < 0 || overlap * 2 >= tile) throw new Error('超分模型分块参数无效')
  const core = tile - overlap * 2
  const tileOut = tile * 4
  const { session, ort } = await modelSession(modelPath, runtimeDir)
  const inputName = session.inputNames[0] ?? 'input'
  const outputName = session.outputNames[0]
  const tileInput = new Float32Array(3 * tile * tile)
  const tilePlane = tile * tile
  const upscaled = Buffer.alloc(outWidth * outHeight * 3)
  for (let cy = 0; cy < height; cy += core) {
    const coreHeight = Math.min(core, height - cy)
    for (let cx = 0; cx < width; cx += core) {
      const coreWidth = Math.min(core, width - cx)
      for (let ty = 0; ty < tile; ty += 1) {
        const sy = Math.max(0, Math.min(height - 1, cy - overlap + ty))
        for (let tx = 0; tx < tile; tx += 1) {
          const sx = Math.max(0, Math.min(width - 1, cx - overlap + tx))
          const source = (sy * width + sx) * 3
          const target = ty * tile + tx
          tileInput[target] = (rgb[source] ?? 0) / 255
          tileInput[tilePlane + target] = (rgb[source + 1] ?? 0) / 255
          tileInput[2 * tilePlane + target] = (rgb[source + 2] ?? 0) / 255
        }
      }
      const output = await session.run({
        [inputName]: new ort.Tensor('float32', tileInput, [1, 3, tile, tile])
      })
      const tensor = (outputName ? output[outputName] : undefined) ?? Object.values(output)[0]
      const data = tensor?.data
      if (!data || data.length !== 3 * tileOut * tileOut) throw new Error('图像超分模型输出异常')
      const tileOutPlane = tileOut * tileOut
      const sourceOffset = overlap * 4
      for (let row = 0; row < coreHeight * 4; row += 1) {
        const tileRow = sourceOffset + row
        const outRow = (cy * 4 + row) * outWidth + cx * 4
        for (let col = 0; col < coreWidth * 4; col += 1) {
          const tileIndex = tileRow * tileOut + sourceOffset + col
          const target = (outRow + col) * 3
          upscaled[target] = Math.max(0, Math.min(255, Math.round((data[tileIndex] ?? 0) * 255)))
          upscaled[target + 1] = Math.max(0, Math.min(255, Math.round((data[tileOutPlane + tileIndex] ?? 0) * 255)))
          upscaled[target + 2] = Math.max(0, Math.min(255, Math.round((data[2 * tileOutPlane + tileIndex] ?? 0) * 255)))
        }
      }
    }
  }
  const targetWidth = requestedScale === 2 ? width * 2 : outWidth
  const targetHeight = requestedScale === 2 ? height * 2 : outHeight
  let finalRaw = upscaled
  if (targetWidth !== outWidth || targetHeight !== outHeight) {
    finalRaw = await sharp(upscaled, { raw: { width: outWidth, height: outHeight, channels: 3 } })
      .resize(targetWidth, targetHeight, { fit: 'fill' })
      .raw()
      .toBuffer()
  }
  const png = await sharp(finalRaw, {
    raw: { width: targetWidth, height: targetHeight, channels: 3 }
  })
    .png()
    .toBuffer()
  return bufferToDataUrl(png)
}

async function handleRequest(request: AiWorkerRequest): Promise<string> {
  if (request.adapter.kind === 'segment') {
    return runSegment(request.modelPath, request.runtimeDir, request.adapter, request.image)
  }
  if (request.adapter.kind === 'inpaint') {
    if (request.adapter.engine === 'lama') {
      return runInpaintLama(request.modelPath, request.runtimeDir, request.image, request.mask)
    }
    return runInpaintMigan(request.modelPath, request.runtimeDir, request.image, request.mask)
  }
  if (request.adapter.kind === 'upscale') {
    return runUpscale(
      request.modelPath,
      request.runtimeDir,
      request.adapter,
      request.image,
      request.scale
    )
  }
  throw new Error('暂不支持该 AI 任务')
}

let queue: Promise<void> = Promise.resolve()

function reply(response: AiWorkerResponse): void {
  process.parentPort?.postMessage(response)
}

process.parentPort?.on('message', (event: { data: unknown }) => {
  const message = event.data as Partial<AiWorkerRequest> | null
  if (!message || message.type !== 'run' || typeof message.id !== 'number') return
  const request = message as AiWorkerRequest
  queue = queue.then(async () => {
    try {
      const dataUrl = await handleRequest(request)
      reply({ type: 'result', id: request.id, dataUrl })
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      const safe = /^[\u4e00-\u9fffA-Za-z0-9（）：:，。!?()\-_.\s]{1,160}$/.test(text)
        ? text
        : '本机 AI 处理失败'
      reply({ type: 'error', id: request.id, message: safe })
    }
  })
})
reply({ type: 'ready' })
