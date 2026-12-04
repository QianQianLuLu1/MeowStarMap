/**
 * 客户端埋点口径（与后台 `server/src/contracts/telemetry.ts` 对齐）。
 *
 * 只做**日活**一种事件：安装/卸载/安装异常由安装器自己上报，客户端不重复上报。
 * 载荷只含匿名设备标识、版本、平台与时间，不含路径、账号、图库内容。
 */
export const TELEMETRY_EVENT_DAU = 'client_dau'

/**
 * 默认上报端点：本机后台（开发/自托管）。
 * 正式发布用 `MSM_TELEMETRY_URL` 覆盖；`MSM_TELEMETRY_DISABLED=1` 可整体关闭。
 */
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
