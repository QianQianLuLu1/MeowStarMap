import { describe, expect, it } from 'vitest'
import { abilityFromRules, can, visibleNavItems } from './rbac'

const adminRules = [{ action: 'manage', subject: 'all' }]
const operatorRules = [{ action: 'read', subject: 'Report' }]

describe('前端 RBAC 门控', () => {
  it('admin 看到全部导航项', () => {
    const ability = abilityFromRules(adminRules)
    expect(visibleNavItems(ability).map((i) => i.id)).toEqual(['dashboard', 'reports', 'users'])
  })

  it('operator 只看到上报相关导航项', () => {
    const ability = abilityFromRules(operatorRules)
    expect(visibleNavItems(ability).map((i) => i.id)).toEqual(['dashboard', 'reports'])
  })

  it('能力矩阵与后端一致', () => {
    const operator = abilityFromRules(operatorRules)
    expect(can(operator, 'read', 'Report')).toBe(true)
    expect(can(operator, 'manage', 'Report')).toBe(false)
    expect(can(operator, 'read', 'User')).toBe(false)

    const admin = abilityFromRules(adminRules)
    expect(can(admin, 'read', 'User')).toBe(true)
    expect(can(admin, 'manage', 'all')).toBe(true)
  })

  it('空规则没有任何能力', () => {
    const ability = abilityFromRules([])
    expect(visibleNavItems(ability)).toHaveLength(0)
  })
})
