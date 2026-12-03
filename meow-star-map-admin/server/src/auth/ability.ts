import { AbilityBuilder, createMongoAbility, type MongoAbility } from '@casl/ability'
import type { UserRole } from '../db/schema.js'

export type Actions = 'manage' | 'read' | 'create' | 'update' | 'delete'
export type Subjects = 'Report' | 'User' | 'all'
export type AppAbility = MongoAbility<[Actions, Subjects]>

/**
 * 角色权限矩阵：
 * - admin    ：manage all（用户管理 + 上报数据读写）
 * - operator ：read Report（只读上报数据）
 */
export function buildAbility(role: UserRole): AppAbility {
  const { can, build } = new AbilityBuilder<AppAbility>(createMongoAbility)
  switch (role) {
    case 'admin':
      can('manage', 'all')
      break
    case 'operator':
      can('read', 'Report')
      break
  }
  return build()
}

/** 序列化为前端 createMongoAbility(rules) 可直接消费的规则数组 */
export function abilityToRules(ability: AppAbility) {
  return ability.rules
}
