import type { FastifyInstance } from 'fastify'
import type { AppDeps } from '../app.js'
import { buildAbility } from '../auth/ability.js'
import { users } from '../db/schema.js'
import { requireUser, sendError } from './guard.js'

export function registerUsersRoutes(app: FastifyInstance, deps: AppDeps): void {
  // 管理端用户列表（RBAC：User:read ⇒ 当前仅 admin 的 manage all 满足）
  app.get('/api/admin/users', async (req, reply) => {
    const user = requireUser(req, reply, deps.db)
    if (!user) return

    const ability = buildAbility(user.role)
    if (!ability.can('read', 'User')) {
      return sendError(reply, 403, 'FORBIDDEN', '没有查看用户的权限')
    }

    const items = deps.db
      .select({
        id: users.id,
        username: users.username,
        role: users.role,
        createdAt: users.createdAt
      })
      .from(users)
      .all()

    return reply.send({ items })
  })
}
