import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AiApprovalStore } from './approvals'

const dirs: string[] = []

function tempFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-ai-approvals-'))
  dirs.push(dir)
  return path.join(dir, 'approvals.json')
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('AI 授权存储', () => {
  it('按插件版本与任务记录授权，并持久化', () => {
    const file = tempFile()
    const store = new AiApprovalStore(file)
    expect(store.status('nikki.photostudio', '1.0.3', 'segment')).toBe('unknown')
    store.set('nikki.photostudio', '1.0.3', true, ['segment', 'inpaint'])
    expect(store.status('nikki.photostudio', '1.0.3', 'segment')).toBe('approved')
    expect(store.status('nikki.photostudio', '1.0.4', 'segment')).toBe('unknown')
    expect(store.status('nikki.photostudio', '1.0.3', 'upscale')).toBe('unknown')
    const reloaded = new AiApprovalStore(file)
    expect(reloaded.status('nikki.photostudio', '1.0.3', 'inpaint')).toBe('approved')
    expect(reloaded.list()).toEqual([
      {
        plugin: 'nikki.photostudio',
        version: '1.0.3',
        status: 'approved',
        tasks: ['segment', 'inpaint']
      }
    ])
    reloaded.forget('nikki.photostudio')
    expect(reloaded.status('nikki.photostudio', '1.0.3', 'segment')).toBe('unknown')
  })

  it('拒绝状态同样持久化，重置后重新询问', () => {
    const file = tempFile()
    const store = new AiApprovalStore(file)
    store.set('p', '1.0.0', false, ['segment'])
    expect(store.status('p', '1.0.0', 'segment')).toBe('denied')
    expect(store.list()[0]?.status).toBe('denied')
    store.forget('p')
    expect(store.status('p', '1.0.0', 'segment')).toBe('unknown')
  })
})
