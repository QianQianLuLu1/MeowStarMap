/**
 * 测试装配：MySQL 测试库 + 内置角色（createDb 自举）+ 预置 admin/operator 用户。
 * 测试库取 TEST_DATABASE_URL；否则在 DATABASE_URL 的库名后追加 _test_<worker>，
 * 每个 vitest worker 独立一库，避免并行测试文件互相清库。
 */
import type { FastifyInstance } from 'fastify'
import { sql } from 'drizzle-orm'
import { buildApp } from '../app.js'
import { hashPassword } from '../auth/password.js'
import { loadConfig, type AppConfig } from '../config.js'
import { createDb, type Db, type DbHandle } from '../db/index.js'
import { BUILTIN_ROLE_IDS, userRoles, users } from '../db/schema.js'
import { loadEnvFile } from '../env.js'

export interface TestHarness {
  app: FastifyInstance
  db: Db
  config: AppConfig
  credentials: {
    admin: { username: string; password: string }
    operator: { username: string; password: string }
  }
  /** 等埋点队列落库完成（路由 202 只代表已入队） */
  flushTelemetry: () => Promise<void>
  close: () => Promise<void>
}

function resolveTestDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL
  const base = process.env.DATABASE_URL ?? 'mysql://root@127.0.0.1:3306/meow_star_map_admin'
  const url = new URL(base)
  const worker = process.env.VITEST_POOL_ID ?? process.env.VITEST_WORKER_ID ?? '0'
  url.pathname = `${url.pathname.replace(/\/$/, '')}_test_${worker}`
  return url.toString()
}

/** 清空业务数据；内置角色与角色权限保留（由 createDb 自举） */
async function clearTables(db: Db): Promise<void> {
  await db.execute(sql`DELETE FROM user_roles`)
  await db.execute(sql`DELETE FROM roles WHERE builtin = 0`)
  await db.execute(sql`DELETE FROM sessions`)
  await db.execute(sql`DELETE FROM reports`)
  await db.execute(sql`DELETE FROM telemetry_events`)
  await db.execute(sql`DELETE FROM users`)
}

/** 打开（并清空）当前 worker 专属测试库 */
export async function openTestDb(): Promise<DbHandle> {
  loadEnvFile()
  const handle = await createDb(resolveTestDatabaseUrl())
  await clearTables(handle.db)
  return handle
}

export async function createTestHarness(): Promise<TestHarness> {
  loadEnvFile()
  const config = loadConfig({ NODE_ENV: 'test' } as NodeJS.ProcessEnv)
  const { db, close } = await openTestDb()

  const adminPassword = 'admin-pass-123'
  const operatorPassword = 'operator-pass-123'
  const now = Date.now()
  await db.insert(users).values([
    {
      id: 'u-admin',
      username: 'admin',
      passwordHash: await hashPassword(adminPassword),
      createdAt: now
    },
    {
      id: 'u-operator',
      username: 'operator',
      passwordHash: await hashPassword(operatorPassword),
      createdAt: now
    }
  ])
  await db.insert(userRoles).values([
    { userId: 'u-admin', roleId: BUILTIN_ROLE_IDS.admin },
    { userId: 'u-operator', roleId: BUILTIN_ROLE_IDS.operator }
  ])

  const app = await buildApp({ config, db })
  await app.ready()

  return {
    app,
    db,
    config,
    credentials: {
      admin: { username: 'admin', password: adminPassword },
      operator: { username: 'operator', password: operatorPassword }
    },
    flushTelemetry: () => app.telemetryQueue.whenIdle(),
    close: async () => {
      await app.close()
      await close()
    }
  }
}

/** 登录并返回可复用的 cookie 头 */
export async function loginAs(
  app: FastifyInstance,
  credentials: { username: string; password: string }
): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/login',
    payload: credentials
  })
  if (res.statusCode !== 200) {
    throw new Error(`登录失败: ${res.statusCode} ${res.body}`)
  }
  const setCookie = res.headers['set-cookie']
  const raw = Array.isArray(setCookie) ? setCookie[0]! : setCookie!
  return raw.split(';')[0]!
}
