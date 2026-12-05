import type { PluginKind } from '../../shared/plugin-kernel/manifest'

export interface HealthTarget {
  name: string
  kind: PluginKind
}

export type HealthDecision = 'plugin-abnormal' | 'plugin-healthy'

export interface HealthMonitorOptions {
  /** 插件激活后等待 ui-ready 心跳的时限（默认 20s） */
  uiReadyTimeoutMs: number
  /** 超时后询问用户（或等价流程）；返回最终判定 */
  onTimeout: (target: HealthTarget) => Promise<HealthDecision>
  /** 判定落地（abnormal → 宿主禁用/回滚） */
  onDecision: (target: HealthTarget, decision: HealthDecision) => void | Promise<void>
}

/**
 * 插件健康 watchdog：
 * - expect() 开始计时；markReady() 取消（收到 ui-ready 心跳）
 * - 超时 → onTimeout（主进程弹窗，30s 未确认默认异常）
 * - 判定结果交 onDecision 处置
 *
 * 显式时钟（setTimeout）便于 fake timers 单测；dispose 清空所有计时。
 */
export class HealthMonitor {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** 已上报就绪的插件；晚于心跳的 expect 不得再开始计时（did-finish-load 与激活完成的竞态） */
  private readonly ready = new Set<string>()

  constructor(private readonly options: HealthMonitorOptions) {}

  expect(target: HealthTarget): void {
    if (this.ready.has(target.name) || this.timers.has(target.name)) return
    const timer = setTimeout(() => {
      this.timers.delete(target.name)
      void this.handleTimeout(target)
    }, this.options.uiReadyTimeoutMs)
    this.timers.set(target.name, timer)
  }

  markReady(name: string): void {
    this.ready.add(name)
    const timer = this.timers.get(name)
    if (timer) clearTimeout(timer)
    this.timers.delete(name)
  }

  isWaiting(name: string): boolean {
    return this.timers.has(name)
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    this.ready.clear()
  }

  private async handleTimeout(target: HealthTarget): Promise<void> {
    const decision = await this.options.onTimeout(target)
    await this.options.onDecision(target, decision)
  }
}
