import { describe, expect, it } from 'vitest'
import { openTestDb } from '../testing/harness.js'
import { sessions, users } from '../db/schema.js'
import { createSession, destroySession, hashToken, lookupSessionUser } from './session.js'

async function setup() {
  const { db, close } = await openTestDb()
  await db.insert(users).values({
    id: 'u1',
    username: 'alice',
    passwordHash: 'scrypt$00$00',
    createdAt: 0
  })
  return { db, close }
}

describe('session', () => {
  it('创建后可解析出用户', async () => {
    const { db, close } = await setup()
    try {
      const { token } = await createSession(db, 'u1', 60_000, 1_000)
      const user = await lookupSessionUser(db, token, 2_000)
      expect(user).toEqual({ id: 'u1', username: 'alice' })
    } finally {
      await close()
    }
  })

  it('过期会话解析为 null', async () => {
    const { db, close } = await setup()
    try {
      const { token } = await createSession(db, 'u1', 60_000, 1_000)
      expect(await lookupSessionUser(db, token, 61_000)).toBeNull()
    } finally {
      await close()
    }
  })

  it('未知 token 解析为 null', async () => {
    const { db, close } = await setup()
    try {
      expect(await lookupSessionUser(db, 'nonexistent', 0)).toBeNull()
    } finally {
      await close()
    }
  })

  it('注销后会话失效', async () => {
    const { db, close } = await setup()
    try {
      const { token } = await createSession(db, 'u1', 60_000, 1_000)
      await destroySession(db, token)
      expect(await lookupSessionUser(db, token, 2_000)).toBeNull()
    } finally {
      await close()
    }
  })

  it('数据库不存明文 token（只存 sha256）', async () => {
    const { db, close } = await setup()
    try {
      const { token } = await createSession(db, 'u1', 60_000, 1_000)
      const rows = await db.select({ id: sessions.id }).from(sessions)
      expect(rows).toHaveLength(1)
      expect(rows[0]!.id).not.toBe(token)
      expect(rows[0]!.id).toBe(hashToken(token))
      expect(rows[0]!.id).toMatch(/^[0-9a-f]{64}$/)
    } finally {
      await close()
    }
  })
})
