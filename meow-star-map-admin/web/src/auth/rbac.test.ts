import { describe, expect, it } from 'vitest'
import { abilityFromRules, can, visibleNavGroups } from './rbac'

const adminRules = [{ action: 'manage', subject: 'all' }]
const operatorRules = [{ action: 'read', subject: 'Report' }]

describe('前端 RBAC 门控', () => {
  it('admin 看到系统管理全部菜单', () => {
    const ability = abilityFromRules(adminRules)
    const groups = visibleNavGroups(ability)
    expect(groups.map((g) => g.title)).toEqual(['系统管理'])
    expect(groups[0]!.items.map((i) => i.id)).toEqual(['users', 'roles'])
  })

  it('operator（只读上报）看不到系统管理菜单', () => {
    const ability = abilityFromRules(operatorRules)
    expect(visibleNavGroups(ability)).toEqual([])
  })

  it('仅持有 User:read 的账号只看到用户管理', () => {
    const ability = abilityFromRules([{ action: 'read', subject: 'User' }])
    const groups = visibleNavGroups(ability)
    expect(groups).toHaveLength(1)
    expect(groups[0]!.items.map((i) => i.id)).toEqual(['users'])
  })

  it('能力矩阵与后端一致', () => {
    const operator = abilityFromRules(operatorRules)
    expect(can(operator, 'read', 'Report')).toBe(true)
    expect(can(operator, 'manage', 'Report')).toBe(false)
    expect(can(operator, 'read', 'User')).toBe(false)

    const admin = abilityFromRules(adminRules)
    expect(can(admin, 'read', 'User')).toBe(true)
    expect(can(admin, 'manage', 'all')).toBe(true)
    expect(can(admin, 'delete', 'Role')).toBe(true)
  })

  it('空规则没有任何能力', () => {
    const ability = abilityFromRules([])
    expect(visibleNavGroups(ability)).toHaveLength(0)
  })
})
