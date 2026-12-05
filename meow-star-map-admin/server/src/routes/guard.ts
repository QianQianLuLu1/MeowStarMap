import type { FastifyReply, FastifyRequest } from 'fastify'
import type { ZodIssue } from 'zod'
import type { Db } from '../db/index.js'
import { lookupSessionUser, SESSION_COOKIE, type SessionUser } from '../auth/session.js'
import { buildAbility, type Action, type AppAbility, type Subject } from '../auth/ability.js'
import { loadUserRules } from '../auth/rbac.js'

export function zodDetails(issues: ZodIssue[]): Array<{ path: string; message: string }> {
  return issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
}

export function sendError(
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
  details?: Array<{ path: string; message: string }>
): FastifyReply {
  return reply.code(status).send({ error: { code, message, ...(details ? { details } : {}) } })
}

/** 解析会话；未认证时直接回 401 并返回 null */
export async function requireUser(
  req: FastifyRequest,
  reply: FastifyReply,
  db: Db
): Promise<SessionUser | null> {
  const token = req.cookies[SESSION_COOKIE]
  const user = token ? await lookupSessionUser(db, token) : null
  if (!user) {
    sendError(reply, 401, 'UNAUTHENTICATED', '未登录或会话已过期')
    return null
  }
  return user
}

/** 解析会话并按数据库角色权限鉴权；无权限时回 403 并返回 null */
export async function requireAbility(
  req: FastifyRequest,
  reply: FastifyReply,
  db: Db,
  action: Action,
  subject: Subject,
  message = '没有访问权限'
): Promise<{ user: SessionUser; ability: AppAbility } | null> {
  const user = await requireUser(req, reply, db)
  if (!user) return null
  const ability = buildAbility(await loadUserRules(db, user.id))
  if (!ability.can(action, subject)) {
    sendError(reply, 403, 'FORBIDDEN', message)
    return null
  }
  return { user, ability }
}

export function publicUser(user: SessionUser, roleNames: string[]) {
  return { id: user.id, username: user.username, roles: roleNames }
}
