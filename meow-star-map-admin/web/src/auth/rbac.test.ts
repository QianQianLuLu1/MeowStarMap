import { describe, expect, it } from 'vitest'
import {
  abilityFromRules,
  can,
  HOME_NAV_ITEM,
  HOME_PAGE_ID,
  visibleHomeItem,
  visibleNavGroups
} from './rbac'

const adminRules = [{ action: 'manage', subject: 'all' }]
/** 内置 operator 的真实权限：只读上报 + 只读看板 */
const operatorRules = [
  { action: 'read', subject: 'Report' },
  { action: 'read', subject: 'Metrics' }
]

describe('前端 RBAC 门控', () => {
  it('首页是独立一级项（数据看板），不是分组', () => {
    expect(HOME_PAGE_ID).toBe('metrics')
    expect(HOME_NAV_ITEM.id).toBe(HOME_PAGE_ID)
    expect(HOME_NAV_ITEM.label).toBe('首页')
    const admin = abilityFromRules(adminRules)
    expect(visibleHomeItem(admin)?.id).toBe('metrics')
    expect(visibleNavGroups(admin).map((group) => group.title)).toEqual(['系统管理'])
  })

  it('admin 看到首页 + 系统管理（用户管理 / 角色权限）', () => {
    const ability = abilityFromRules(adminRules)
    expect(visibleHomeItem(ability)).not.toBeNull()
    const groups = visibleNavGroups(ability)
    expect(groups).toHaveLength(1)
    expect(groups[0]!.title).toBe('系统管理')
    expect(groups[0]!.items.map((item) => item.id)).toEqual(['users', 'roles'])
    expect(groups[0]!.items.map((item) => item.label)).toEqual(['用户管理', '角色权限'])
  })

  it('operator 只有首页，没有系统管理分组', () => {
    const ability = abilityFromRules(operatorRules)
    expect(visibleHomeItem(ability)?.id).toBe('metrics')
    expect(visibleNavGroups(ability)).toEqual([])
  })

  it('仅持有 Metrics:read：只看得到首页', () => {
    const ability = abilityFromRules([{ action: 'read', subject: 'Metrics' }])
    expect(visibleHomeItem(ability)?.id).toBe('metrics')
    expect(visibleNavGroups(ability)).toEqual([])
    expect(can(ability, 'read', 'Metrics')).toBe(true)
  })

  it('仅持有 User:read：没有首页，只有系统管理下的用户管理', () => {
    const ability = abilityFromRules([{ action: 'read', subject: 'User' }])
    expect(visibleHomeItem(ability)).toBeNull()
    const groups = visibleNavGroups(ability)
    expect(groups).toHaveLength(1)
    expect(groups[0]!.items.map((item) => item.id)).toEqual(['users'])
  })

  it('能力矩阵与后端一致', () => {
    const operator = abilityFromRules(operatorRules)
    expect(can(operator, 'read', 'Report')).toBe(true)
    expect(can(operator, 'manage', 'Report')).toBe(false)
    expect(can(operator, 'read', 'User')).toBe(false)
    expect(can(operator, 'read', 'Metrics')).toBe(true)
    expect(can(operator, 'delete', 'Metrics')).toBe(false)

    const admin = abilityFromRules(adminRules)
    expect(can(admin, 'read', 'User')).toBe(true)
    expect(can(admin, 'manage', 'all')).toBe(true)
    expect(can(admin, 'read', 'Metrics')).toBe(true)
    expect(can(admin, 'delete', 'Role')).toBe(true)
  })

  it('空规则：首页与分组都不显示', () => {
    const ability = abilityFromRules([])
    expect(visibleHomeItem(ability)).toBeNull()
    expect(visibleNavGroups(ability)).toHaveLength(0)
  })
})
