import { randomUUID } from 'node:crypto'
import type { SettingsRepository } from '../database/repositories/settings-repository'
import type { FetchLike } from '../update/atomgit'
import { TELEMETRY_EVENT_DAU, type DauReport } from '../../shared/telemetry/events'

const DEVICE_ID_KEY = 'telemetry.device_id'
const LAST_DAU_DAY_KEY = 'telemetry.last_dau_day'
const DEFAULT_TIMEOUT_MS = 5000

export type DauReportResult = 'sent' | 'skipped' | 'failed'

export interface TelemetryReporterOptions {
  endpoint: string
  appVersion: string
  platform: string
  settings: SettingsRepository
  /** 可选共享令牌（后台配置 TELEMETRY_INGEST_TOKEN 时必填） */
  token?: string
  fetchImpl?: FetchLike
  now?: () => Date
  log?: (message: string) => void
  timeoutMs?: number
}

/**
 * 客户端日活上报。
 *
 * - 每个**本地自然日**最多上报一次：成功后把日期写进 `app_settings`，重启也不重发；
 *   失败不写标记，下次启动还会重试（后台按 (day,event,deviceId) 幂等，重试不会重复计数）。
 * - 设备标识是首次生成后落库的随机 UUID，匿名、可随数据库迁移带走，不含任何硬件指纹。
 * - 全流程 best-effort：任何异常只记日志，绝不影响启动。
 */
export class TelemetryReporter {
  private deviceIdCache: string | null = null

  constructor(private readonly options: TelemetryReporterOptions) {}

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
    if (this.options.token) headers['x-ingest-token'] = this.options.token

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
