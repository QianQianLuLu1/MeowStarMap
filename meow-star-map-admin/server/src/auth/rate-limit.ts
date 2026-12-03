/**
 * 登录失败限速（滑动窗口，进程内存储）。
 * 键通常为 `${ip}:${username}`；窗口内失败次数达到上限后拒绝登录，
 * 直到最早的失败滑出窗口。单实例部署够用；多实例时换共享存储。
 */
export class LoginRateLimiter {
  private failures = new Map<string, number[]>()

  constructor(
    private readonly maxFailures: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now
  ) {}

  isLimited(key: string): boolean {
    const timestamps = this.failures.get(key)
    if (!timestamps) return false
    const cutoff = this.now() - this.windowMs
    const recent = timestamps.filter((t) => t > cutoff)
    if (recent.length === 0) {
      this.failures.delete(key)
      return false
    }
    this.failures.set(key, recent)
    return recent.length >= this.maxFailures
  }

  recordFailure(key: string): void {
    const timestamps = this.failures.get(key) ?? []
    timestamps.push(this.now())
    this.failures.set(key, timestamps)
  }

  reset(key: string): void {
    this.failures.delete(key)
  }
}
