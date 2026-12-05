import { describe, expect, it } from 'vitest'
import { hashPassword, verifyPassword } from './password.js'

describe('password (scrypt)', () => {
  it('哈希后可验证通过', async () => {
    const stored = await hashPassword('correct horse battery staple')
    expect(stored.startsWith('scrypt$')).toBe(true)
    expect(await verifyPassword('correct horse battery staple', stored)).toBe(true)
  })

  it('错误密码验证失败', async () => {
    const stored = await hashPassword('secret-a')
    expect(await verifyPassword('secret-b', stored)).toBe(false)
  })

  it('同一密码两次哈希盐值不同', async () => {
    const a = await hashPassword('same')
    const b = await hashPassword('same')
    expect(a).not.toBe(b)
  })

  it('损坏的存储格式一律拒绝', async () => {
    expect(await verifyPassword('x', 'plain')).toBe(false)
    expect(await verifyPassword('x', 'bcrypt$abcd$ef01')).toBe(false)
    expect(await verifyPassword('x', 'scrypt$zz$zz')).toBe(false)
  })
})
