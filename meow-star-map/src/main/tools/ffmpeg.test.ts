import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { zipSync } from 'fflate'
import { FfmpegService, parseFfmpegSources } from './ffmpeg'

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }))
vi.mock('electron', () => ({
  net: { fetch: (...args: unknown[]) => fetchMock(...args) }
}))

function zipArchive(content: Uint8Array): Buffer {
  return Buffer.from(zipSync({ 'ffmpeg.exe': content }))
}

function okResponse(body: Uint8Array, status = 200): Response {
  return new Response(body as unknown as BodyInit, {
    status,
    headers: { 'content-length': String(body.byteLength) }
  })
}

function waitForState(service: FfmpegService, timeoutMs = 3000): Promise<string> {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const tick = (): void => {
      const state = service.getStatus().state
      if (state === 'ready' || state === 'error') {
        resolve(state)
        return
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error('等待 FFmpeg 状态超时'))
        return
      }
      setTimeout(tick, 10)
    }
    tick()
  })
}

describe('parseFfmpegSources', () => {
  it('解析 JSON 数组', () => {
    const sources = parseFfmpegSources(
      '[{"url":"https://a.example/f.zip","sha256":"abc"},{"url":"https://b.example/f.zip"}]'
    )
    expect(sources).toEqual([
      { url: 'https://a.example/f.zip', sha256: 'abc' },
      { url: 'https://b.example/f.zip' }
    ])
  })

  it('解析逗号或换行分隔的 url#sha256', () => {
    const sources = parseFfmpegSources('https://a.example/f.zip#abc\nhttps://b.example/f.zip')
    expect(sources).toEqual([
      { url: 'https://a.example/f.zip', sha256: 'abc' },
      { url: 'https://b.example/f.zip' }
    ])
  })

  it('忽略空值与非法条目', () => {
    expect(parseFfmpegSources('')).toEqual([])
    expect(parseFfmpegSources('  ,  \n')).toEqual([])
    expect(parseFfmpegSources('[{"sha256":"abc"},null,"https://a.example/f.zip"]')).toEqual([
      { url: 'https://a.example/f.zip' }
    ])
  })
})

describe('FfmpegService 候选源', () => {
  let toolsDir: string
  let zip: Buffer
  let zipSha256: string

  beforeEach(() => {
    toolsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-ffmpeg-'))
    zip = zipArchive(new Uint8Array([1, 2, 3, 4]))
    zipSha256 = crypto.createHash('sha256').update(zip).digest('hex')
    fetchMock.mockReset()
  })

  afterEach(() => {
    fs.rmSync(toolsDir, { recursive: true, force: true })
    delete process.env.MSM_FFMPEG_SOURCES
    delete process.env.MSM_FFMPEG_URL
    delete process.env.MSM_FFMPEG_SHA256
  })

  it('首个源下载失败时自动切换下一个源', async () => {
    process.env.MSM_FFMPEG_SOURCES = JSON.stringify([
      { url: 'https://broken.example/f.zip' },
      { url: 'https://good.example/f.zip', sha256: zipSha256 }
    ])
    fetchMock.mockImplementation(async (url: string, init?: { headers?: Record<string, string> }) => {
      const isProbe = Boolean(init?.headers && 'Range' in init.headers)
      if (url.includes('broken')) {
        return isProbe ? okResponse(zip.subarray(0, 16), 206) : new Response('boom', { status: 500 })
      }
      return okResponse(isProbe ? zip.subarray(0, 16) : zip, isProbe ? 206 : 200)
    })

    const service = new FfmpegService(toolsDir, () => undefined)
    expect(service.install().started).toBe(true)
    expect(await waitForState(service)).toBe('ready')
    expect(fs.readFileSync(path.join(toolsDir, 'ffmpeg.exe'))).toEqual(Buffer.from([1, 2, 3, 4]))
  })

  it('摘要校验失败时切换下一个源', async () => {
    process.env.MSM_FFMPEG_SOURCES = JSON.stringify([
      { url: 'https://badsha.example/f.zip', sha256: 'deadbeef' },
      { url: 'https://good.example/f.zip', sha256: zipSha256 }
    ])
    fetchMock.mockImplementation(async (url: string, init?: { headers?: Record<string, string> }) => {
      const isProbe = Boolean(init?.headers && 'Range' in init.headers)
      return okResponse(isProbe ? zip.subarray(0, 16) : zip, isProbe ? 206 : 200)
    })

    const service = new FfmpegService(toolsDir, () => undefined)
    service.install()
    expect(await waitForState(service)).toBe('ready')
    expect(fs.readFileSync(path.join(toolsDir, 'ffmpeg.exe'))).toEqual(Buffer.from([1, 2, 3, 4]))
  })
})
