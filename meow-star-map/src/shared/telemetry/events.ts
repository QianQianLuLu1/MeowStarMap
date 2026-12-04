// 客户端埋点口径（与后台 contracts/telemetry.ts 对齐）：只上报日活，安装类事件由安装器负责。
export const TELEMETRY_EVENT_DAU = 'client_dau'

/** 默认端点指向本机后台；发布端点由构建期 `MSM_TELEMETRY_URL` 注入，`MSM_TELEMETRY_DISABLED=1` 关闭。 */
export const TELEMETRY_ENDPOINT_DEFAULT = 'http://127.0.0.1:8787/api/v1/telemetry/events'

export interface DauReport {
  event: typeof TELEMETRY_EVENT_DAU
  source: 'client'
  deviceId: string
  appVersion: string
  platform: string
  /** 日活留空：后台按「同设备同日」只计一次 */
  dedupeKey: ''
  occurredAt: string
}
