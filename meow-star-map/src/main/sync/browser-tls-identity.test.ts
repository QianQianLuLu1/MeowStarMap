import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { X509Certificate } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { BrowserTlsIdentityService } from './browser-tls-identity'
import type { RootCertificateStore } from './root-certificate-store'

const dirs: string[] = []

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-browser-tls-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function fakeRootStore(): RootCertificateStore & { installed: string[] } {
  const installed: string[] = []
  return {
    installed,
    async isInstalled(thumbprint) {
      return installed.includes(thumbprint)
    },
    async ensureInstalled(_certificatePem, thumbprint) {
      if (!installed.includes(thumbprint)) installed.push(thumbprint)
    }
  }
}

describe('BrowserTlsIdentityService', () => {
  it('生成本地 CA 与浏览器叶子证书，并登记根证书', async () => {
    const dir = tempDir()
    const rootStore = fakeRootStore()
    const service = new BrowserTlsIdentityService(dir, { rootStore })
    expect(() => service.getOrCreate()).toThrow('尚未初始化')

    const identity = await service.ensure()
    const ca = new X509Certificate(fs.readFileSync(path.join(dir, 'root-ca.crt'), 'utf8'))
    const leaf = new X509Certificate(identity.certificatePem)
    expect(ca.ca).toBe(true)
    expect(leaf.ca).toBe(false)
    expect(leaf.checkIssued(ca)).toBe(true)
    expect(leaf.verify(ca.publicKey)).toBe(true)
    expect(leaf.subjectAltName).toContain('DNS:localhost')
    expect(leaf.subjectAltName).toContain('IP Address:127.0.0.1')
    expect(identity.fingerprintSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(rootStore.installed).toHaveLength(1)
    expect(rootStore.installed[0]).toMatch(/^[A-F0-9]{40}$/)
  })

  it('重启后复用同一套证书', async () => {
    const dir = tempDir()
    const rootStore = fakeRootStore()
    const first = await new BrowserTlsIdentityService(dir, { rootStore }).ensure()
    const second = await new BrowserTlsIdentityService(dir, { rootStore }).ensure()
    expect(second.fingerprintSha256).toBe(first.fingerprintSha256)
    expect(second.certificatePem).toBe(first.certificatePem)
    expect(rootStore.installed).toHaveLength(1)
  })

  it('叶子证书损坏时只重签叶子，CA 不变', async () => {
    const dir = tempDir()
    const rootStore = fakeRootStore()
    const first = await new BrowserTlsIdentityService(dir, { rootStore }).ensure()
    const caBefore = fs.readFileSync(path.join(dir, 'root-ca.crt'), 'utf8')
    fs.writeFileSync(path.join(dir, 'server.crt'), 'broken')
    const second = await new BrowserTlsIdentityService(dir, { rootStore }).ensure()
    expect(second.fingerprintSha256).not.toBe(first.fingerprintSha256)
    expect(fs.readFileSync(path.join(dir, 'root-ca.crt'), 'utf8')).toBe(caBefore)
    expect(rootStore.installed).toHaveLength(1)
  })
})
