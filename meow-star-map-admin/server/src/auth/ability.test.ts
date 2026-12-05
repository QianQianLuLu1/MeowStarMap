import { describe, expect, it } from 'vitest'
import { abilityToRules, buildAbility, isGrantable, PERMISSION_CATALOG } from './ability.js'

describe('CASL ability（规则驱动）', () => {
  it('manage all 覆盖全部主体', () => {
    const ability = buildAbility([{ action: 'manage', subject: 'all' }])
    expect(ability.can('manage', 'all')).toBe(true)
    expect(ability.can('read', 'Report')).toBe(true)
    expect(ability.can('manage', 'User')).toBe(true)
    expect(ability.can('delete', 'Role')).toBe(true)
  })

  it('只读 Report 不能管理', () => {
    const ability = buildAbility([{ action: 'read', subject: 'Report' }])
    expect(ability.can('read', 'Report')).toBe(true)
    expect(ability.can('manage', 'Report')).toBe(false)
    expect(ability.can('create', 'Report')).toBe(false)
    expect(ability.can('read', 'User')).toBe(false)
  })

  it('多角色规则合并', () => {
    const ability = buildAbility([
      { action: 'read', subject: 'Report' },
      { action: 'read', subject: 'User' },
      { action: 'update', subject: 'Role' }
    ])
    expect(ability.can('read', 'User')).toBe(true)
    expect(ability.can('update', 'Role')).toBe(true)
    expect(ability.can('delete', 'User')).toBe(false)
  })

  it('空规则没有任何能力', () => {
    const ability = buildAbility([])
    expect(ability.can('read', 'Report')).toBe(false)
    expect(ability.can('manage', 'all')).toBe(false)
  })

  it('isGrantable 只允许权限目录内的权限点', () => {
    expect(isGrantable('read', 'Report')).toBe(true)
    expect(isGrantable('delete', 'Role')).toBe(true)
    expect(isGrantable('manage', 'all')).toBe(false)
    expect(isGrantable('manage', 'Report')).toBe(false)
    expect(isGrantable('read', 'System')).toBe(false)
    expect(isGrantable('write', 'User')).toBe(false)
  })

  it('权限目录覆盖全部可授予主体', () => {
    expect(PERMISSION_CATALOG.map((group) => group.subject)).toEqual([
      'Report',
      'Metrics',
      'User',
      'Role'
    ])
  })

  it('数据看板是只读权限点', () => {
    expect(isGrantable('read', 'Metrics')).toBe(true)
    expect(isGrantable('delete', 'Metrics')).toBe(false)
    expect(buildAbility([{ action: 'read', subject: 'Metrics' }]).can('read', 'Metrics')).toBe(true)
  })

  it('rules 可序列化（供前端 createMongoAbility 消费）', () => {
    const rules = abilityToRules(buildAbility([{ action: 'read', subject: 'Report' }]))
    expect(Array.isArray(rules)).toBe(true)
    expect(rules.length).toBeGreaterThan(0)
    expect(JSON.parse(JSON.stringify(rules))).toEqual(rules)
  })
})
