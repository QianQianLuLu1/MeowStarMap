import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaults, groups } from './policy'

describe('动效设置与帧采样', () => {
  const listeners = new Map<string, () => void>()
  const root = {
    dataset: { motion: '' },
    setAttribute: vi.fn(),
    style: { setProperty: vi.fn() }
  }
  const storage = { getItem: vi.fn(), setItem: vi.fn() }
  const target = {
    addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type)
  }
  const query = { ...target, matches: false }
  const frames = new Map<number, FrameRequestCallback>()
  let id = 0
  let dispose: () => void

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    query.matches = false
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 })
    vi.stubGlobal('document', { ...target, documentElement: root, hidden: false })
    vi.stubGlobal('window', { ...target, localStorage: storage, matchMedia: () => query })
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
      frames.set(++id, fn)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (n: number) => frames.delete(n))
  })

  afterEach(() => {
    dispose()
    vi.unstubAllGlobals()
    expect(listeners.size).toBe(0)
    expect(frames.size).toBe(0)
  })

  it('首帧应用持久化偏好，系统切换时保留分组选择', async () => {
    const { initMotion } = await import('./settings')
    storage.getItem.mockReturnValueOnce('{"mode":"auto","groups":{"gallery":false}}')
    dispose = initMotion(false)
    expect(root.dataset.motion).toBe('full')
    query.matches = true
    listeners.get('change')?.()
    expect(root.dataset.motion).toBe('reduced')
    for (const key of groups) {
      expect(root.setAttribute).toHaveBeenCalledWith('data-motion-' + key, key === 'gallery' ? 'off' : 'reduced')
    }
    query.matches = false
    listeners.get('change')?.()
    expect(root.dataset.motion).toBe('full')
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('存储不可用时仍能立即关闭，取消所有未完成的采样', async () => {
    const { initMotion, sampleMotion, setMotionSettings } = await import('./settings')
    const denied = () => { throw new Error('storage denied') }
    storage.getItem.mockImplementationOnce(denied)
    storage.setItem.mockImplementationOnce(denied)
    dispose = initMotion(true)
    sampleMotion()
    expect(frames.size).toBe(1)
    setMotionSettings({ ...defaults, mode: 'off' })
    expect(root.dataset.motion).toBe('off')
    expect(frames.size).toBe(0)
    sampleMotion()
    expect(frames.size).toBe(0)
  })

  it.each(['auto', 'full'] as const)('低配设备的 %s 保留全部动效，系统偏好仅约束自动', async mode => {
    const { initMotion, getWorkPressure } = await import('./settings')
    vi.stubGlobal('navigator', { hardwareConcurrency: 2 })
    storage.getItem.mockReturnValueOnce(JSON.stringify({ mode }))
    dispose = initMotion(false)
    expect(getWorkPressure()).toBe(1)
    expect(root.dataset.motion).toBe('full')
    query.matches = true
    listeners.get('change')?.()
    expect(root.dataset.motion).toBe(mode === 'auto' ? 'reduced' : 'full')
  })

  it.each(['auto', 'full'] as const)('慢帧只调整 %s 调度预算，不重写视觉样式', async mode => {
    storage.getItem.mockReturnValueOnce(JSON.stringify({ mode }))
    const { initMotion, sampleMotion, getWorkPressure } = await import('./settings')
    dispose = initMotion(true)
    function sample(interval: number) {
      sampleMotion()
      sampleMotion()
      expect(frames.size).toBe(1)
      for (let i = 1; i <= 30 && frames.size; i++) {
        const fn = frames.get(id)
        frames.delete(id)
        fn?.(interval * i)
      }
      expect(frames.size).toBe(0)
    }
    sample(40)
    sample(16)
    sample(80)
    expect(root.dataset.motion).toBe('full')
    expect(getWorkPressure()).toBe(0)
    sample(40)
    expect(getWorkPressure()).toBe(1)
    sample(40)
    sample(40)
    expect(getWorkPressure()).toBe(2)
    expect(root.dataset.motion).toBe('full')
    expect(root.setAttribute).toHaveBeenCalledTimes(groups.length)
    expect(storage.setItem).not.toHaveBeenCalled()
    sampleMotion()
    expect(frames.size).toBe(1)
    const { setMotionSettings } = await import('./settings')
    setMotionSettings({ ...defaults, mode: 'off' })
    expect(frames.size).toBe(0)
  })
})
