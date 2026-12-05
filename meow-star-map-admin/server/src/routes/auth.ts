import type { FastifyInstance } from 'fastify'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import type { AppDeps } from '../app.js'
import { abilityToRules, buildAbility } from '../auth/ability.js'
import { verifyPassword } from '../auth/password.js'
import { LoginRateLimiter } from '../auth/rate-limit.js'
import { loadUserRoleNames, loadUserRules } from '../auth/rbac.js'
import {
  createSession,
  destroySession,
  purgeExpiredSessions,
  SESSION_COOKIE
} from '../auth/session.js'
import { users } from '../db/schema.js'
import { publicUser, requireUser, sendError, zodDetails } from './guard.js'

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

    const rows = await deps.db
      .select()
      .from(users)
      .where(eq(users.username, username))
      .limit(1)
    const row = rows[0]
    if (!row || !(await verifyPassword(password, row.passwordHash))) {
      limiter.recordFailure(key)
      return sendError(reply, 401, 'INVALID_CREDENTIALS', '用户名或密码错误')
    }

    limiter.reset(key)
    const { token, expiresAt } = await createSession(deps.db, row.id, deps.config.sessionTtlMs)
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: deps.config.isProduction,
      path: '/',
      expires: new Date(expiresAt)
    })
    const roleNames = await loadUserRoleNames(deps.db, row.id)
    return reply.send({ user: publicUser({ id: row.id, username: row.username }, roleNames) })
  })

  app.post('/api/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE]
    if (token) await destroySession(deps.db, token)
    reply.clearCookie(SESSION_COOKIE, { path: '/' })
    return reply.send({ ok: true })
  })

  app.get('/api/me', async (req, reply) => {
    const user = await requireUser(req, reply, deps.db)
    if (!user) return
    const [roleNames, rules] = await Promise.all([
      loadUserRoleNames(deps.db, user.id),
      loadUserRules(deps.db, user.id)
    ])
    return reply.send({
      user: publicUser(user, roleNames),
      rules: abilityToRules(buildAbility(rules))
    })
  })

  // 挂一个极小维护动作：清过期会话（单实例下按请求顺带触发，避免额外定时器）
  app.addHook('preHandler', async () => {
    await purgeExpiredSessions(deps.db)
  })
}
