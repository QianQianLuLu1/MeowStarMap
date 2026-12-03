import { createMongoAbility, type MongoAbility, type RawRuleOf } from '@casl/ability'

export type Actions = 'manage' | 'read' | 'create' | 'update' | 'delete'
export type Subjects = 'Report' | 'User' | 'Role' | 'all'
export type AppAbility = MongoAbility<[Actions, Subjects]>

export type PageId = 'users' | 'roles'

export interface NavItem {
  id: PageId
  label: string
  action: Actions
  subject: Subjects
}

export interface NavGroup {
  title: string
  items: NavItem[]
}

/** 当前控制台只开放「系统管理」分组 */
export const NAV_GROUPS: NavGroup[] = [
  {
    title: '系统管理',
    items: [
      { id: 'users', label: '用户管理', action: 'read', subject: 'User' },
      { id: 'roles', label: '角色权限', action: 'read', subject: 'Role' }
    ]
  }
]

/** 从后端 rules 构造能力实例 */
export function abilityFromRules(rules: unknown[]): AppAbility {
  return createMongoAbility(rules as RawRuleOf<AppAbility>[])
}

export function can(ability: AppAbility, action: Actions, subject: Subjects): boolean {
  return ability.can(action, subject)
}

/** 按能力过滤可见导航项，空分组不展示 */
export function visibleNavGroups(ability: AppAbility): NavGroup[] {
  return NAV_GROUPS.map((group) => ({
    title: group.title,
    items: group.items.filter((item) => can(ability, item.action, item.subject))
  })).filter((group) => group.items.length > 0)
}
