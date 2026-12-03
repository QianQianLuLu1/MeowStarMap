import { describe, expect, it } from 'vitest'
import { LoginRateLimiter } from './rate-limit.js'

describe('LoginRateLimiter', () => {
  it('未达上限不拦截', () => {
    const limiter = new LoginRateLimiter(3, 60_000, () => 1_000)
    limiter.recordFailure('k')
    limiter.recordFailure('k')
    expect(limiter.isLimited('k')).toBe(false)
  })

  it('达到上限后拦截', () => {
    const limiter = new LoginRateLimiter(2, 60_000, () => 1_000)
    limiter.recordFailure('k')
    limiter.recordFailure('k')
    expect(limiter.isLimited('k')).toBe(true)
  })

  it('窗口滑出后解除拦截', () => {
    let now = 1_000
    const limiter = new LoginRateLimiter(2, 60_000, () => now)
    limiter.recordFailure('k')
    limiter.recordFailure('k')
    expect(limiter.isLimited('k')).toBe(true)
    now = 62_000
    expect(limiter.isLimited('k')).toBe(false)
  })

  it('reset 清空该键记录', () => {
    const limiter = new LoginRateLimiter(1, 60_000, () => 1_000)
    limiter.recordFailure('k')
    expect(limiter.isLimited('k')).toBe(true)
    limiter.reset('k')
    expect(limiter.isLimited('k')).toBe(false)
  })

  it('键之间互不影响', () => {
    const limiter = new LoginRateLimiter(1, 60_000, () => 1_000)
    limiter.recordFailure('a')
    expect(limiter.isLimited('a')).toBe(true)
    expect(limiter.isLimited('b')).toBe(false)
  })
})
