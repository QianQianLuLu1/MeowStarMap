import { describe, expect, it } from 'vitest'
import { channels } from './index'
import { contractEvents, isKnownEvent } from './events'

describe('扫描契约与事件表', () => {
  it('scanner:start 默认增量', () => {
    const parsed = channels['scanner:start'].input.parse({})
    expect(parsed).toEqual({ incremental: true })
  })

  it('scanner:status 出参可校验', () => {
    const status = {
      status: 'running',
      phase: 'scanning',
      scanned: 10,
      found: 2,
      saved: 2,
      currentPath: 'D:\\X6Game\\Saved\\GamePlayPhotos\\1\\a.jpg',
      roots: ['D:\\X6Game\\Saved\\GamePlayPhotos'],
      startedAt: new Date().toISOString(),
      finishedAt: null,
      message: null
    }
    expect(channels['scanner:status'].output.safeParse(status).success).toBe(true)
    expect(channels['scanner:status'].output.safeParse({ ...status, status: 'paused' }).success).toBe(
      false
    )
  })

  it('事件白名单拒绝未知事件', () => {
    expect(isKnownEvent('scanner:progress')).toBe(true)
    expect(isKnownEvent('media:updated')).toBe(true)
    expect(isKnownEvent('scanner:complete')).toBe(true)
    expect(isKnownEvent('window:resized')).toBe(true)
    expect(isKnownEvent('plugins:task')).toBe(true)
    expect(isKnownEvent('plugins:notice')).toBe(true)
    expect(isKnownEvent('ai:model-progress')).toBe(true)
    expect(isKnownEvent('plugins:event')).toBe(true)
    expect(isKnownEvent('settings:changed')).toBe(true)
    expect(isKnownEvent('window:fullscreen')).toBe(true)
    expect(isKnownEvent('nope')).toBe(false)
    expect(isKnownEvent('toString')).toBe(false)
    expect(Object.keys(contractEvents)).toHaveLength(11)
  })
})
