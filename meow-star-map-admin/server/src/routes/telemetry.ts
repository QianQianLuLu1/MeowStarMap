import type { FastifyInstance } from 'fastify'
import type { AppDeps } from '../app.js'
import {
  metricsRangeQuerySchema,
  telemetryEventSchema,
  type MetricsOverviewResponse
} from '../contracts/telemetry.js'
import { sumEventCounts, dauSeries, versionMix } from '../metrics/aggregate.js'
import { ratio, resolveRange, telemetryDay } from '../metrics/day.js'
import type { TelemetryIngestQueue } from '../telemetry/ingest-queue.js'
import { requireAbility, sendError, zodDetails } from './guard.js'

export interface TelemetryRouteDeps extends AppDeps {
  telemetryQueue: TelemetryIngestQueue
}

export function registerTelemetryRoutes(app: FastifyInstance, deps: TelemetryRouteDeps): void {
  // 上报入口不鉴权：只做契约校验后入队，客户端对任何响应都静默（不弹给用户）。
  // 单条上报很小，单独收紧 bodyLimit，避免队列内存被大包撑爆。
  app.post('/api/v1/telemetry/events', { bodyLimit: 8 * 1024 }, async (req, reply) => {
    const parsed = telemetryEventSchema.safeParse(req.body)
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION', '埋点上报体不合法', zodDetails(parsed.error.issues))
    }
    const input = parsed.data
    const now = deps.now?.() ?? Date.now()
    const accepted = deps.telemetryQueue.enqueue({
      ...input,
      day: telemetryDay(input.occurredAt, now),
      receivedAt: now
    })
    if (!accepted) {
      // 队列满：直接拒绝，客户端不重试也不提示
      return reply.code(429).header('retry-after', '1').send({ accepted: false })
    }
    // 202：已入队，落库异步完成；本地重放由唯一键去重
    return reply.code(202).send({ accepted: true })
  })

  /** 大屏数据（Metrics:read）：区间可参数化；三个比率在服务端算，换维度口径不变。 */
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
