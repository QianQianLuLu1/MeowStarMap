import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { AppDeps } from '../app.js'
import {
  GRANTABLE_ACTIONS,
  GRANTABLE_SUBJECTS,
  PERMISSION_CATALOG,
  type Action,
  type Subject
} from '../auth/ability.js'
import { rolePermissions, roles, userRoles } from '../db/schema.js'
import { requireAbility, sendError, zodDetails } from './guard.js'

const idParamsSchema = z.object({ id: z.string().min(1).max(36) })

const permissionSchema = z.object({
  action: z.enum(GRANTABLE_ACTIONS),
  subject: z.enum(GRANTABLE_SUBJECTS)
})

const createRoleSchema = z.object({
  name: z
    .string()
    .min(2)
    .max(32)
    .regex(/^[a-z][a-z0-9-]{1,31}$/, '角色标识须以小写字母开头，仅含小写字母、数字与连字符'),
  description: z.string().max(255).default(''),
  permissions: z.array(permissionSchema).max(32).default([])
})

const updateRoleSchema = z.object({
  description: z.string().max(255).default(''),
  permissions: z.array(permissionSchema).max(32)
})

function dedupePermissions(
  permissions: Array<{ action: Action; subject: Subject }>
): Array<{ action: Action; subject: Subject }> {
  const seen = new Set<string>()
  return permissions.filter((entry) => {
    const key = `${entry.action}:${entry.subject}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function registerRolesRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/admin/permissions', async (req, reply) => {
    const access = await requireAbility(req, reply, deps.db, 'read', 'Role', '没有查看权限目录的权限')
    if (!access) return
    return reply.send({ items: PERMISSION_CATALOG })
  })

  app.get('/api/admin/roles', async (req, reply) => {
    const access = await requireAbility(req, reply, deps.db, 'read', 'Role', '没有查看角色的权限')
    if (!access) return

    const roleRows = await deps.db.select().from(roles)
    const permissionRows = await deps.db
      .select({
        roleId: rolePermissions.roleId,
        action: rolePermissions.action,
        subject: rolePermissions.subject
      })
      .from(rolePermissions)

    const actionOrder: Record<string, number> = { manage: 0, read: 1, create: 2, update: 3, delete: 4 }
    const items = roleRows
      .map((role) => ({
        id: role.id,
        name: role.name,
        description: role.description,
        builtin: role.builtin,
        createdAt: role.createdAt,
        permissions: permissionRows
          .filter((row) => row.roleId === role.id)
          .map((row) => ({ action: row.action, subject: row.subject }))
          .sort(
            (a, b) =>
              a.subject.localeCompare(b.subject) ||
              (actionOrder[a.action] ?? 9) - (actionOrder[b.action] ?? 9)
          )
      }))
      .sort((a, b) => Number(b.builtin) - Number(a.builtin) || a.name.localeCompare(b.name))

    return reply.send({ items })
  })

  app.post('/api/admin/roles', async (req, reply) => {
    const access = await requireAbility(req, reply, deps.db, 'create', 'Role', '没有新建角色的权限')
    if (!access) return

    const parsed = createRoleSchema.safeParse(req.body)
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION', '请求体不合法', zodDetails(parsed.error.issues))
    }
    const permissions = dedupePermissions(parsed.data.permissions)
    if (
      !permissions.every((entry) => access.ability.can(entry.action, entry.subject as Subject))
    ) {
      return sendError(reply, 403, 'CANNOT_GRANT', '不能授予超出自身权限的权限点')
    }

    const existing = await deps.db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.name, parsed.data.name))
      .limit(1)
    if (existing.length > 0) {
      return sendError(reply, 409, 'ROLE_NAME_TAKEN', '角色标识已存在')
    }

    const id = randomUUID()
    await deps.db.insert(roles).values({
      id,
      name: parsed.data.name,
      description: parsed.data.description,
      builtin: false,
      createdAt: Date.now()
    })
    if (permissions.length > 0) {
      await deps.db
        .insert(rolePermissions)
        .values(permissions.map((entry) => ({ roleId: id, action: entry.action, subject: entry.subject })))
    }
    return reply.code(201).send({ id })
  })

  app.put('/api/admin/roles/:id', async (req, reply) => {
    const access = await requireAbility(req, reply, deps.db, 'update', 'Role', '没有修改角色的权限')
    if (!access) return

    const params = idParamsSchema.safeParse(req.params)
    if (!params.success) {
      return sendError(reply, 400, 'VALIDATION', '参数不合法', zodDetails(params.error.issues))
    }
    const parsed = updateRoleSchema.safeParse(req.body)
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION', '请求体不合法', zodDetails(parsed.error.issues))
    }

    const roleRows = await deps.db
      .select()
      .from(roles)
      .where(eq(roles.id, params.data.id))
      .limit(1)
    const role = roleRows[0]
    if (!role) return sendError(reply, 404, 'ROLE_NOT_FOUND', '角色不存在')
    if (role.builtin) return sendError(reply, 409, 'BUILTIN_ROLE', '内置角色不可修改')

    const permissions = dedupePermissions(parsed.data.permissions)
    if (
      !permissions.every((entry) => access.ability.can(entry.action, entry.subject as Subject))
    ) {
      return sendError(reply, 403, 'CANNOT_GRANT', '不能授予超出自身权限的权限点')
    }

    await deps.db.transaction(async (tx) => {
      await tx.update(roles).set({ description: parsed.data.description }).where(eq(roles.id, role.id))
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, role.id))
      if (permissions.length > 0) {
        await tx
          .insert(rolePermissions)
          .values(
            permissions.map((entry) => ({ roleId: role.id, action: entry.action, subject: entry.subject }))
          )
      }
    })
    return reply.send({ ok: true })
  })

  app.delete('/api/admin/roles/:id', async (req, reply) => {
    const access = await requireAbility(req, reply, deps.db, 'delete', 'Role', '没有删除角色的权限')
    if (!access) return

    const params = idParamsSchema.safeParse(req.params)
    if (!params.success) {
      return sendError(reply, 400, 'VALIDATION', '参数不合法', zodDetails(params.error.issues))
    }

    const roleRows = await deps.db
      .select()
      .from(roles)
      .where(eq(roles.id, params.data.id))
      .limit(1)
    const role = roleRows[0]
    if (!role) return sendError(reply, 404, 'ROLE_NOT_FOUND', '角色不存在')
    if (role.builtin) return sendError(reply, 409, 'BUILTIN_ROLE', '内置角色不可删除')

    const usage = await deps.db
      .select({ count: sql<number>`count(*)` })
      .from(userRoles)
      .where(eq(userRoles.roleId, role.id))
    if (Number(usage[0]?.count ?? 0) > 0) {
      return sendError(reply, 409, 'ROLE_IN_USE', '角色仍被用户使用，请先解除分配')
    }

    await deps.db.delete(roles).where(eq(roles.id, role.id))
    return reply.send({ ok: true })
  })
}
