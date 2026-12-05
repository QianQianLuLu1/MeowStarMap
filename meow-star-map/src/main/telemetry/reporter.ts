import { randomUUID } from 'node:crypto'
import type { SettingsRepository } from '../database/repositories/settings-repository'
import type { FetchLike } from '../update/atomgit'
import { TELEMETRY_EVENT_DAU, type DauReport } from '../../shared/telemetry/events'
import { BoundedTaskQueue } from '../logging/queue'

const DEVICE_ID_KEY = 'telemetry.device_id'
const LAST_DAU_DAY_KEY = 'telemetry.last_dau_day'
const DEFAULT_TIMEOUT_MS = 5000
/** 上报队列上限：只保留最近几次待发任务，溢出直接丢弃（best-effort，不扩内存） */
const QUEUE_CAPACITY = 8

export type DauReportResult = 'sent' | 'skipped' | 'failed'

export interface TelemetryReporterOptions {
  endpoint: string
  appVersion: string
  platform: string
  settings: SettingsRepository
  fetchImpl?: FetchLike
  now?: () => Date
  log?: (message: string) => void
  timeoutMs?: number
}

/**
 * 客户端埋点上报：观察者命中事件后入有界队列串行发送；每个本地自然日一次，
 * 成功才记日期（失败下次启动重试），全程 best-effort，后端响应只看成败、不外抛。
 */
export class TelemetryReporter {
  private deviceIdCache: string | null = null
  /** 本进程内已排队的自然日，避免同一天重复入队 */
  private queuedDay: string | null = null
  private readonly queue: BoundedTaskQueue

  constructor(private readonly options: TelemetryReporterOptions) {
    this.queue = new BoundedTaskQueue({
      capacity: QUEUE_CAPACITY,
      onDrop: (task) => this.log(`[telemetry] 上报队列已满，丢弃任务: ${task.label}`),
      onError: (task, error) => this.log(`[telemetry] 上报任务异常: ${task.label}: ${String(error)}`)
    })
  }

  /**
   * 观察者入口：按本地自然日去重后入队，立即返回。
   * 队列满或当天已排过返回 false，调用方无需处理。
   */
  enqueueDailyActive(): boolean {
    const day = localDay(this.options.now?.() ?? new Date())
    if (this.queuedDay === day) return false
    if (this.options.settings.get<string>(LAST_DAU_DAY_KEY, '') === day) return false
    const accepted = this.queue.enqueue({
      label: 'client_dau',
      run: () => this.reportDailyActive()
    })
    if (accepted) this.queuedDay = day
    return accepted
  }

  /** 等待队列排空（测试与退出前使用） */
  async whenIdle(): Promise<void> {
    await this.queue.whenIdle()
  }

  /** 上报当日活跃；返回结果便于日志与测试断言 */
  async reportDailyActive(): Promise<DauReportResult> {
    const now = this.options.now?.() ?? new Date()
    const day = localDay(now)
    if (this.options.settings.get<string>(LAST_DAU_DAY_KEY, '') === day) {
      return 'skipped'
    }

    try {
      const payload: DauReport = {
        event: TELEMETRY_EVENT_DAU,
        source: 'client',
        deviceId: this.ensureDeviceId(),
        appVersion: this.options.appVersion,
        platform: this.options.platform,
        dedupeKey: '',
        occurredAt: now.toISOString()
      }
      const ok = await this.post(payload)
      if (!ok) return 'failed'
      // 只有真正落库成功才记日期：网络失败下次启动还能补报
      await this.options.settings.set(LAST_DAU_DAY_KEY, day)
      return 'sent'
    } catch (error) {
      this.log(`[telemetry] 日活上报失败（已忽略）: ${String(error)}`)
      return 'failed'
    }
  }

  /** 首次调用生成并落库，之后复用同一标识 */
  private ensureDeviceId(): string {
    if (this.deviceIdCache) return this.deviceIdCache
    const stored = this.options.settings.get<string>(DEVICE_ID_KEY, '')
    if (stored) {
      this.deviceIdCache = stored
      return stored
    }
    const generated = randomUUID()
    this.deviceIdCache = generated
    // 写入失败不影响本次上报：本次用内存值，下次启动会重新生成（可接受）
    void this.options.settings.set(DEVICE_ID_KEY, generated).catch((error: unknown) => {
      this.log(`[telemetry] 设备标识落库失败: ${String(error)}`)
    })
    return generated
  }

  private async post(payload: DauReport): Promise<boolean> {
    const fetchImpl = this.options.fetchImpl ?? fetch
    const headers: Record<string, string> = { 'content-type': 'application/json' }

    const response = await fetchImpl(this.options.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    })
    if (!response.ok) {
      this.log(`[telemetry] 日活上报被拒绝: HTTP ${response.status}`)
      return false
    }
    return true
  }

  private log(message: string): void {
    this.options.log?.(message)
  }
}

/** 本地自然日（用户所在时区的「今天」），用于去重判断 */
export function localDay(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}
