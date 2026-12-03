import type { FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import type { AppDeps } from '../app.js'
import { abilityToRules, buildAbility } from '../auth/ability.js'
import { verifyPassword } from '../auth/password.js'
import { LoginRateLimiter } from '../auth/rate-limit.js'
import {
  createSession,
  destroySession,
  lookupSessionUser,
  purgeExpiredSessions,
  SESSION_COOKIE
} from '../auth/session.js'
import { users } from '../db/schema.js'
import { publicUser, sendError, zodDetails } from './guard.js'

const loginSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(256)
})

export function registerAuthRoutes(app: FastifyInstance, deps: AppDeps): void {
  const limiter =
    deps.loginLimiter ??
    new LoginRateLimiter(deps.config.loginRateMaxFailures, deps.config.loginRateWindowMs)

  app.post('/api/login', async (req, reply) => {
    const parsed = loginSchema.safeParse(req.body)
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION', '请求体不合法', zodDetails(parsed.error.issues))
    }
    const { username, password } = parsed.data
    const key = `${req.ip}:${username}`

    if (limiter.isLimited(key)) {
      return sendError(reply, 429, 'RATE_LIMITED', '登录失败次数过多，请稍后再试')
    }

    const row = deps.db.select().from(users).where(eq(users.username, username)).get()
    if (!row || !(await verifyPassword(password, row.passwordHash))) {
      limiter.recordFailure(key)
      return sendError(reply, 401, 'INVALID_CREDENTIALS', '用户名或密码错误')
    }

    limiter.reset(key)
    const { token, expiresAt } = createSession(deps.db, row.id, deps.config.sessionTtlMs)
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: deps.config.isProduction,
      path: '/',
      expires: new Date(expiresAt)
    })
    return reply.send({ user: publicUser({ id: row.id, username: row.username, role: row.role }) })
  })

  app.post('/api/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE]
    if (token) destroySession(deps.db, token)
    reply.clearCookie(SESSION_COOKIE, { path: '/' })
    return reply.send({ ok: true })
  })

  app.get('/api/me', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE]
    const user = token ? lookupSessionUser(deps.db, token) : null
    if (!user) {
      return sendError(reply, 401, 'UNAUTHENTICATED', '未登录或会话已过期')
    }
    const ability = buildAbility(user.role)
    return reply.send({ user: publicUser(user), rules: abilityToRules(ability) })
  })

  // 挂一个极小维护动作：清过期会话（单实例下按请求顺带触发，避免额外定时器）
  app.addHook('preHandler', async () => {
    purgeExpiredSessions(deps.db)
  })
}
