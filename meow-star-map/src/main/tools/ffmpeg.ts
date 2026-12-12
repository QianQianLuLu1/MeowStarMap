import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { net } from 'electron'
import { unzipSync } from 'fflate'

declare const __MSM_FFMPEG_SOURCES__: string | undefined

export type FfmpegState = 'missing' | 'downloading' | 'ready' | 'error'

export interface FfmpegStatus {
  state: FfmpegState
  path: string | null
  progress: number
  message: string | null
}

export interface FfmpegSource {
  url: string
  sha256?: string
}

const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000
const RUN_TIMEOUT_MS = 15 * 60 * 1000
const PROBE_BYTES = 256 * 1024
const PROBE_TIMEOUT_MS = 6 * 1000

/** 兼容 JSON 数组与逗号/换行分隔的 `url#sha256` 写法 */
export function parseFfmpegSources(raw: string | undefined | null): FfmpegSource[] {
  const text = (raw ?? '').trim()
  if (!text) return []
  try {
    const data: unknown = JSON.parse(text)
    if (Array.isArray(data)) {
      return data
        .flatMap((item): FfmpegSource[] => {
          if (typeof item === 'string') return [{ url: item.trim() }]
          if (item === null || typeof item !== 'object') return []
          const record = item as { url?: unknown; sha256?: unknown }
          if (typeof record.url !== 'string') return []
          return [
            {
              url: record.url.trim(),
              ...(typeof record.sha256 === 'string' && record.sha256.trim()
                ? { sha256: record.sha256.trim() }
                : {})
            }
          ]
        })
        .filter((source) => source.url.length > 0)
    }
  } catch {
    // 非 JSON，按逗号/换行分隔解析
  }
  return text
    .split(/[\r\n,]+/)
    .map((part) => {
      const [url, sha256] = part.split('#')
      return { url: (url ?? '').trim(), ...(sha256?.trim() ? { sha256: sha256.trim() } : {}) }
    })
    .filter((source) => source.url.length > 0)
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/**
 * 视频模板导出依赖的 FFmpeg：不打进安装包，首次使用时下载到用户目录（无需管理员）。
 * 候选下载源与摘要由构建期注入，运行期同名环境变量可覆盖；下载前测速选最快，失败自动切换。
 */
export class FfmpegService {
  private status: FfmpegStatus
  private downloading: Promise<void> | null = null

  constructor(
    private readonly toolsDir: string,
    private readonly log: (message: string) => void
  ) {
    const exe = this.locate()
    this.status = exe
      ? { state: 'ready', path: exe, progress: 100, message: null }
      : { state: 'missing', path: null, progress: 0, message: null }
  }

  private exePath(): string {
    return path.join(this.toolsDir, 'ffmpeg.exe')
  }

  private locate(): string | null {
    const exe = this.exePath()
    return fs.existsSync(exe) ? exe : null
  }

  getStatus(): FfmpegStatus {
    if (this.status.state !== 'downloading') {
      const exe = this.locate()
      if (exe) this.status = { state: 'ready', path: exe, progress: 100, message: null }
      else if (this.status.state === 'ready') {
        this.status = { state: 'missing', path: null, progress: 0, message: null }
      }
    }
    return { ...this.status }
  }

  private sources(): FfmpegSource[] {
    const runtime = parseFfmpegSources(process.env['MSM_FFMPEG_SOURCES'])
    if (runtime.length > 0) return runtime
    const legacyUrl = (process.env['MSM_FFMPEG_URL'] ?? '').trim()
    if (legacyUrl) {
      return [
        {
          url: legacyUrl,
          ...((process.env['MSM_FFMPEG_SHA256'] ?? '').trim()
            ? { sha256: (process.env['MSM_FFMPEG_SHA256'] ?? '').trim() }
            : {})
        }
      ]
    }
    return parseFfmpegSources(
      typeof __MSM_FFMPEG_SOURCES__ === 'string' ? __MSM_FFMPEG_SOURCES__ : undefined
    )
  }

  install(): { started: boolean } {
    if (this.status.state === 'downloading') return { started: true }
    const exe = this.locate()
    if (exe) {
      this.status = { state: 'ready', path: exe, progress: 100, message: null }
      return { started: false }
    }
    const sources = this.sources().filter((source) => /^https:\/\//i.test(source.url))
    if (sources.length === 0) {
      this.status = {
        state: 'error',
        path: null,
        progress: 0,
        message: '构建未配置 FFmpeg 下载源'
      }
      return { started: false }
    }
    this.status = {
      state: 'downloading',
      path: null,
      progress: 0,
      message: '正在测试下载源…'
    }
    this.downloading = this.installFromSources(sources)
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        this.status = { state: 'error', path: null, progress: 0, message }
        this.log(`FFmpeg 下载失败：${message}`)
      })
      .finally(() => {
        this.downloading = null
      })
    return { started: true }
  }

  private async installFromSources(sources: FfmpegSource[]): Promise<void> {
    const ordered = await this.orderBySpeed(sources)
    let lastError: Error | null = null
    for (let index = 0; index < ordered.length; index += 1) {
      const source = ordered[index]
      if (!source) continue
      if (index > 0) {
        this.status = { ...this.status, progress: 0, message: '下载失败，切换备用源…' }
        this.log(`FFmpeg 切换下载源：${hostOf(source.url)}`)
      }
      try {
        await this.downloadAndExtract(source)
        return
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error))
        this.log(`FFmpeg 源 ${hostOf(source.url)} 失败：${lastError.message}`)
      }
    }
    throw lastError ?? new Error('没有可用的 FFmpeg 下载源')
  }

  /** 每个源先拉取一小段测吞吐，快的排前面；全部不可达时保持原顺序交给下载阶段报错 */
  private async orderBySpeed(sources: FfmpegSource[]): Promise<FfmpegSource[]> {
    const probes = await Promise.all(
      sources.map(async (source) => {
        const started = Date.now()
        let bytes = 0
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS)
        try {
          const response = await net.fetch(source.url, {
            headers: { Range: `bytes=0-${PROBE_BYTES - 1}` },
            signal: controller.signal
          })
          if (!response.ok && response.status !== 206) {
            throw new Error(`HTTP ${response.status}`)
          }
          const reader = response.body?.getReader()
          if (reader) {
            while (bytes < PROBE_BYTES) {
              const { done, value } = await reader.read()
              if (done) break
              bytes += value.byteLength
            }
            await reader.cancel().catch(() => undefined)
          }
        } catch {
          bytes = 0
        } finally {
          clearTimeout(timer)
        }
        return { source, bytes, elapsed: Math.max(1, Date.now() - started) }
      })
    )
    const reachable = probes
      .filter((probe) => probe.bytes > 0)
      .sort((a, b) => b.bytes / b.elapsed - a.bytes / a.elapsed)
    const unreachable = probes.filter((probe) => probe.bytes === 0)
    return [...reachable, ...unreachable].map((probe) => probe.source)
  }

  private async downloadAndExtract(source: FfmpegSource): Promise<void> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)
    try {
      this.status = {
        state: 'downloading',
        path: null,
        progress: 0,
        message: `正在从 ${hostOf(source.url)} 下载`
      }
      const response = await net.fetch(source.url, { signal: controller.signal })
      if (!response.ok) throw new Error(`下载失败：HTTP ${response.status}`)
      const total = Number(response.headers.get('content-length') ?? 0)
      const reader = response.body?.getReader()
      if (!reader) throw new Error('下载流不可用')
      const chunks: Buffer[] = []
      let received = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(Buffer.from(value))
        received += value.byteLength
        const progress =
          total > 0
            ? Math.min(99, Math.round((received / total) * 100))
            : Math.min(90, this.status.progress + 1)
        this.status = { ...this.status, progress }
      }
      const archive = Buffer.concat(chunks)
      const sha256 = (source.sha256 ?? '').trim().toLowerCase()
      if (sha256) {
        const digest = crypto.createHash('sha256').update(archive).digest('hex')
        if (digest !== sha256) throw new Error('FFmpeg 校验失败，请重试')
      }
      const entries = unzipSync(new Uint8Array(archive))
      let executable: Uint8Array | null = null
      for (const [name, data] of Object.entries(entries)) {
        const normalized = name.replace(/\\/g, '/').toLowerCase()
        if (!normalized.endsWith('/ffmpeg.exe') && normalized !== 'ffmpeg.exe') continue
        if (!executable || normalized.includes('/bin/')) executable = data
      }
      if (!executable) throw new Error('压缩包中未找到 ffmpeg.exe')
      await fsp.mkdir(this.toolsDir, { recursive: true })
      const target = this.exePath()
      const temp = `${target}.${process.pid}.tmp`
      await fsp.writeFile(temp, executable)
      await fsp.rename(temp, target)
      this.status = { state: 'ready', path: target, progress: 100, message: null }
      this.log(`FFmpeg 已就绪（${hostOf(source.url)}）`)
    } catch (error) {
      if (controller.signal.aborted) throw new Error('下载超时')
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  async run(args: string[]): Promise<{ code: number; stderr: string }> {
    const exe = this.locate()
    if (!exe) throw new Error('FFmpeg 未就绪')
    return new Promise((resolve, reject) => {
      const child = spawn(exe, args, { windowsHide: true })
      let stderr = ''
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        child.kill()
      }, RUN_TIMEOUT_MS)
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-8000)
      })
      child.on('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (timedOut) reject(new Error('FFmpeg 处理超时'))
        else resolve({ code: code ?? -1, stderr })
      })
    })
  }
}
