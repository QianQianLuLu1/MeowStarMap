import { createMongoAbility, type MongoAbility, type RawRuleOf } from '@casl/ability'

export type Actions = 'manage' | 'read' | 'create' | 'update' | 'delete'
export type Subjects = 'Report' | 'Metrics' | 'User' | 'Role' | 'all'
export type AppAbility = MongoAbility<[Actions, Subjects]>

export type PageId = 'metrics' | 'users' | 'roles'

/** 登录后落地页：首页即数据看板 */
export const HOME_PAGE_ID: PageId = 'metrics'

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

/** 首页是独立的一级菜单项（不是分组） */
export const HOME_NAV_ITEM: NavItem = {
  id: HOME_PAGE_ID,
  label: '首页',
  action: 'read',
  subject: 'Metrics'
}

/** 分组菜单保持原样：系统管理下挂用户管理与角色权限 */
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

/** 有看板权限才有首页入口 */
export function visibleHomeItem(ability: AppAbility): NavItem | null {
  return can(ability, HOME_NAV_ITEM.action, HOME_NAV_ITEM.subject) ? HOME_NAV_ITEM : null
}

/** 按能力过滤可见分组，空分组不展示 */
export function visibleNavGroups(ability: AppAbility): NavGroup[] {
  return NAV_GROUPS.map((group) => ({
    title: group.title,
    items: group.items.filter((item) => can(ability, item.action, item.subject))
  })).filter((group) => group.items.length > 0)
}
