/** 宿主注入渲染层的 P2P 封装：令牌桶限速 + 宿主预算记账，插件拿不到未限速通道。 */

export interface TokenBucketOptions {
  rateBytesPerSecond: number
  capacityBytes?: number
  now?: () => number
}

export class TokenBucket {
  private tokens: number
  private last: number
  private readonly rate: number
  private capacity: number
  private readonly now: () => number
  private readonly waiters = new Map<
    number,
    { timer: ReturnType<typeof setTimeout> | null; reject: (error: Error) => void }
  >()
  private nextId = 0

  constructor(options: TokenBucketOptions) {
    this.rate = Math.max(1, options.rateBytesPerSecond)
    this.capacity = Math.max(1, options.capacityBytes ?? Math.min(512 * 1024, this.rate))
    this.tokens = this.capacity
    this.now = options.now ?? (() => Date.now())
    this.last = this.now()
  }

  /** 取到足够令牌才返回；调用方串行 await 即可形成背压 */
  take(bytes: number): Promise<void> {
    if (bytes <= 0) return Promise.resolve()
    if (bytes > this.capacity) this.capacity = bytes
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const waiter = { timer: null as ReturnType<typeof setTimeout> | null, reject }
      this.waiters.set(id, waiter)
      const attempt = (): void => {
        if (!this.waiters.has(id)) return
        const current = this.now()
        const elapsed = Math.max(0, current - this.last)
        this.last = current
        this.tokens = Math.min(this.capacity, this.tokens + (elapsed / 1000) * this.rate)
        if (this.tokens >= bytes) {
          this.tokens -= bytes
          this.waiters.delete(id)
          resolve()
          return
        }
        const missing = bytes - this.tokens
        waiter.timer = setTimeout(attempt, Math.max(5, Math.ceil((missing / this.rate) * 1000)))
      }
      attempt()
    })
  }

  /** 关闭或销毁连接时拒绝所有等待者并清掉计时器，避免悬挂 Promise 保活。 */
  cancel(reason = new Error('令牌桶已关闭')): void {
    for (const [id, waiter] of this.waiters) {
      if (waiter.timer) clearTimeout(waiter.timer)
      this.waiters.delete(id)
      waiter.reject(reason)
    }
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
