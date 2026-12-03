import type { FastifyReply, FastifyRequest } from 'fastify'
import type { ZodIssue } from 'zod'
import type { Db } from '../db/index.js'
import { lookupSessionUser, SESSION_COOKIE, type SessionUser } from '../auth/session.js'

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
export function requireUser(
  req: FastifyRequest,
  reply: FastifyReply,
  db: Db
): SessionUser | null {
  const token = req.cookies[SESSION_COOKIE]
  const user = token ? lookupSessionUser(db, token) : null
  if (!user) {
    sendError(reply, 401, 'UNAUTHENTICATED', '未登录或会话已过期')
    return null
  }
  return user
}

export function publicUser(user: SessionUser) {
  return { id: user.id, username: user.username, role: user.role }
}
