import { createMongoAbility, type MongoAbility, type RawRuleOf } from '@casl/ability'

export type Actions = 'manage' | 'read' | 'create' | 'update' | 'delete'
export type Subjects = 'Report' | 'User' | 'all'
export type AppAbility = MongoAbility<[Actions, Subjects]>

export type PageId = 'dashboard' | 'reports' | 'users'

export interface NavItem {
  id: PageId
  label: string
  action: Actions
  subject: Subjects
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: '概览', action: 'read', subject: 'Report' },
  { id: 'reports', label: '上报数据', action: 'read', subject: 'Report' },
  { id: 'users', label: '用户', action: 'read', subject: 'User' }
]

/** 从后端 rules 构造能力实例 */
export function abilityFromRules(rules: unknown[]): AppAbility {
  return createMongoAbility(rules as RawRuleOf<AppAbility>[])
}

export function can(ability: AppAbility, action: Actions, subject: Subjects): boolean {
  return ability.can(action, subject)
}

/** 按能力过滤可见导航项 */
export function visibleNavItems(ability: AppAbility): NavItem[] {
  return NAV_ITEMS.filter((item) => can(ability, item.action, item.subject))
}
