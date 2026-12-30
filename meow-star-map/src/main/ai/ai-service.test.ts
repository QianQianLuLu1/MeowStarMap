import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { validateManifest } from '../../shared/plugin-kernel/manifest'
import { AiService, type AiWorkerRunner } from './ai-service'
import { AiApprovalStore } from './approvals'
import type { AiModelDefinition } from './catalog'
import { AiModelManager } from './model-manager'

const dirs: string[] = []

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-ai-service-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function createHarness(options: {
  approve?: boolean
  confirmDownload?: boolean
  bytes?: Buffer
} = {}) {
  const dir = tempDir()
  const bytes = options.bytes ?? Buffer.from('fake-segment-model')
  const model: AiModelDefinition = {
    id: 'segment-test',
    task: 'segment',
    name: '测试分割模型',
    description: '测试',
    version: '1',
    sizeBytes: bytes.length,
    license: 'MIT',
    url: 'https://example.test/segment.onnx',
    sha256: createHash('sha256').update(bytes).digest('hex'),
    fileName: 'segment-test.onnx',
    recommended: true,
    adapter: { kind: 'segment', inputSize: 320, mean: [0, 0, 0], std: [1, 1, 1] }
  }
  const manifest = validateManifest({
    name: 'nikki.photostudio',
    version: '1.0.3',
    kind: 'extension',
    type: 'renderer',
    engines: { meowStarMap: '^3.0.0' },
    slots: ['media.actions'],
    permissions: ['handlers.call', 'ai.infer'],
    ai: { tasks: ['segment', 'inpaint'] },
    description: '大喵相机工坊'
  })
  const approvals = new AiApprovalStore(path.join(dir, 'approvals.json'))
  const models = new AiModelManager(
    path.join(dir, 'models'),
    path.join(dir, 'state.json'),
    async () => new Response(new Uint8Array(bytes), { status: 200 }),
    () => {},
    undefined,
    [model]
  )
  const runner: AiWorkerRunner & { run: ReturnType<typeof vi.fn> } = {
    run: vi.fn(async () => 'data:image/png;base64,AAAA'),
    dispose: vi.fn()
  }
  const confirmApproval = vi.fn(async () => options.approve ?? true)
  const confirmDownload = vi.fn(async () => options.confirmDownload ?? true)
  const service = new AiService({
    models,
    approvals,
    getManifest: (name) => (name === 'nikki.photostudio' ? manifest : undefined),
    isPluginEnabled: (name) => name === 'nikki.photostudio',
    confirmApproval,
    confirmDownload,
    runner,
    runtimeDir: dir,
    log: () => {}
  })
  return { service, approvals, models, runner, confirmApproval, confirmDownload, manifest }
}

describe('宿主统一 AI 服务', () => {
  it('首次调用弹授权并下载模型，之后复用授权与推理结果', async () => {
    const { service, approvals, runner, confirmApproval, confirmDownload } = createHarness()
    const input = {
      task: 'segment' as const,
      image: 'data:image/png;base64,iVBORw0KGgo='
    }
    const result = await service.run('nikki.photostudio', input)
    expect(result.dataUrl).toBe('data:image/png;base64,AAAA')
    expect(confirmApproval).toHaveBeenCalledTimes(1)
    expect(confirmApproval).toHaveBeenCalledWith(
      expect.objectContaining({
        plugin: 'nikki.photostudio',
        tasks: ['segment', 'inpaint']
      })
    )
    expect(confirmDownload).toHaveBeenCalledTimes(1)
    expect(approvals.status('nikki.photostudio', '1.0.3', 'segment')).toBe('approved')
    expect(runner.run).toHaveBeenCalledTimes(1)
    expect(runner.run.mock.calls[0]?.[0]).toMatchObject({
      task: 'segment',
      adapter: expect.objectContaining({ kind: 'segment' })
    })
    await service.run('nikki.photostudio', input)
    expect(confirmApproval).toHaveBeenCalledTimes(1)
    expect(confirmDownload).toHaveBeenCalledTimes(1)
    expect(runner.run).toHaveBeenCalledTimes(2)
  })

  it('拒绝授权后持久化拒绝并阻止调用', async () => {
    const { service, confirmApproval, runner } = createHarness({ approve: false })
    await expect(
      service.run('nikki.photostudio', { task: 'segment', image: 'data:image/png;base64,AAAA' })
    ).rejects.toThrow('未授权')
    expect(confirmApproval).toHaveBeenCalledTimes(1)
    expect(runner.run).not.toHaveBeenCalled()
    await expect(
      service.run('nikki.photostudio', { task: 'segment', image: 'data:image/png;base64,AAAA' })
    ).rejects.toThrow('拒绝')
    expect(confirmApproval).toHaveBeenCalledTimes(1)
  })

  it('未声明任务直接拒绝，不弹授权', async () => {
    const { service, confirmApproval } = createHarness()
    await expect(
      service.run('nikki.photostudio', { task: 'upscale', image: 'data:image/png;base64,AAAA' })
    ).rejects.toThrow('未在清单中声明')
    expect(confirmApproval).not.toHaveBeenCalled()
  })

  it('取消模型下载后给出可操作错误', async () => {
    const { service, confirmDownload, runner } = createHarness({ confirmDownload: false })
    await expect(
      service.run('nikki.photostudio', { task: 'segment', image: 'data:image/png;base64,AAAA' })
    ).rejects.toThrow('设置 → AI 模型')
    expect(confirmDownload).toHaveBeenCalledTimes(1)
    expect(runner.run).not.toHaveBeenCalled()
  })

  it('撤回授权与查询授权记录', async () => {
    const { service, approvals } = createHarness()
    approvals.set('nikki.photostudio', '1.0.3', true, ['segment'])
    expect(service.grants()).toHaveLength(1)
    service.revoke('nikki.photostudio')
    expect(service.grants()).toEqual([])
  })
})
