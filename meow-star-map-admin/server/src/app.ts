import Fastify, { type FastifyInstance } from 'fastify'
import cookie from '@fastify/cookie'
import type { AppConfig } from './config.js'
import type { Db } from './db/index.js'
import type { LoginRateLimiter } from './auth/rate-limit.js'
import { registerAuthRoutes } from './routes/auth.js'
import { registerReportsRoutes } from './routes/reports.js'
import { registerTelemetryRoutes } from './routes/telemetry.js'
import { registerRolesRoutes } from './routes/roles.js'
import { registerUsersRoutes } from './routes/users.js'
import { sendError } from './routes/guard.js'
import {
  createTelemetrySink,
  TelemetryIngestQueue
} from './telemetry/ingest-queue.js'

declare module 'fastify' {
  interface FastifyInstance {
    telemetryQueue: TelemetryIngestQueue
  }
}

export interface AppDeps {
  config: AppConfig
  db: Db
  /** 时钟注入（测试用） */
  now?: () => number
  /** 登录限速器注入（测试用） */
  loginLimiter?: LoginRateLimiter
  /** 埋点队列注入（测试用）；缺省按默认容量自建 */
  telemetryQueue?: TelemetryIngestQueue
}

export interface BuildAppOptions extends AppDeps {
  logger?: boolean
}

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const { logger = false, ...deps } = options
  const app = Fastify({ logger, bodyLimit: 256 * 1024 })

  await app.register(cookie)

  // 空 JSON 体按「无请求体」处理（logout 等无载荷 POST 即使误带 content-type 也不报错）
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const text = (body as string).trim()
    if (text === '') {
      done(null, undefined)
      return
    }
    try {
      done(null, JSON.parse(text))
    } catch (err) {
      // 与 Fastify 默认 JSON 解析器对齐：语法错误按 400 处理
      const parseError = err as Error & { statusCode?: number }
      parseError.statusCode = 400
      done(parseError, undefined)
    }
  })

  app.setErrorHandler((err: Error, req, reply) => {
    const statusCode = (err as { statusCode?: number }).statusCode
    if (statusCode === 413) {
      return sendError(reply, 413, 'PAYLOAD_TOO_LARGE', '请求体过大')
    }
    // 框架层 4xx（如 JSON 语法错误）透传状态码，不误报为 500
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      return sendError(reply, statusCode, 'BAD_REQUEST', err.message)
    }
    req.log.error({ err }, 'unhandled error')
    return sendError(reply, 500, 'INTERNAL', '服务器内部错误')
  })

  app.setNotFoundHandler((_req, reply) => {
    return sendError(reply, 404, 'NOT_FOUND', '接口不存在')
  })

  const telemetryQueue =
    deps.telemetryQueue ??
    new TelemetryIngestQueue(createTelemetrySink(deps.db), {
      log: {
        warn: (message, data) => app.log.warn(data ?? {}, message),
        error: (message, data) => app.log.error(data ?? {}, message)
      }
    })
  app.decorate('telemetryQueue', telemetryQueue)
  // 关停时先排空队列，避免已接收的上报被直接丢掉
  app.addHook('onClose', async () => {
    await telemetryQueue.close()
  })

  registerAuthRoutes(app, deps)
  registerReportsRoutes(app, deps)
  registerTelemetryRoutes(app, { ...deps, telemetryQueue })
  registerUsersRoutes(app, deps)
  registerRolesRoutes(app, deps)

  app.get('/api/health', async () => ({ ok: true }))

  return app
}
