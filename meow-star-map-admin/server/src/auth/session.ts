import { createHash, randomBytes } from 'node:crypto'
import { and, eq, gt, lt } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { sessions, users } from '../db/schema.js'

export const SESSION_COOKIE = 'msm_session'

export interface SessionUser {
  id: string
  username: string
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export async function createSession(
  db: Db,
  userId: string,
  ttlMs: number,
  now: number = Date.now()
): Promise<{ token: string; expiresAt: number }> {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = now + ttlMs
  await db.insert(sessions).values({ id: hashToken(token), userId, expiresAt, createdAt: now })
  return { token, expiresAt }
}

export async function lookupSessionUser(
  db: Db,
  token: string,
  now: number = Date.now()
): Promise<SessionUser | null> {
  const rows = await db
    .select({ id: users.id, username: users.username })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.id, hashToken(token)), gt(sessions.expiresAt, now)))
    .limit(1)
  return rows[0] ?? null
}

export async function destroySession(db: Db, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, hashToken(token)))
}

export async function purgeExpiredSessions(db: Db, now: number = Date.now()): Promise<void> {
  await db.delete(sessions).where(lt(sessions.expiresAt, now))
}
