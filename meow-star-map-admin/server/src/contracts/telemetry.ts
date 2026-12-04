import { z } from 'zod'

/**
 * 埋点事件契约（客户端 + 安装器共用口径）。
 *
 * 与 `report` 的区别：report 是逐条明细（崩溃/错误等原文），
 * telemetry 是**日维度计数**事件，看板只按 day 聚合，不做明细展示。
 */
export const TELEMETRY_EVENTS = [
  /** 客户端日活：同设备同一天只计一次 */
  'client_dau',
  /** 安装成功：每次安装各计一次（覆盖升级同样计一次） */
  'installer_install',
  /** 卸载成功：每次卸载各计一次 */
  'installer_uninstall',
  /** 安装异常：安装流程失败，携带失败阶段与原始错误 */
  'installer_install_failed'
] as const

export type TelemetryEventName = (typeof TELEMETRY_EVENTS)[number]

export const TELEMETRY_SOURCES = ['client', 'installer'] as const
export type TelemetrySource = (typeof TELEMETRY_SOURCES)[number]

/** 事件与上报方的绑定关系：安装器事件不接受客户端伪造，反之亦然 */
const EVENT_SOURCE: Record<TelemetryEventName, TelemetrySource> = {
  client_dau: 'client',
  installer_install: 'installer',
  installer_uninstall: 'installer',
  installer_install_failed: 'installer'
}

const DEVICE_ID = /^[A-Za-z0-9_.:-]+$/
const DEDUPE_KEY = /^[A-Za-z0-9_-]*$/

export const telemetryEventSchema = z
  .object({
    event: z.enum(TELEMETRY_EVENTS),
    source: z.enum(TELEMETRY_SOURCES),
    /** 客户端：本地生成的 UUID；安装器：机器标识哈希。均为匿名标识，不含账号/路径 */
    deviceId: z.string().min(8).max(64).regex(DEVICE_ID, '设备标识只允许字母/数字/._:-'),
    appVersion: z.string().max(32).default(''),
    platform: z.string().max(16).default(''),
    /**
     * 幂等键：日活留空（同设备同日只计一次）；
     * 安装/卸载/安装异常必须带唯一值（每次动作独立计数，同日多次也不合并）
     */
    dedupeKey: z.string().max(64).regex(DEDUPE_KEY, '幂等键只允许字母/数字/_/-').default(''),
    occurredAt: z.iso.datetime({ offset: true }).optional(),
    payload: z.record(z.string(), z.unknown()).default({})
  })
  .strict()
  .superRefine((value, ctx) => {
    const expected = EVENT_SOURCE[value.event]
    if (value.source !== expected) {
      ctx.addIssue({
        code: 'custom',
        path: ['source'],
        message: `事件 ${value.event} 只能由 ${expected} 上报`
      })
    }
    if (value.event === 'client_dau' && value.dedupeKey !== '') {
      ctx.addIssue({ code: 'custom', path: ['dedupeKey'], message: '日活事件的 dedupeKey 必须留空' })
    }
    if (value.event !== 'client_dau' && value.dedupeKey.length < 8) {
      ctx.addIssue({
        code: 'custom',
        path: ['dedupeKey'],
        message: '安装/卸载/异常事件必须携带长度 ≥ 8 的唯一 dedupeKey'
      })
    }
  })

export type TelemetryEventInput = z.infer<typeof telemetryEventSchema>

/** 看板默认窗口：近七日（含今日）；其它维度用同一个接口传参数即可 */
export const METRICS_DEFAULT_DAYS = 7
export const METRICS_MAX_DAYS = 180

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/**
 * 区间参数：优先用 `from` + `to`（自定义维度），否则用 `days`（默认 7）。
 * 参数化是为了以后加 30 天、季度、任意区间时不用新增接口。
 */
export const metricsRangeQuerySchema = z.object({
  days: z.coerce.number().int().catch(METRICS_DEFAULT_DAYS).default(METRICS_DEFAULT_DAYS),
  from: z.string().regex(DAY_PATTERN, 'from 须为 YYYY-MM-DD').optional(),
  to: z.string().regex(DAY_PATTERN, 'to 须为 YYYY-MM-DD').optional()
})

export type MetricsRangeQuery = z.infer<typeof metricsRangeQuerySchema>

/** 近七日 DAU 趋势点 */
export interface MetricsDayPoint {
  day: string
  dau: number
}

/** 今日实时数字（大屏轮询这个接口，取当天现算值） */
export interface MetricsToday {
  day: string
  dau: number
  installs: number
  uninstalls: number
  failures: number
  netInstalls: number
}

/** 近七日汇总 + 三个比率 */
export interface MetricsWindow {
  installs: number
  uninstalls: number
  failures: number
  netInstalls: number
  /** 近七日去重设备数（「去重 DAU」） */
  uniqueDevices: number
  /** 近七日出现过的最高客户端版本；无日活数据时为空串 */
  latestVersion: string
  /** 使用最新版本的去重设备数 */
  latestVersionDevices: number
  /** 最新版更新率 = 使用最新版本的去重设备 / 去重设备 */
  latestVersionRate: number
  /** 卸载率 = 卸载数 / 安装数 */
  uninstallRate: number
  /** 安装失败率 = 安装异常数 / (安装数 + 安装异常数) */
  installFailureRate: number
}

export interface MetricsOverviewResponse {
  range: { from: string; to: string; days: number }
  /** 近七日 DAU 趋势（已补齐空白天，按日期升序） */
  series: MetricsDayPoint[]
  today: MetricsToday
  window: MetricsWindow
  /** 服务端计算时刻（ISO-Z），前端据此显示「x 秒前更新」 */
  asOf: string
}
