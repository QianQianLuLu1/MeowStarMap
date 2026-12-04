import { timingSafeEqual } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { AppDeps } from '../app.js'
import {
  metricsRangeQuerySchema,
  telemetryEventSchema,
  type MetricsOverviewResponse
} from '../contracts/telemetry.js'
import { sumEventCounts, dauSeries, versionMix } from '../metrics/aggregate.js'
import { ratio, resolveRange, telemetryDay } from '../metrics/day.js'
import { telemetryEvents } from '../db/schema.js'
import { requireAbility, sendError, zodDetails } from './guard.js'

const INGEST_HEADER = 'x-ingest-token'

function isDuplicateKeyError(err: unknown): boolean {
  const direct = (err as { code?: string } | undefined)?.code
  const cause = (err as { cause?: { code?: string } } | undefined)?.cause?.code
  return direct === 'ER_DUP_ENTRY' || cause === 'ER_DUP_ENTRY'
}

function tokenMatches(expected: string, provided: string | undefined): boolean {
  if (!provided) return false
  const a = Buffer.from(expected)
  const b = Buffer.from(provided)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function registerTelemetryRoutes(app: FastifyInstance, deps: AppDeps): void {
  // 客户端 / 安装器上报入口：可选共享令牌（TELEMETRY_INGEST_TOKEN），未配置时不鉴权
  app.post('/api/v1/telemetry/events', async (req, reply) => {
    const expectedToken = deps.config.telemetryIngestToken
    if (expectedToken) {
      const provided = req.headers[INGEST_HEADER]
      const token = Array.isArray(provided) ? provided[0] : provided
      if (!tokenMatches(expectedToken, token)) {
        return sendError(reply, 401, 'INVALID_TOKEN', '上报凭据无效')
      }
    }

    const parsed = telemetryEventSchema.safeParse(req.body)
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION', '埋点上报体不合法', zodDetails(parsed.error.issues))
    }
    const input = parsed.data
    const now = deps.now?.() ?? Date.now()
    const day = telemetryDay(input.occurredAt, now)

    try {
      const [result] = await deps.db.insert(telemetryEvents).values({
        day,
        event: input.event,
        source: input.source,
        deviceId: input.deviceId,
        appVersion: input.appVersion,
        platform: input.platform,
        dedupeKey: input.dedupeKey,
        payload: input.payload,
        receivedAt: now
      })
      return reply.code(201).send({ id: Number(result.insertId), day, deduped: false })
    } catch (err) {
      // 幂等：同一天同设备同事件同幂等键重复上报（重试/重放）只算一次
      if (isDuplicateKeyError(err)) {
        return reply.code(200).send({ deduped: true, day })
      }
      throw err
    }
  })

  /**
   * 大屏数据（RBAC：Metrics:read）：
   * - 区间可参数化（`?days=` 或 `?from=&to=`），默认近七日；今日块固定为「今天」这一天的区间
   * - 三个比率在服务端算好，换维度时口径不变
   *
   * 复用点：`sumEventCounts` / `dauSeries` / `versionMix` 都只接收 DateRange，
   * 加新的时间维度不需要新接口，只需要传新的区间。
   */
  app.get('/api/admin/metrics/overview', async (req, reply) => {
    const access = await requireAbility(
      req,
      reply,
      deps.db,
      'read',
      'Metrics',
      '没有查看数据看板的权限'
    )
    if (!access) return

    const parsedQuery = metricsRangeQuerySchema.safeParse(req.query)
    if (!parsedQuery.success) {
      return sendError(reply, 400, 'VALIDATION', '统计区间不合法', zodDetails(parsedQuery.error.issues))
    }
    const now = deps.now?.() ?? Date.now()
    let range
    try {
      range = resolveRange(parsedQuery.data, now)
    } catch (err) {
      return sendError(reply, 400, 'VALIDATION', (err as Error).message)
    }
    const today = telemetryDay(undefined, now)
    const todayRange = { from: today, to: today, days: 1 }

    const [series, windowCounts, todayCounts, mix] = await Promise.all([
      dauSeries(deps.db, range),
      sumEventCounts(deps.db, range),
      sumEventCounts(deps.db, todayRange),
      versionMix(deps.db, range)
    ])

    const response: MetricsOverviewResponse = {
      range,
      series,
      today: {
        day: today,
        dau: todayCounts.dau,
        installs: todayCounts.installs,
        uninstalls: todayCounts.uninstalls,
        failures: todayCounts.failures,
        netInstalls: todayCounts.installs - todayCounts.uninstalls
      },
      window: {
        installs: windowCounts.installs,
        uninstalls: windowCounts.uninstalls,
        failures: windowCounts.failures,
        netInstalls: windowCounts.installs - windowCounts.uninstalls,
        uniqueDevices: mix.uniqueDevices,
        latestVersion: mix.latestVersion,
        latestVersionDevices: mix.latestVersionDevices,
        latestVersionRate: mix.latestVersionRate,
        uninstallRate: ratio(windowCounts.uninstalls, windowCounts.installs),
        installFailureRate: ratio(windowCounts.failures, windowCounts.installs + windowCounts.failures)
      },
      asOf: new Date(now).toISOString()
    }
    return reply.send(response)
  })
}
