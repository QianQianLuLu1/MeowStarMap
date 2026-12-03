import { describe, expect, it } from 'vitest'
import { abilityToRules, buildAbility } from './ability.js'

describe('CASL ability 角色矩阵', () => {
  it('admin 可管理全部主体', () => {
    const ability = buildAbility('admin')
    expect(ability.can('manage', 'all')).toBe(true)
    expect(ability.can('read', 'Report')).toBe(true)
    expect(ability.can('manage', 'User')).toBe(true)
    expect(ability.can('delete', 'Report')).toBe(true)
  })

  it('operator 只读 Report', () => {
    const ability = buildAbility('operator')
    expect(ability.can('read', 'Report')).toBe(true)
    expect(ability.can('manage', 'Report')).toBe(false)
    expect(ability.can('delete', 'Report')).toBe(false)
    expect(ability.can('read', 'User')).toBe(false)
  })

  it('rules 可序列化（供前端 createMongoAbility 消费）', () => {
    const rules = abilityToRules(buildAbility('operator'))
    expect(Array.isArray(rules)).toBe(true)
    expect(rules.length).toBeGreaterThan(0)
    expect(JSON.parse(JSON.stringify(rules))).toEqual(rules)
  })
})
