import { describe, expect, it } from 'vitest'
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
})
