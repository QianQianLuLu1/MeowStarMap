import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('插件动效偏好桥接', () => {
  const root = {
    dataset: {} as Record<string, string>,
    setAttribute: vi.fn()
  }
  const storage = { setItem: vi.fn() }

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.stubGlobal('window', { localStorage: storage })
    vi.stubGlobal('document', { documentElement: root })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('返回独立快照与统一时长，修改快照不影响宿主', async () => {
    const { createMotionApi } = await import('./motion')
    const { motionMs } = await import('@plugins/core-ui/motion/policy')
    const motion = createMotionApi()
    const first = motion.get()
    expect(first).toMatchObject({ mode: 'auto', effective: 'full', reason: '' })
    expect(first.level('controls')).toBe('full')
    expect(motion.durations).toEqual(motionMs)
    expect(Object.isFrozen(motion.durations)).toBe(true)

    first.groups.gallery = false
    expect(motion.get().groups.gallery).toBe(true)
  })

  it('偏好变化通知订阅者，分组关闭时该组为 off', async () => {
    const { createMotionApi } = await import('./motion')
    const { defaults } = await import('@plugins/core-ui/motion/policy')
    const { setMotionSettings } = await import('@plugins/core-ui/motion/settings')
    const motion = createMotionApi()
    const listener = vi.fn()
    const unsubscribe = motion.subscribe(listener)

    setMotionSettings({
      ...defaults,
      mode: 'off',
      groups: { ...defaults.groups, gallery: false }
    })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(motion.get()).toMatchObject({ mode: 'off', effective: 'off' })
    expect(motion.get().level('gallery')).toBe('off')
    expect(motion.get().level('controls')).toBe('off')

    unsubscribe()
    setMotionSettings(defaults)
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
