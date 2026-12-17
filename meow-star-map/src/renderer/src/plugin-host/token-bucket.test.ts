import { describe, expect, it, vi } from 'vitest'
import { TokenBucket } from './token-bucket'

describe('TokenBucket', () => {
  it('按速率补充令牌并允许突发容量', async () => {
    const bucket = new TokenBucket({ rateBytesPerSecond: 10_000, capacityBytes: 100 })
    const started = Date.now()
    await bucket.take(100)
    await bucket.take(100)
    expect(Date.now() - started).toBeGreaterThanOrEqual(5)
  })

  it('超大块会扩容容量，避免永久等待', async () => {
    const bucket = new TokenBucket({ rateBytesPerSecond: 10_000, capacityBytes: 100 })
    await bucket.take(200)
  })

  it('取消后拒绝等待中的取令牌并停止后续计时器', async () => {
    vi.useFakeTimers()
    try {
      const bucket = new TokenBucket({ rateBytesPerSecond: 1000, capacityBytes: 100 })
      await bucket.take(100)
      const pending = bucket.take(100)
      bucket.cancel(new Error('closed'))
      await expect(pending).rejects.toThrow('closed')
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
