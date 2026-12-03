import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const USERS_ROLES = ['admin', 'operator'] as const
export type UserRole = (typeof USERS_ROLES)[number]

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: USERS_ROLES }).notNull(),
  createdAt: integer('created_at').notNull()
})

export const sessions = sqliteTable('sessions', {
  /** sha256(token)：只存摘要，数据库泄漏不构成会话劫持 */
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: integer('expires_at').notNull(),
  createdAt: integer('created_at').notNull()
})

export const reports = sqliteTable('reports', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  deviceId: text('device_id').notNull(),
  appVersion: text('app_version').notNull(),
  platform: text('platform').notNull(),
  kind: text('kind').notNull(),
  /** JSON 字符串（原始上报载荷） */
  payload: text('payload').notNull(),
  receivedAt: integer('received_at').notNull()
})

export type UserRow = typeof users.$inferSelect
export type ReportRow = typeof reports.$inferSelect
