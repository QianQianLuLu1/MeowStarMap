import { describe, expect, it } from 'vitest'
import { buildAddRuleScript, FIREWALL_RULE_NAME } from './firewall'

describe('buildAddRuleScript', () => {
  it('以管理员权限调用 netsh 放行私有/域网络入站', () => {
    const script = buildAddRuleScript('C:\\Users\\henji\\AppData\\Local\\MeowStarMap\\meow-star-map.exe')
    expect(script).toContain('-Verb RunAs')
    expect(script).toContain('advfirewall')
    expect(script).toContain(`name="${FIREWALL_RULE_NAME}"`)
    expect(script).toContain('program="C:\\Users\\henji\\AppData\\Local\\MeowStarMap\\meow-star-map.exe"')
    expect(script).toContain("'profile=private,domain'")
    expect(script).toContain('exit $p.ExitCode')
  })

  it('路径中的单引号按 PowerShell 规则转义', () => {
    const script = buildAddRuleScript("C:\\Users\\o'brien\\meow-star-map.exe")
    expect(script).toContain("o''brien")
  })
})
