import { readFile } from 'node:fs/promises'

interface BackgroundContext {
  log(level: 'info' | 'warn' | 'error', message: string): void
  handlers: {
    register(name: string, handler: (payload: unknown) => unknown | Promise<unknown>): void
  }
}

// 模型与运行库随包分发到 dist/vendor/ai，由后台在首次调用时按需加载
const vendor = (name: string): URL => new URL(`./vendor/ai/${name}`, import.meta.url)

type NumericArray = Float32Array | Uint8Array
type OrtTensor = { data?: NumericArray }
interface OrtSession {
  inputNames: string[]
  run(feeds: Record<string, unknown>): Promise<Record<string, OrtTensor>>
}
interface OrtModule {
  env: { wasm: { numThreads: number; proxy: boolean; wasmBinary: Uint8Array } }
  Tensor: new (type: string, data: NumericArray, dims: number[]) => unknown
  InferenceSession: {
    create(data: Uint8Array, options: { executionProviders: string[] }): Promise<OrtSession>
  }
}

let runtime: Promise<OrtModule> | undefined
const sessions = new Map<string, Promise<OrtSession>>()

async function loadRuntime(): Promise<OrtModule> {
  const ort = (await import(vendor('ort.wasm.bundle.min.mjs').href)) as OrtModule
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  ort.env.wasm.wasmBinary = new Uint8Array(await readFile(vendor('ort-wasm-simd-threaded.wasm')))
  return ort
}

async function modelSession(name: string): Promise<{ session: OrtSession; ort: OrtModule }> {
  const ort = await (runtime ??= loadRuntime())
  let promise = sessions.get(name)
  if (!promise) {
    promise = readFile(vendor(`${name}.onnx`)).then((data) =>
      ort.InferenceSession.create(new Uint8Array(data), { executionProviders: ['wasm'] })
    )
    sessions.set(name, promise)
  }
  try {
    return { session: await promise, ort }
  } catch (err) {
    sessions.delete(name)
    throw err
  }
}

async function infer(name: string, values: Float32Array, size: number): Promise<Record<string, OrtTensor>> {
  const { session, ort } = await modelSession(name)
  const input = new ort.Tensor('float32', values, [1, 3, size, size])
  return session.run({ [session.inputNames[0]]: input })
}

interface Upload {
  chunks: string[]
  length: number
  at: number
}

// AI 消除：512x512 的 RGBA + 单通道蒙版
const AI_UPLOAD_LIMIT = Math.ceil((512 * 512 * 5 * 4) / 3) + 16
const RESULT_CHUNK = 480 * 1024

async function segmentSubject(rgba: Uint8Array, w: number, h: number): Promise<Uint8Array> {
  const n = w * h
  const rgb = new Float32Array(3 * n)
  let maximum = 1
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const a = rgba[j + 3] / 255
    const r = rgba[j] * a
    const g = rgba[j + 1] * a
    const b = rgba[j + 2] * a
    rgb[i] = r
    rgb[n + i] = g
    rgb[2 * n + i] = b
    if (r > maximum) maximum = r
    if (g > maximum) maximum = g
    if (b > maximum) maximum = b
  }
  const mean = [0.485, 0.456, 0.406]
  const std = [0.229, 0.224, 0.225]
  const input = new Float32Array(3 * n)
  for (let c = 0; c < 3; c++) {
    const offset = c * n
    for (let i = 0; i < n; i++) input[offset + i] = (rgb[offset + i] / maximum - mean[c]) / std[c]
  }
  const output = await infer('u2netp', input, w)
  const first = Object.values(output)[0]?.data as Float32Array | undefined
  if (!first || first.length !== n) throw new Error('主体分割模型输出异常')
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < n; i++) {
    if (first[i] < min) min = first[i]
    if (first[i] > max) max = first[i]
  }
  if (max - min <= 0.05) throw new Error('未能分离主体，请换一张主体更清晰的照片')
  const alpha = new Uint8Array(n)
  for (let i = 0; i < n; i++) alpha[i] = Math.round(255 * Math.max(0, Math.min(1, (first[i] - min) / (max - min))))
  return alpha
}

async function inpaintRegion(pixels: Uint8Array, w: number, h: number): Promise<Uint8Array> {
  const n = w * h
  const image = new Uint8Array(3 * n)
  const mask = new Uint8Array(n)
  let unknown = 0
  for (let i = 0; i < n; i++) {
    const s = i * 4
    image[i] = pixels[s]
    image[n + i] = pixels[s + 1]
    image[2 * n + i] = pixels[s + 2]
    const covered = pixels[4 * n + i] >= 32
    mask[i] = covered ? 0 : 255
    if (covered) unknown++
  }
  if (!unknown) throw new Error('选区太小，请扩大画笔')
  if (unknown === n) throw new Error('请在选区周围保留部分背景')
  const { session, ort } = await modelSession('migan_pipeline_v2')
  const output = await session.run({
    image: new ort.Tensor('uint8', image, [1, 3, h, w]),
    mask: new ort.Tensor('uint8', mask, [1, 1, h, w])
  })
  const tensor = output.result ?? Object.values(output)[0]
  if (!tensor?.data || tensor.data.length !== 3 * n) throw new Error('图像修复模型输出异常')
  const out = new Uint8Array(3 * n)
  const data = tensor.data as Uint8Array | Float32Array
  for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.max(0, Math.min(255, data[i])))
  return out
}

