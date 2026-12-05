import { AbilityBuilder, createMongoAbility, type MongoAbility } from '@casl/ability'

export const ACTIONS = ['manage', 'read', 'create', 'update', 'delete'] as const
export type Action = (typeof ACTIONS)[number]

export const SUBJECTS = ['Report', 'Metrics', 'User', 'Role', 'all'] as const
export type Subject = (typeof SUBJECTS)[number]

/** 可通过角色编辑授予的权限范围（manage/all 仅内置 admin 拥有，接口不可授予） */
export const GRANTABLE_SUBJECTS = ['Report', 'Metrics', 'User', 'Role'] as const
export type GrantableSubject = (typeof GRANTABLE_SUBJECTS)[number]
export const GRANTABLE_ACTIONS = ['read', 'create', 'update', 'delete'] as const
export type GrantableAction = (typeof GRANTABLE_ACTIONS)[number]

export type AppAbility = MongoAbility<[Action, Subject]>

export interface PermissionRule {
  action: Action
  subject: Subject
}

export interface PermissionCatalogGroup {
  subject: GrantableSubject
  label: string
  actions: Array<{ action: GrantableAction; label: string }>
}

/** 权限目录（代码即事实来源；角色权限以行为存储） */
export const PERMISSION_CATALOG: PermissionCatalogGroup[] = [
  {
    subject: 'Report',
    label: '上报数据',
    actions: [
      { action: 'read', label: '查看' },
      { action: 'delete', label: '删除' }
    ]
  },
  {
    subject: 'Metrics',
    label: '数据看板',
    actions: [{ action: 'read', label: '查看' }]
  },
  {
    subject: 'User',
    label: '用户',
    actions: [
      { action: 'read', label: '查看' },
      { action: 'create', label: '新建' },
      { action: 'update', label: '修改' },
      { action: 'delete', label: '删除' }
    ]
  },
  {
    subject: 'Role',
    label: '角色',
    actions: [
      { action: 'read', label: '查看' },
      { action: 'create', label: '新建' },
      { action: 'update', label: '修改' },
      { action: 'delete', label: '删除' }
    ]
  }
]

export function isGrantable(action: string, subject: string): boolean {
  return PERMISSION_CATALOG.some(
    (group) =>
      group.subject === subject && group.actions.some((entry) => entry.action === action)
  )
}

export function buildAbility(rules: PermissionRule[]): AppAbility {
  const { can, build } = new AbilityBuilder<AppAbility>(createMongoAbility)
  for (const rule of rules) can(rule.action, rule.subject)
  return build()
}

/** 序列化为前端 createMongoAbility(rules) 可直接消费的规则数组 */
export function abilityToRules(ability: AppAbility) {
  return ability.rules
}
