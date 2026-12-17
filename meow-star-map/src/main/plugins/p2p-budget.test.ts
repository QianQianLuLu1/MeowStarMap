import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { P2pBudgetService } from './p2p-budget'

const dirs: string[] = []
const GB = 1024 ** 3

function service(now: () => Date, options = {}): P2pBudgetService {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-budget-'))
  dirs.push(dir)
  return new P2pBudgetService(path.join(dir, 'budget.json'), { now, ...options })
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('P2pBudgetService', () => {
  it('按确认线要求确认，并在越线后暂停', () => {
    const svc = service(() => new Date(2026, 11, 13, 12, 0, 0))
    const decision = svc.authorize(9 * GB)
    expect(decision.needsConfirm).toBe(false)
    expect(decision.softLimit).toBe(true)
    expect(svc.authorize(11 * GB).needsConfirm).toBe(true)

    const first = svc.report(9 * GB)
    expect(first.paused).toBe(false)
    const second = svc.report(2 * GB)
    expect(second.paused).toBe(true)
    expect(second.uploadedTodayBytes).toBe(11 * GB)
  })

  it('确认后的本次额度可越过确认线完成传输，额度用尽后再次要求确认', () => {
    const svc = service(() => new Date(2026, 11, 13, 12, 0, 0))
    expect(svc.authorize(11 * GB).needsConfirm).toBe(true)
    svc.confirm(11 * GB)
    expect(svc.report(11 * GB).paused).toBe(false)
    expect(svc.authorize(1).needsConfirm).toBe(true)
    svc.confirm(1)
    expect(svc.report(1).paused).toBe(false)
  })

  it('确认额度在自然日滚动后失效', () => {
    let now = new Date(2026, 11, 13, 23, 59)
    const svc = service(() => now)
    svc.confirm(11 * GB)
    expect(svc.report(11 * GB).paused).toBe(false)
    now = new Date(2026, 11, 14, 0, 1)
    expect(svc.authorize(1).needsConfirm).toBe(false)
    expect(svc.report(1).paused).toBe(false)
  })

  it('自然日与自然月滚动归零', () => {
    let now = new Date(2026, 11, 13, 23, 59)
    const svc = service(() => now)
    svc.report(1 * GB)
    now = new Date(2026, 11, 14, 0, 1)
    expect(svc.state()).toMatchObject({ uploadedTodayBytes: 0, uploadedMonthBytes: 1 * GB })
    now = new Date(2027, 0, 1, 0, 1)
    expect(svc.state()).toMatchObject({ uploadedTodayBytes: 0, uploadedMonthBytes: 0 })
  })

  it('拒绝非法字节数', () => {
    const svc = service(() => new Date())
    expect(() => svc.report(-1)).toThrow('不合法')
    expect(() => svc.authorize(1.5)).toThrow('不合法')
  })
})
