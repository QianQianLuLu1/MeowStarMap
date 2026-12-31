import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AiModelProgressEvent } from '../../shared/contracts/domains/ai'
import type { AiModelDefinition } from './catalog'
import { AiModelManager, type AiFetch } from './model-manager'

const dirs: string[] = []

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-ai-models-'))
  dirs.push(dir)
  return dir
}

function fakeModel(id: string, task: 'segment' | 'inpaint', data: Buffer, recommended: boolean): AiModelDefinition {
  return {
    id,
    task,
    name: id,
    description: id,
    version: '1',
    sizeBytes: data.length,
    license: 'MIT',
    url: `https://example.test/${id}`,
    sha256: createHash('sha256').update(data).digest('hex'),
    fileName: `${id}.onnx`,
    recommended,
    adapter: task === 'segment'
      ? { kind: 'segment', inputSize: 320, mean: [0, 0, 0], std: [1, 1, 1] }
      : { kind: 'inpaint', engine: 'migan' }
  }
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('AI 模型管理', () => {
  it('默认按任务推荐模型，未下载不可选用；下载后校验并持久化选择', async () => {
    const dir = tempDir()
    const fast = Buffer.from('fast-model-bytes')
    const high = Buffer.from('high-quality-model-bytes')
    const catalog = [
      fakeModel('segment-fast', 'segment', fast, false),
      fakeModel('segment-high', 'segment', high, true)
    ]
    const fetchImpl = vi.fn<AiFetch>(async (url) => {
      const body = url.endsWith('segment-fast') ? fast : high
      return new Response(new Uint8Array(body), { status: 200 })
    })
    const progress: AiModelProgressEvent[] = []
    const manager = new AiModelManager(
      path.join(dir, 'models'),
      path.join(dir, 'state.json'),
      fetchImpl,
      (event) => progress.push(event),
      undefined,
      catalog
    )
    expect(manager.list().models.some((model) => model.selected)).toBe(false)
    expect(() => manager.select('segment', 'segment-fast')).toThrow('尚未下载')
    await manager.downloadAndWait('segment-fast')
    expect(fs.existsSync(path.join(dir, 'models', 'segment-fast.onnx'))).toBe(true)
    expect(progress.at(-1)?.state).toBe('ready')
    const state = manager.select('segment', 'segment-fast')
    expect(state.models.find((model) => model.id === 'segment-fast')?.selected).toBe(true)
    const reloaded = new AiModelManager(
      path.join(dir, 'models'),
      path.join(dir, 'state.json'),
      fetchImpl,
      () => {},
      undefined,
      catalog
    )
    expect(reloaded.selectedModel('segment')?.id).toBe('segment-fast')
    expect(reloaded.list().models.find((model) => model.id === 'segment-fast')?.downloaded).toBe(true)
  })

  it('校验失败时不保留模型文件并记录错误状态', async () => {
    const dir = tempDir()
    const expected = Buffer.from('expected-model')
    const catalog = [fakeModel('segment-bad', 'segment', expected, true)]
    const manager = new AiModelManager(
      path.join(dir, 'models'),
      path.join(dir, 'state.json'),
      async () => new Response(new Uint8Array(Buffer.from('tampered-model')), { status: 200 }),
      () => {},
      undefined,
      [catalog[0]!]
    )
    await expect(manager.downloadAndWait('segment-bad')).rejects.toThrow('校验失败')
    expect(manager.list().models[0]?.state).toBe('error')
    expect(fs.existsSync(path.join(dir, 'models', 'segment-bad.onnx'))).toBe(false)
    expect(fs.existsSync(path.join(dir, 'models', 'segment-bad.onnx.part'))).toBe(false)
  })

  it('删除当前选用模型后回落到推荐模型', async () => {
    const dir = tempDir()
    const fast = Buffer.from('fast')
    const high = Buffer.from('high')
    const catalog = [
      fakeModel('segment-fast', 'segment', fast, false),
      fakeModel('segment-high', 'segment', high, true)
    ]
    const manager = new AiModelManager(
      path.join(dir, 'models'),
      path.join(dir, 'state.json'),
      async (url) => new Response(new Uint8Array(url.endsWith('segment-fast') ? fast : high), { status: 200 }),
      () => {},
      undefined,
      catalog
    )
    await manager.downloadAndWait('segment-fast')
    await manager.downloadAndWait('segment-high')
    manager.select('segment', 'segment-fast')
    const state = manager.remove('segment-fast')
    expect(state.models.find((model) => model.id === 'segment-high')?.selected).toBe(true)
    expect(state.models.find((model) => model.id === 'segment-fast')?.downloaded).toBe(false)
  })

  it('下载大小不符时拒绝并清理临时文件', async () => {
    const dir = tempDir()
    const expected = Buffer.from('expected-long-model-bytes')
    const catalog = [fakeModel('segment-size', 'segment', expected, true)]
    const manager = new AiModelManager(
      path.join(dir, 'models'),
      path.join(dir, 'state.json'),
      async () => new Response(new Uint8Array(Buffer.from('short')), { status: 200 }),
      () => {},
      undefined,
      catalog
    )
    await expect(manager.downloadAndWait('segment-size')).rejects.toThrow('大小不符')
    expect(manager.list().models[0]?.state).toBe('error')
  })
})
