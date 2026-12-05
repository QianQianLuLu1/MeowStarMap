import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TlsIdentityService } from './tls-identity'

const dirs: string[] = []

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-tls-identity-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('TlsIdentityService', () => {
  it('生成并持久化自签证书，重复读取指纹一致', () => {
    const dir = tempDir()
    const first = new TlsIdentityService(dir).getOrCreate()
    expect(first.fingerprintSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(first.certificatePem).toContain('BEGIN CERTIFICATE')
    expect(first.keyPem).toContain('BEGIN PRIVATE KEY')
    expect(fs.existsSync(path.join(dir, 'server.crt'))).toBe(true)
    expect(fs.existsSync(path.join(dir, 'server.key'))).toBe(true)

    const second = new TlsIdentityService(dir).getOrCreate()
    expect(second.fingerprintSha256).toBe(first.fingerprintSha256)
  })

  it('证书损坏时自动重新生成', () => {
    const dir = tempDir()
    const first = new TlsIdentityService(dir).getOrCreate()
    fs.writeFileSync(path.join(dir, 'server.crt'), 'broken')
    const second = new TlsIdentityService(dir).getOrCreate()
    expect(second.fingerprintSha256).not.toBe(first.fingerprintSha256)
  })
})
