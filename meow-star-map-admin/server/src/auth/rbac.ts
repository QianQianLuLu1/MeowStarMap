import { eq } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { rolePermissions, roles, userRoles } from '../db/schema.js'
import type { Action, PermissionRule, Subject } from './ability.js'

/** 汇总用户全部角色的权限（去重） */
export async function loadUserRules(db: Db, userId: string): Promise<PermissionRule[]> {
  const rows = await db
    .select({ action: rolePermissions.action, subject: rolePermissions.subject })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
    .where(eq(userRoles.userId, userId))

  const seen = new Set<string>()
  const result: PermissionRule[] = []
  for (const row of rows) {
    const key = `${row.action}:${row.subject}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push({ action: row.action as Action, subject: row.subject as Subject })
  }
  return result
}

export async function loadUserRoleNames(db: Db, userId: string): Promise<string[]> {
  const rows = await db
    .select({ name: roles.name })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .where(eq(userRoles.userId, userId))
  return rows.map((row) => row.name)
}
