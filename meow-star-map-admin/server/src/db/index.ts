import mysql from 'mysql2/promise'
import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2'
import * as schema from './schema.js'

const TABLE_OPTIONS = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'

const DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(36) PRIMARY KEY,
    username VARCHAR(64) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    created_at BIGINT NOT NULL,
    UNIQUE KEY uq_users_username (username)
  ) ${TABLE_OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS roles (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(32) NOT NULL,
    description VARCHAR(255) NOT NULL,
    builtin TINYINT(1) NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    UNIQUE KEY uq_roles_name (name)
  ) ${TABLE_OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS role_permissions (
    role_id VARCHAR(36) NOT NULL,
    action VARCHAR(16) NOT NULL,
    subject VARCHAR(32) NOT NULL,
    PRIMARY KEY (role_id, action, subject),
    CONSTRAINT fk_role_permissions_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
  ) ${TABLE_OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS user_roles (
    user_id VARCHAR(36) NOT NULL,
    role_id VARCHAR(36) NOT NULL,
    PRIMARY KEY (user_id, role_id),
    KEY idx_user_roles_role (role_id),
    CONSTRAINT fk_user_roles_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_user_roles_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
  ) ${TABLE_OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id VARCHAR(64) PRIMARY KEY,
    user_id VARCHAR(36) NOT NULL,
    expires_at BIGINT NOT NULL,
    created_at BIGINT NOT NULL,
    KEY idx_sessions_user_id (user_id),
    KEY idx_sessions_expires_at (expires_at),
    CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ${TABLE_OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS reports (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    device_id VARCHAR(128) NOT NULL,
    app_version VARCHAR(32) NOT NULL,
    platform VARCHAR(16) NOT NULL,
    kind VARCHAR(24) NOT NULL,
    payload JSON NOT NULL,
    received_at BIGINT NOT NULL,
    KEY idx_reports_received_at (received_at),
    KEY idx_reports_device_id (device_id)
  ) ${TABLE_OPTIONS}`,
  `CREATE TABLE IF NOT EXISTS telemetry_events (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    day DATE NOT NULL,
    event VARCHAR(40) NOT NULL,
    source VARCHAR(16) NOT NULL,
    device_id VARCHAR(64) NOT NULL,
    app_version VARCHAR(32) NOT NULL,
    platform VARCHAR(16) NOT NULL,
    dedupe_key VARCHAR(64) NOT NULL,
    payload JSON NULL,
    received_at BIGINT NOT NULL,
    UNIQUE KEY uq_telemetry_events_event (day, event, device_id, dedupe_key),
    KEY idx_telemetry_events_day (day)
  ) ${TABLE_OPTIONS}`
]

/** 内置角色：权限集不可编辑（接口层拒绝），启动时幂等补齐 */
const BUILTIN_ROLES: Array<{
  id: string
  name: string
  description: string
  permissions: Array<[action: string, subject: string]>
}> = [
  {
    id: 'role-admin',
    name: 'admin',
    description: '管理员：全部权限',
    permissions: [['manage', 'all']]
  },
  {
    id: 'role-operator',
    name: 'operator',
    description: '运营：只读上报数据与数据看板',
    permissions: [
      ['read', 'Report'],
      ['read', 'Metrics']
    ]
  }
]

async function ensureBuiltinRoles(pool: mysql.Pool): Promise<void> {
  for (const role of BUILTIN_ROLES) {
    await pool.query(
      'INSERT IGNORE INTO roles (id, name, description, builtin, created_at) VALUES (?, ?, ?, 1, ?)',
      [role.id, role.name, role.description, Date.now()]
    )
    for (const [action, subject] of role.permissions) {
      await pool.query(
        'INSERT IGNORE INTO role_permissions (role_id, action, subject) VALUES (?, ?, ?)',
        [role.id, action, subject]
      )
    }
  }
}

/**
 * 旧库兼容：users.role 单角色列 → 映射到 user_roles 后删除该列。
 * 新库没有该列时直接跳过，幂等。
 */
async function migrateLegacyRoleColumn(pool: mysql.Pool): Promise<void> {
  const [cols] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT 1 FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role'`
  )
  if (cols.length === 0) return
  await pool.query(
    'INSERT IGNORE INTO user_roles (user_id, role_id) SELECT u.id, r.id FROM users u JOIN roles r ON r.name = u.role'
  )
  await pool.query('ALTER TABLE users DROP COLUMN role')
}

export type Db = MySql2Database<typeof schema>

export interface DbHandle {
  db: Db
  close: () => Promise<void>
}

interface ParsedDatabaseUrl {
  dbName: string
  connection: mysql.ConnectionOptions
}

function parseDatabaseUrl(databaseUrl: string): ParsedDatabaseUrl {
  const url = new URL(databaseUrl)
  if (url.protocol !== 'mysql:') throw new Error('DATABASE_URL 须为 mysql:// 形式')
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ''))
  if (!/^[A-Za-z0-9_$]+$/.test(dbName)) {
    throw new Error(`DATABASE_URL 中的数据库名不合法: ${dbName}`)
  }
  return {
    dbName,
    connection: {
      host: url.hostname,
      port: url.port ? Number(url.port) : 3306,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      // MySQL 8 默认 caching_sha2_password；非 TLS 连接需允许向服务端取公钥
      allowPublicKeyRetrieval: true
    }
  }
}

/** 自动建库（utf8mb4）→ 建表与内置角色（幂等）→ 旧数据迁移 → 返回连接句柄 */
export async function createDb(databaseUrl: string): Promise<DbHandle> {
  const { dbName, connection } = parseDatabaseUrl(databaseUrl)

  const admin = await mysql.createConnection(connection)
  try {
    await admin.query(
      `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    )
  } finally {
    await admin.end()
  }

  const pool = mysql.createPool({
    ...connection,
    database: dbName,
    connectionLimit: 10,
    waitForConnections: true,
    charset: 'utf8mb4_unicode_ci'
  })
  for (const statement of DDL) {
    await pool.query(statement)
  }
  await ensureBuiltinRoles(pool)
  await migrateLegacyRoleColumn(pool)
  const db = drizzle(pool, { schema, mode: 'default' })
  return { db, close: () => pool.end() }
}
