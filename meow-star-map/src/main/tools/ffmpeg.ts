import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { net } from 'electron'
import { unzipSync } from 'fflate'

declare const __MSM_FFMPEG_URL__: string | undefined
declare const __MSM_FFMPEG_SHA256__: string | undefined

export type FfmpegState = 'missing' | 'downloading' | 'ready' | 'error'

export interface FfmpegStatus {
  state: FfmpegState
  path: string | null
  progress: number
  message: string | null
}

const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000
const RUN_TIMEOUT_MS = 15 * 60 * 1000

/**
 * 视频模板导出依赖的 FFmpeg：不打进安装包，首次使用时下载到用户目录（无需管理员）。
 * 下载源与摘要由构建期注入，运行期环境变量可覆盖。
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

  install(): { started: boolean } {
    if (this.status.state === 'downloading') return { started: true }
    const exe = this.locate()
    if (exe) {
      this.status = { state: 'ready', path: exe, progress: 100, message: null }
      return { started: false }
    }
    const url = (process.env.MSM_FFMPEG_URL ?? __MSM_FFMPEG_URL__ ?? '').trim()
    const sha256 = (process.env.MSM_FFMPEG_SHA256 ?? __MSM_FFMPEG_SHA256__ ?? '')
      .trim()
      .toLowerCase()
    if (!/^https:\/\//i.test(url)) {
      this.status = {
        state: 'error',
        path: null,
        progress: 0,
        message: '构建未配置 FFmpeg 下载源'
      }
      return { started: false }
    }
    this.status = { state: 'downloading', path: null, progress: 0, message: null }
    this.downloading = this.downloadAndExtract(url, sha256).finally(() => {
      this.downloading = null
    })
    return { started: true }
  }

  private async downloadAndExtract(url: string, sha256: string): Promise<void> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS)
    try {
      const response = await net.fetch(url, { signal: controller.signal })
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
      this.log('FFmpeg 已就绪')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.status = { state: 'error', path: null, progress: 0, message }
      this.log(`FFmpeg 下载失败：${message}`)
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
