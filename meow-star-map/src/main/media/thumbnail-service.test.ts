import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ThumbnailService, type ThumbnailQuality } from './thumbnail-service'

const dirs: string[] = []

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-thumbnail-'))
  dirs.push(dir)
  return dir
}

function file(dir: string, name: string): string {
  const target = path.join(dir, name)
  fs.writeFileSync(target, name)
  return target
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

type Generate = (
  filePath: string,
  quality: ThumbnailQuality,
  hash: string
) => Promise<string>

/** 用桩替换真实 sharp 生成，只验证并发与去重行为 */
function stubGenerate(service: ThumbnailService, delayMs = 20, fixedHash?: string) {
  const state = { active: 0, max: 0, calls: [] as string[] }
  const target = service as unknown as {
    contentHash: (filePath: string) => Promise<string>
    generate: Generate
  }
  target.contentHash = async (filePath) => fixedHash ?? filePath
  target.generate = async (filePath) => {
    state.calls.push(filePath)
    state.active += 1
    state.max = Math.max(state.max, state.active)
    await new Promise((resolve) => setTimeout(resolve, delayMs))
    state.active -= 1
    return `/thumb/${filePath}`
  }
  return state
}

describe('ThumbnailService 并发控制', () => {
  it('同文件同档位并发只生成一次', async () => {
    const dir = tempDir()
    const aFile = file(dir, 'a.jpg')
    const service = new ThumbnailService('/unused')
    const state = stubGenerate(service)
    const [a, b] = await Promise.all([
      service.getThumbnail(aFile, 'standard'),
      service.getThumbnail(aFile, 'standard')
    ])
    expect(a).toBe(b)
    expect(state.calls).toHaveLength(1)
  })

  it('内存命中后不再调用生成', async () => {
    const dir = tempDir()
    const aFile = file(dir, 'a.jpg')
    const service = new ThumbnailService('/unused')
    const state = stubGenerate(service)
    await service.getThumbnail(aFile, 'standard')
    await service.getThumbnail(aFile, 'standard')
    expect(state.calls).toHaveLength(1)
  })

  it('不同路径命中同一内容 hash 时合并为一次生成', async () => {
    const dir = tempDir()
    const aFile = file(dir, 'a.jpg')
    const bFile = file(dir, 'b.jpg')
    const service = new ThumbnailService('/unused')
    const state = stubGenerate(service, 15, 'same-hash')
    const [a, b] = await Promise.all([
      service.getThumbnail(aFile, 'standard'),
      service.getThumbnail(bFile, 'standard')
    ])
    expect(a).toBe(b)
    expect(state.calls).toHaveLength(1)
  })

  it('不同文件全局并发生成不超过 4', async () => {
    const dir = tempDir()
    const files = Array.from({ length: 12 }, (_, index) => file(dir, `${index}.jpg`))
    const service = new ThumbnailService('/unused')
    const state = stubGenerate(service, 15)
    await Promise.all(files.map((item) => service.getThumbnail(item, 'standard')))
    expect(state.calls).toHaveLength(12)
    expect(state.max).toBeLessThanOrEqual(4)
    expect(state.max).toBeGreaterThan(1)
  })
})
