import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { AppDeps } from '../app.js'
import type { Action, Subject } from '../auth/ability.js'
import { hashPassword } from '../auth/password.js'
import { rolePermissions, roles, userRoles, users } from '../db/schema.js'
import { requireAbility, sendError, zodDetails } from './guard.js'

const idParamsSchema = z.object({ id: z.string().min(1).max(36) })

const createUserSchema = z.object({
  username: z
    .string()
    .min(2)
    .max(32)
    .regex(/^[A-Za-z0-9_-]+$/, '仅允许字母、数字、下划线与连字符'),
  password: z.string().min(8).max(256),
  roleIds: z.array(z.string().min(1).max(36)).max(10).default([])
})

const assignRolesSchema = z.object({
  roleIds: z.array(z.string().min(1).max(36)).max(10)
})

async function loadRoleNames(db: AppDeps['db'], roleIds: string[]): Promise<string[]> {
  if (roleIds.length === 0) return []
  const rows = await db.select({ name: roles.name }).from(roles).where(inArray(roles.id, roleIds))
  return rows.map((row) => row.name)
}

async function loadRolePermissionRows(db: AppDeps['db'], roleIds: string[]) {
  if (roleIds.length === 0) return []
  return db
    .select({ action: rolePermissions.action, subject: rolePermissions.subject })
    .from(rolePermissions)
    .where(inArray(rolePermissions.roleId, roleIds))
}

async function countAdminUsers(db: AppDeps['db']): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)` })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .where(eq(roles.name, 'admin'))
  return Number(rows[0]?.count ?? 0)
}

export function registerUsersRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/admin/users', async (req, reply) => {
    const access = await requireAbility(req, reply, deps.db, 'read', 'User', '没有查看用户的权限')
    if (!access) return

    const userRows = await deps.db
      .select({ id: users.id, username: users.username, createdAt: users.createdAt })
      .from(users)
      .orderBy(users.createdAt)
    const links = await deps.db
      .select({ userId: userRoles.userId, roleId: roles.id, roleName: roles.name })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))

    const items = userRows.map((user) => {
      const mine = links.filter((link) => link.userId === user.id)
      return {
        ...user,
        roles: mine.map((link) => link.roleName),
        roleIds: mine.map((link) => link.roleId)
      }
    })
    return reply.send({ items })
  })

  app.post('/api/admin/users', async (req, reply) => {
    const access = await requireAbility(req, reply, deps.db, 'create', 'User', '没有新建用户的权限')
    if (!access) return

    const parsed = createUserSchema.safeParse(req.body)
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION', '请求体不合法', zodDetails(parsed.error.issues))
    }
    const { username, password, roleIds } = parsed.data
    const uniqueRoleIds = [...new Set(roleIds)]

    const roleNames = await loadRoleNames(deps.db, uniqueRoleIds)
    if (roleNames.length !== uniqueRoleIds.length) {
      return sendError(reply, 400, 'INVALID_ROLE', '存在无效角色')
    }
    const permissionRows = await loadRolePermissionRows(deps.db, uniqueRoleIds)
    if (!permissionRows.every((row) => access.ability.can(row.action as Action, row.subject as Subject))) {
      return sendError(reply, 403, 'CANNOT_GRANT', '不能授予超出自身权限的角色')
    }

    const existing = await deps.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, username))
      .limit(1)
    if (existing.length > 0) {
      return sendError(reply, 409, 'USERNAME_TAKEN', '用户名已存在')
    }

    const id = randomUUID()
    await deps.db.insert(users).values({
      id,
      username,
      passwordHash: await hashPassword(password),
      createdAt: Date.now()
    })
    if (uniqueRoleIds.length > 0) {
      await deps.db
        .insert(userRoles)
        .values(uniqueRoleIds.map((roleId) => ({ userId: id, roleId })))
    }
    return reply.code(201).send({ id })
  })

  app.put('/api/admin/users/:id/roles', async (req, reply) => {
    const access = await requireAbility(req, reply, deps.db, 'update', 'User', '没有修改用户的权限')
    if (!access) return

    const params = idParamsSchema.safeParse(req.params)
    if (!params.success) {
      return sendError(reply, 400, 'VALIDATION', '参数不合法', zodDetails(params.error.issues))
    }
    const parsed = assignRolesSchema.safeParse(req.body)
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION', '请求体不合法', zodDetails(parsed.error.issues))
    }
    const targetId = params.data.id
    if (targetId === access.user.id) {
      return sendError(reply, 409, 'SELF_MODIFY', '不能修改自己的角色')
    }

    const targetRows = await deps.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, targetId))
      .limit(1)
    if (targetRows.length === 0) {
      return sendError(reply, 404, 'USER_NOT_FOUND', '用户不存在')
    }

    const roleIds = [...new Set(parsed.data.roleIds)]
    const roleNames = await loadRoleNames(deps.db, roleIds)
    if (roleNames.length !== roleIds.length) {
      return sendError(reply, 400, 'INVALID_ROLE', '存在无效角色')
    }
    const permissionRows = await loadRolePermissionRows(deps.db, roleIds)
    if (!permissionRows.every((row) => access.ability.can(row.action as Action, row.subject as Subject))) {
      return sendError(reply, 403, 'CANNOT_GRANT', '不能授予超出自身权限的角色')
    }

    const currentRoleIds = (
      await deps.db
        .select({ roleId: userRoles.roleId })
        .from(userRoles)
        .where(eq(userRoles.userId, targetId))
    ).map((row) => row.roleId)
    const currentRoles = await loadRoleNames(deps.db, currentRoleIds)
    const losesAdmin = currentRoles.includes('admin') && !roleNames.includes('admin')
    if (losesAdmin && (await countAdminUsers(deps.db)) <= 1) {
      return sendError(reply, 409, 'LAST_ADMIN', '不能移除最后一个管理员的权限')
    }

    await deps.db.transaction(async (tx) => {
      await tx.delete(userRoles).where(eq(userRoles.userId, targetId))
      if (roleIds.length > 0) {
        await tx
          .insert(userRoles)
          .values(roleIds.map((roleId) => ({ userId: targetId, roleId })))
      }
    })
    return reply.send({ ok: true })
  })

  app.delete('/api/admin/users/:id', async (req, reply) => {
    const access = await requireAbility(req, reply, deps.db, 'delete', 'User', '没有删除用户的权限')
    if (!access) return

    const params = idParamsSchema.safeParse(req.params)
    if (!params.success) {
      return sendError(reply, 400, 'VALIDATION', '参数不合法', zodDetails(params.error.issues))
    }
    const targetId = params.data.id
    if (targetId === access.user.id) {
      return sendError(reply, 409, 'SELF_MODIFY', '不能删除自己')
    }

    const targetRows = await deps.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, targetId))
      .limit(1)
    if (targetRows.length === 0) {
      return sendError(reply, 404, 'USER_NOT_FOUND', '用户不存在')
    }

    const targetRoleIds = (
      await deps.db
        .select({ roleId: userRoles.roleId })
        .from(userRoles)
        .where(eq(userRoles.userId, targetId))
    ).map((row) => row.roleId)
    const targetRoles = await loadRoleNames(deps.db, targetRoleIds)
    if (targetRoles.includes('admin') && (await countAdminUsers(deps.db)) <= 1) {
      return sendError(reply, 409, 'LAST_ADMIN', '不能删除最后一个管理员')
    }

    await deps.db.delete(users).where(eq(users.id, targetId))
    return reply.send({ ok: true })
  })
}