export function activate(ctx: BackgroundContext): void {
  const uploads = new Map<string, Upload>()
  const results = new Map<string, { data: Uint8Array; at: number }>()
  const prune = (): void => {
    const now = Date.now()
    for (const [id, upload] of uploads) {
      if (now - upload.at > 120000) uploads.delete(id)
    }
    for (const [id, result] of results) {
      if (now - result.at > 120000) results.delete(id)
    }
  }

  const validAiId = (id: unknown): string => {
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(id)) throw new Error('无效的图像传输标识')
    return id
  }

  ctx.handlers.register('ai-upload', (payload) => {
    const { id, offset, data } = (payload ?? {}) as { id?: unknown; offset?: unknown; data?: unknown }
    const key = validAiId(id)
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) {
      throw new Error('无效的图像数据偏移')
    }
    if (typeof data !== 'string' || !data) throw new Error('无效的图像数据')
    prune()
    let upload = uploads.get(key)
    if (!upload) {
      if (offset !== 0) throw new Error('图像数据不完整，请重试')
      if (uploads.size >= 3) uploads.delete(uploads.keys().next().value as string)
      upload = { chunks: [], length: 0, at: Date.now() }
      uploads.set(key, upload)
    }
    if (upload.length !== offset) throw new Error('图像数据顺序异常，请重试')
    upload.length += data.length
    if (upload.length > AI_UPLOAD_LIMIT) {
      uploads.delete(key)
      throw new Error('图像数据超过上限')
    }
    upload.chunks.push(data)
    upload.at = Date.now()
    return { ok: true }
  })

  ctx.handlers.register('ai-discard', (payload) => {
    const id = ((payload ?? {}) as { id?: unknown }).id
    if (typeof id === 'string') {
      uploads.delete(id)
      results.delete(id)
    }
    return { ok: true }
  })

  ctx.handlers.register('ai-segment', async (payload) => {
    const { id, width, height } = (payload ?? {}) as { id?: unknown; width?: unknown; height?: unknown }
    const key = validAiId(id)
    const upload = uploads.get(key)
    uploads.delete(key)
    if (!upload) throw new Error('图像数据已失效，请重试')
    const w = Number(width)
    const h = Number(height)
    if (w !== 320 || h !== 320) throw new Error('无效的主体分割图像尺寸')
    const pixels = Buffer.from(upload.chunks.join(''), 'base64')
    if (pixels.length !== w * h * 4) throw new Error('主体分割图像数据不完整，请重试')
    try {
      const alpha = await segmentSubject(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.length), w, h)
      return { matte: Buffer.from(alpha.buffer, alpha.byteOffset, alpha.length).toString('base64') }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      ctx.log('warn', `主体分割失败: ${message}`)
      throw new Error(message.startsWith('未能分离主体') ? message : `本机主体分割未能完成：${message}`)
    }
  })

  ctx.handlers.register('ai-inpaint', async (payload) => {
    const { id, width, height } = (payload ?? {}) as { id?: unknown; width?: unknown; height?: unknown }
    const key = validAiId(id)
    const upload = uploads.get(key)
    uploads.delete(key)
    if (!upload) throw new Error('图像数据已失效，请重试')
    const w = Number(width)
    const h = Number(height)
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 8 || h < 8 || w > 512 || h > 512) {
      throw new Error('无效的消除图像尺寸')
    }
    const pixels = Buffer.from(upload.chunks.join(''), 'base64')
    if (pixels.length !== w * h * 5) throw new Error('消除图像数据不完整，请重试')
    try {
      const result = await inpaintRegion(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.length), w, h)
      prune()
      if (results.size >= 4) results.delete(results.keys().next().value as string)
      results.set(key, { data: result, at: Date.now() })
      return { total: result.length }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      ctx.log('warn', `AI 消除失败: ${message}`)
      throw new Error(/选区太小|保留部分背景/.test(message) ? message : `本机 AI 消除未能完成：${message}`)
    }
  })

  ctx.handlers.register('ai-result', (payload) => {
    const { id, offset } = (payload ?? {}) as { id?: unknown; offset?: unknown }
    const key = validAiId(id)
    const result = results.get(key)
    if (!result) throw new Error('消除结果已失效，请重试')
    const start = Number(offset)
    if (!Number.isSafeInteger(start) || start < 0 || start > result.data.length) throw new Error('无效的结果读取偏移')
    const end = Math.min(result.data.length, start + RESULT_CHUNK)
    const slice = Buffer.from(result.data.buffer, result.data.byteOffset + start, end - start)
    const done = end >= result.data.length
    if (done) results.delete(key)
    result.at = Date.now()
    return { data: slice.toString('base64'), next: end, total: result.data.length, done }
  })
}
