import { and, eq, gte, lte, sql } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { telemetryEvents } from '../db/schema.js'
import {
  compareVersion,
  dayBefore,
  ratio,
  type DateRange
} from './day.js'

/**
 * 看板聚合查询。全部按 `DateRange` 参数化，换维度只换区间，不改查询：
 * - 近七日 = { from: today-6, to: today }
 * - 今日   = { from: today, to: today }
 * - 未来 30 天 / 自定义区间同样只传区间。
 */

export interface EventCounts {
  /** 日活事件行数（同设备同日已去重） */
  dau: number
  installs: number
  uninstalls: number
  failures: number
}

const EMPTY_COUNTS: EventCounts = { dau: 0, installs: 0, uninstalls: 0, failures: 0 }

function inRange(range: DateRange) {
  return and(gte(telemetryEvents.day, range.from), lte(telemetryEvents.day, range.to))
}

/** 区间内四类事件的计数（一次查询取四个 SUM） */
export async function sumEventCounts(db: Db, range: DateRange): Promise<EventCounts> {
  const rows = await db
    .select({
      dau: sql<string>`SUM(CASE WHEN ${telemetryEvents.event} = 'client_dau' THEN 1 ELSE 0 END)`,
      installs: sql<string>`SUM(CASE WHEN ${telemetryEvents.event} = 'installer_install' THEN 1 ELSE 0 END)`,
      uninstalls: sql<string>`SUM(CASE WHEN ${telemetryEvents.event} = 'installer_uninstall' THEN 1 ELSE 0 END)`,
      failures: sql<string>`SUM(CASE WHEN ${telemetryEvents.event} = 'installer_install_failed' THEN 1 ELSE 0 END)`
    })
    .from(telemetryEvents)
    .where(inRange(range))
  const row = rows[0]
  if (!row) return { ...EMPTY_COUNTS }
  return {
    dau: Number(row.dau ?? 0),
    installs: Number(row.installs ?? 0),
    uninstalls: Number(row.uninstalls ?? 0),
    failures: Number(row.failures ?? 0)
  }
}

/** 区间内逐日 DAU 序列（补齐没有上报的空白天，按日期升序） */
export async function dauSeries(
  db: Db,
  range: DateRange
): Promise<Array<{ day: string; dau: number }>> {
  const rows = await db
    .select({ day: telemetryEvents.day, dau: sql<string>`COUNT(*)` })
    .from(telemetryEvents)
    .where(and(inRange(range), eq(telemetryEvents.event, 'client_dau')))
    .groupBy(telemetryEvents.day)
    .orderBy(telemetryEvents.day)

  const byDay = new Map(rows.map((row) => [row.day, Number(row.dau ?? 0)]))
  const series: Array<{ day: string; dau: number }> = []
  for (let offset = range.days - 1; offset >= 0; offset -= 1) {
    const day = dayBefore(range.to, offset)
    series.push({ day, dau: byDay.get(day) ?? 0 })
  }
  return series
}

export interface VersionMix {
  /** 区间内去重设备数 */
  uniqueDevices: number
  /** 区间内出现过的最高客户端版本；没有日活时为空串 */
  latestVersion: string
  /** 使用最新版本的去重设备数（同一设备跨版本只计一次，取它区间内的最高版本） */
  latestVersionDevices: number
  latestVersionRate: number
}

/** 设备 × 版本的分布；用于「最新版更新率」这类需要按设备去重的维度 */
export async function versionMix(db: Db, range: DateRange): Promise<VersionMix> {
  const rows = await db
    .select({ deviceId: telemetryEvents.deviceId, version: telemetryEvents.appVersion })
    .from(telemetryEvents)
    .where(and(inRange(range), eq(telemetryEvents.event, 'client_dau')))
    .groupBy(telemetryEvents.deviceId, telemetryEvents.appVersion)

  const versionOfDevice = new Map<string, string>()
  let latestVersion = ''
  for (const row of rows) {
    const version = row.version ?? ''
    const known = versionOfDevice.get(row.deviceId)
    if (known === undefined || compareVersion(version, known) > 0) {
      versionOfDevice.set(row.deviceId, version)
    }
    if (version && (latestVersion === '' || compareVersion(version, latestVersion) > 0)) {
      latestVersion = version
    }
  }

  let latestVersionDevices = 0
  for (const version of versionOfDevice.values()) {
    if (version === latestVersion) latestVersionDevices += 1
  }

  return {
    uniqueDevices: versionOfDevice.size,
    latestVersion,
    latestVersionDevices,
    latestVersionRate: ratio(latestVersionDevices, versionOfDevice.size)
  }
}
