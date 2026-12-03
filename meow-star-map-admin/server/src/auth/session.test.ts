import { describe, expect, it } from 'vitest'
import { createDb } from '../db/index.js'
import { users } from '../db/schema.js'
import { createSession, destroySession, lookupSessionUser } from './session.js'

function setup() {
  const { db, sqlite } = createDb(':memory:')
  db.insert(users)
    .values({
      id: 'u1',
      username: 'alice',
      passwordHash: 'scrypt$00$00',
      role: 'admin',
      createdAt: 0
    })
    .run()
  return { db, sqlite }
}

describe('session', () => {
  it('创建后可解析出用户', () => {
    const { db, sqlite } = setup()
    const { token } = createSession(db, 'u1', 60_000, 1_000)
    const user = lookupSessionUser(db, token, 2_000)
    expect(user).toEqual({ id: 'u1', username: 'alice', role: 'admin' })
    sqlite.close()
  })

  it('过期会话解析为 null', () => {
    const { db, sqlite } = setup()
    const { token } = createSession(db, 'u1', 60_000, 1_000)
    expect(lookupSessionUser(db, token, 61_000)).toBeNull()
    sqlite.close()
  })

  it('未知 token 解析为 null', () => {
    const { db, sqlite } = setup()
    expect(lookupSessionUser(db, 'nonexistent', 0)).toBeNull()
    sqlite.close()
  })

  it('注销后会话失效', () => {
    const { db, sqlite } = setup()
    const { token } = createSession(db, 'u1', 60_000, 1_000)
    destroySession(db, token)
    expect(lookupSessionUser(db, token, 2_000)).toBeNull()
    sqlite.close()
  })

  it('数据库不存明文 token（只存 sha256）', () => {
    const { db, sqlite } = setup()
    const { token } = createSession(db, 'u1', 60_000, 1_000)
    const rows = sqlite.prepare('SELECT id FROM sessions').all() as Array<{ id: string }>
    expect(rows).toHaveLength(1)
    expect(rows[0]!.id).not.toBe(token)
    expect(rows[0]!.id).toMatch(/^[0-9a-f]{64}$/)
    sqlite.close()
  })
})
