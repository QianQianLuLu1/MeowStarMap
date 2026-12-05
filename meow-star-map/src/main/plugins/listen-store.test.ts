import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ListenApprovalStore } from './listen-store'

const dirs: string[] = []

function tempFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-listen-approval-'))
  dirs.push(dir)
  return path.join(dir, 'listen-approvals.json')
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('ListenApprovalStore', () => {
  it('按插件版本记录授权结果并持久化', () => {
    const file = tempFile()
    const store = new ListenApprovalStore(file)
    expect(store.status('sync', '1.0.0')).toBe('unknown')

    store.set('sync', '1.0.0', true)
    expect(new ListenApprovalStore(file).status('sync', '1.0.0')).toBe('approved')

    store.set('sync', '1.0.0', false)
    expect(new ListenApprovalStore(file).status('sync', '1.0.0')).toBe('denied')
  })

  it('插件升级后重新征求授权', () => {
    const file = tempFile()
    const store = new ListenApprovalStore(file)
    store.set('sync', '1.0.0', true)
    expect(store.status('sync', '1.1.0')).toBe('unknown')
  })

  it('卸载时清除记录', () => {
    const file = tempFile()
    const store = new ListenApprovalStore(file)
    store.set('sync', '1.0.0', true)
    store.forget('sync')
    expect(new ListenApprovalStore(file).status('sync', '1.0.0')).toBe('unknown')
  })
})
