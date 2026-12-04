/** 统计维度的公共工具：切日、区间解析、版本比较、比率。改动会同时影响上报与看板。 */

import { METRICS_DEFAULT_DAYS, METRICS_MAX_DAYS } from '../contracts/telemetry.js'

const DAY_MS = 86_400_000
/** 日维度固定按 UTC+8 切日：面向国内运营口径，不受服务器时区影响 */
const CST_OFFSET_MS = 8 * 3_600_000

export interface DateRange {
  /** 起始业务日（含） */
  from: string
  /** 结束业务日（含） */
  to: string
  days: number
}

/**
 * 业务日（UTC+8）：`occurredAt` 可解析时按上报时刻切日，否则用服务器当前时间。
 * 客户端与安装器各自跑在不同时区，日归属以服务端口径为准，避免跨时区统计割裂。
 */
export function telemetryDay(occurredAt: string | undefined, nowMs: number): string {
  const parsed = occurredAt ? Date.parse(occurredAt) : Number.NaN
  const ms = Number.isFinite(parsed) ? parsed : nowMs
  return new Date(ms + CST_OFFSET_MS).toISOString().slice(0, 10)
}

export function dayBefore(day: string, offsetDays: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  const ms = Date.UTC(year, month - 1, date) - offsetDays * DAY_MS
  return new Date(ms).toISOString().slice(0, 10)
}

function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  if (Number.isNaN(start) || Number.isNaN(end)) return 0
  return Math.round((end - start) / DAY_MS) + 1
}

/** 语义化版本比较（仅用于挑「最新版本」，容错非纯数字版段） */
export function compareVersion(a: string, b: string): number {
  const left = a.split(/[.+-]/)
  const right = b.split(/[.+-]/)
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    const l = left[index] ?? '0'
    const r = right[index] ?? '0'
    const ln = Number(l)
    const rn = Number(r)
    if (Number.isFinite(ln) && Number.isFinite(rn)) {
      if (ln !== rn) return ln - rn
    } else if (l !== r) {
      return l < r ? -1 : 1
    }
  }
  return 0
}

/** 比率：分母 <= 0 时返回 0，保留 4 位小数（前端统一乘 100 显示百分比） */
export function ratio(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0
  return Math.round((numerator / denominator) * 10_000) / 10_000
}

/** 区间参数的解耦形态（与 zod 契约解耦，方便复用） */
interface RangeInput {
  days?: number
  from?: string
  to?: string
}

/**
 * 把「天数」或「自定义起止日」解析成统一的 DateRange：
 * - 只给 `days`：以今天为终点往前推（默认七天，上限 180）
 * - 给 `from` / `to`：按给定日切（缺省端按默认天数补齐），用于以后的新维度
 * 非法区间抛 RangeError，由路由转成 400。
 */
export function resolveRange(input: RangeInput, nowMs: number): DateRange {
  const today = telemetryDay(undefined, nowMs)
  if (input.from || input.to) {
    const to = input.to ?? today
    const from = input.from ?? dayBefore(to, METRICS_DEFAULT_DAYS - 1)
    if (from > to) throw new RangeError('起始日期不能晚于结束日期')
    const days = daysBetween(from, to)
    if (days < 1) throw new RangeError('区间不合法')
    if (days > METRICS_MAX_DAYS) throw new RangeError(`区间不能超过 ${METRICS_MAX_DAYS} 天`)
    return { from, to, days }
  }
  const days = Math.min(Math.max(1, input.days ?? METRICS_DEFAULT_DAYS), METRICS_MAX_DAYS)
  return { from: dayBefore(today, days - 1), to: today, days }
}
