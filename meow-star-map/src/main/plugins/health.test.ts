import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HealthMonitor, type HealthDecision, type HealthTarget } from './health'

const target: HealthTarget = { name: 'meow-star-map.example-extension', kind: 'extension' }

describe('HealthMonitor', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('超时触发询问并落地判定', async () => {
    const onTimeout = vi.fn(async (): Promise<HealthDecision> => 'plugin-abnormal')
    const onDecision = vi.fn()
    const monitor = new HealthMonitor({ uiReadyTimeoutMs: 1000, onTimeout, onDecision })

    monitor.expect(target)
    expect(monitor.isWaiting(target.name)).toBe(true)

    await vi.advanceTimersByTimeAsync(1000)
    expect(onTimeout).toHaveBeenCalledWith(target)
    expect(onDecision).toHaveBeenCalledWith(target, 'plugin-abnormal')
    expect(monitor.isWaiting(target.name)).toBe(false)
  })

  it('心跳到达后取消计时', async () => {
    const onTimeout = vi.fn(async (): Promise<HealthDecision> => 'plugin-abnormal')
    const onDecision = vi.fn()
    const monitor = new HealthMonitor({ uiReadyTimeoutMs: 1000, onTimeout, onDecision })

    monitor.expect(target)
    monitor.markReady(target.name)
    expect(monitor.isWaiting(target.name)).toBe(false)

    await vi.advanceTimersByTimeAsync(5000)
    expect(onTimeout).not.toHaveBeenCalled()
    expect(onDecision).not.toHaveBeenCalled()
  })

  it('心跳先于 expect 时，后续 expect 不再计时', async () => {
    const onTimeout = vi.fn(async (): Promise<HealthDecision> => 'plugin-abnormal')
    const monitor = new HealthMonitor({
      uiReadyTimeoutMs: 1000,
      onTimeout,
      onDecision: vi.fn()
    })

    monitor.markReady(target.name)
    monitor.expect(target)
    expect(monitor.isWaiting(target.name)).toBe(false)

    await vi.advanceTimersByTimeAsync(5000)
    expect(onTimeout).not.toHaveBeenCalled()
  })

  it('重复 expect 不重复计时', async () => {
    const onTimeout = vi.fn(async (): Promise<HealthDecision> => 'plugin-healthy')
    const onDecision = vi.fn()
    const monitor = new HealthMonitor({ uiReadyTimeoutMs: 1000, onTimeout, onDecision })

    monitor.expect(target)
    monitor.expect(target)
    await vi.advanceTimersByTimeAsync(1000)
    expect(onTimeout).toHaveBeenCalledTimes(1)
  })

  it('dispose 清空所有计时', async () => {
    const onTimeout = vi.fn(async (): Promise<HealthDecision> => 'plugin-abnormal')
    const monitor = new HealthMonitor({ uiReadyTimeoutMs: 1000, onTimeout, onDecision: vi.fn() })

    monitor.expect(target)
    monitor.dispose()
    await vi.advanceTimersByTimeAsync(5000)
    expect(onTimeout).not.toHaveBeenCalled()
    expect(monitor.isWaiting(target.name)).toBe(false)
  })
})
