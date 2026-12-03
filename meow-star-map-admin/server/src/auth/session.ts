import { createHash, randomBytes } from 'node:crypto'
import { and, eq, gt, lt } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { sessions, users, type UserRole } from '../db/schema.js'

export const SESSION_COOKIE = 'msm_session'

export interface SessionUser {
  id: string
  username: string
  role: UserRole
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function createSession(
  db: Db,
  userId: string,
  ttlMs: number,
  now: number = Date.now()
): { token: string; expiresAt: number } {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = now + ttlMs
  db.insert(sessions).values({ id: hashToken(token), userId, expiresAt, createdAt: now }).run()
  return { token, expiresAt }
}

export function lookupSessionUser(
  db: Db,
  token: string,
  now: number = Date.now()
): SessionUser | null {
  const rows = db
    .select({ id: users.id, username: users.username, role: users.role })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.id, hashToken(token)), gt(sessions.expiresAt, now)))
    .all()
  return rows[0] ?? null
}

export function destroySession(db: Db, token: string): void {
  db.delete(sessions).where(eq(sessions.id, hashToken(token))).run()
}

export function purgeExpiredSessions(db: Db, now: number = Date.now()): void {
  db.delete(sessions).where(lt(sessions.expiresAt, now)).run()
}
