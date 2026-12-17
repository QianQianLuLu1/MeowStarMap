import { createHash, verify } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { identityMessage, PluginIdentityService, publicKeyFromRaw } from './identity'

const dirs: string[] = []

function service(): PluginIdentityService {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-identity-'))
  dirs.push(dir)
  return new PluginIdentityService(dir)
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('PluginIdentityService', () => {
  it('按插件稳定生成身份，并可用公钥验签', () => {
    const svc = service()
    const a = svc.summary('share.plugin')
    const again = svc.summary('share.plugin')
    const other = svc.summary('other.plugin')
    expect(a).toEqual(again)
    expect(a.publicKey).not.toBe(other.publicKey)
    expect(a.fingerprint).toBe(a.fingerprint)

    const data = Buffer.from('hello', 'utf8')
    const signature = svc.sign('share.plugin', 'MSM-SHARE-INVITE-V1', data)
    const ok = verify(
      null,
      identityMessage('MSM-SHARE-INVITE-V1', data),
      publicKeyFromRaw(Buffer.from(a.publicKey, 'base64url')),
      Buffer.from(signature, 'base64url')
    )
    expect(ok).toBe(true)
  })

  it('用途不同签名不可复用', () => {
    const svc = service()
    const summary = svc.summary('share.plugin')
    const signature = svc.sign('share.plugin', 'purpose-a', Buffer.from('same'))
    const ok = verify(
      null,
      identityMessage('purpose-b', Buffer.from('same')),
      publicKeyFromRaw(Buffer.from(summary.publicKey, 'base64url')),
      Buffer.from(signature, 'base64url')
    )
    expect(ok).toBe(false)
  })

  it('拒绝非法用途与过大输入', () => {
    const svc = service()
    expect(() => svc.sign('p', 'bad purpose', Buffer.from('x'))).toThrow('签名用途')
    expect(() => svc.sign('p', 'ok', Buffer.alloc(64 * 1024 + 1))).toThrow('64KB')
  })

  it('身份文件损坏时重建可用身份', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-identity-corrupt-'))
    dirs.push(dir)
    const old = new PluginIdentityService(dir).summary('share.plugin')
    const file = path.join(dir, `${createHash('sha256').update('share.plugin').digest('hex')}.json`)
    fs.writeFileSync(file, '{broken')
    const rebuilt = new PluginIdentityService(dir).summary('share.plugin')
    expect(rebuilt.publicKey).not.toBe(old.publicKey)
    expect(fs.readFileSync(file, 'utf8')).toContain('privatePkcs8')
  })

  it('remove 后重新生成新身份', () => {
    const svc = service()
    const before = svc.summary('share.plugin')
    svc.remove('share.plugin')
    const after = svc.summary('share.plugin')
    expect(after.publicKey).not.toBe(before.publicKey)
  })
})
