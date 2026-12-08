import { describe, expect, it } from 'vitest'
import {
  activationFromCode,
  integrityFromSignature,
  windowsNameFromBuild
} from './system-diagnostics'

describe('system diagnostics helpers', () => {
  it('按 build 识别 Windows 10/11', () => {
    expect(windowsNameFromBuild(22631)).toBe('Windows 11')
    expect(windowsNameFromBuild(19045)).toBe('Windows 10')
    expect(windowsNameFromBuild(7601)).toBeNull()
    expect(windowsNameFromBuild(null)).toBeNull()
  })

  it('映射 Windows LicenseStatus', () => {
    expect(activationFromCode(1).status).toBe('activated')
    expect(activationFromCode(0).status).toBe('not-activated')
    expect(activationFromCode(5).status).toBe('not-activated')
    expect(activationFromCode(null).status).toBe('unknown')
  })

  it('判断宿主签名与完整性', () => {
    expect(integrityFromSignature(false, null, null).status).toBe('dev')
    expect(integrityFromSignature(true, 'Valid', 'CN=MeowStarMap, O=MeowStarMap').status).toBe(
      'official'
    )
    expect(integrityFromSignature(true, 'NotSigned', null).status).toBe('unsigned')
    expect(integrityFromSignature(true, 'HashMismatch', 'CN=Other').status).toBe('untrusted')
    expect(integrityFromSignature(true, null, null).status).toBe('unknown')
  })
})
