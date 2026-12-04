import {
  bigint,
  boolean,
  date,
  index,
  json,
  mysqlTable,
  primaryKey,
  uniqueIndex,
  varchar
} from 'drizzle-orm/mysql-core'

export const users = mysqlTable('users', {
  id: varchar('id', { length: 36 }).primaryKey(),
  username: varchar('username', { length: 64 }).notNull().unique(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull()
})

export const roles = mysqlTable('roles', {
  id: varchar('id', { length: 36 }).primaryKey(),
  name: varchar('name', { length: 32 }).notNull().unique(),
  description: varchar('description', { length: 255 }).notNull(),
  /** 内置角色不可改权限、不可删除 */
  builtin: boolean('builtin').notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull()
})

export const rolePermissions = mysqlTable(
  'role_permissions',
  {
    roleId: varchar('role_id', { length: 36 })
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    action: varchar('action', { length: 16 }).notNull(),
    subject: varchar('subject', { length: 32 }).notNull()
  },
  (t) => [primaryKey({ columns: [t.roleId, t.action, t.subject] })]
)

export const userRoles = mysqlTable(
  'user_roles',
  {
    userId: varchar('user_id', { length: 36 })
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: varchar('role_id', { length: 36 })
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' })
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] })]
)

export const sessions = mysqlTable('sessions', {
  /** sha256(token)：只存摘要，数据库泄漏不构成会话劫持 */
  id: varchar('id', { length: 64 }).primaryKey(),
  userId: varchar('user_id', { length: 36 })
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull()
})

export const reports = mysqlTable('reports', {
  id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
  deviceId: varchar('device_id', { length: 128 }).notNull(),
  appVersion: varchar('app_version', { length: 32 }).notNull(),
  platform: varchar('platform', { length: 16 }).notNull(),
  kind: varchar('kind', { length: 24 }).notNull(),
  /** 原始上报载荷（MySQL JSON 列，读出即对象） */
  payload: json('payload').notNull(),
  receivedAt: bigint('received_at', { mode: 'number' }).notNull()
})

/**
 * 埋点事件（日维度计数）：客户端日活 + 安装器安装/卸载/安装异常。
 *
 * - `day` 为 UTC+8 切分出的业务日，看板一律按日聚合
 * - `dedupeKey` 决定幂等：日活留空（同设备同日只计一次），
 *   安装/卸载/失败各带唯一值（每次动作独立计数，同日多次也不合并）
 */
export const telemetryEvents = mysqlTable(
  'telemetry_events',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    day: date('day', { mode: 'string' }).notNull(),
    event: varchar('event', { length: 40 }).notNull(),
    source: varchar('source', { length: 16 }).notNull(),
    deviceId: varchar('device_id', { length: 64 }).notNull(),
    appVersion: varchar('app_version', { length: 32 }).notNull(),
    platform: varchar('platform', { length: 16 }).notNull(),
    dedupeKey: varchar('dedupe_key', { length: 64 }).notNull(),
    payload: json('payload'),
    receivedAt: bigint('received_at', { mode: 'number' }).notNull()
  },
  (t) => [
    uniqueIndex('uq_telemetry_events_event').on(t.day, t.event, t.deviceId, t.dedupeKey),
    index('idx_telemetry_events_day').on(t.day)
  ]
)

export type UserRow = typeof users.$inferSelect
export type RoleRow = typeof roles.$inferSelect
export type ReportRow = typeof reports.$inferSelect
export type TelemetryEventRow = typeof telemetryEvents.$inferSelect

/** 内置角色 ID 固定，便于迁移与保护逻辑 */
export const BUILTIN_ROLE_IDS = {
  admin: 'role-admin',
  operator: 'role-operator'
} as const
