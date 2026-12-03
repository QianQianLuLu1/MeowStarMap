/**
 * 测试装配：内存库 + 预置 admin/operator 两角色 + Fastify 实例。
 */
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../app.js'
import { hashPassword } from '../auth/password.js'
import { loadConfig, type AppConfig } from '../config.js'
import { createDb, type Db } from '../db/index.js'
import { users } from '../db/schema.js'

export interface TestHarness {
  app: FastifyInstance
  db: Db
  config: AppConfig
  credentials: {
    admin: { username: string; password: string }
    operator: { username: string; password: string }
  }
  close: () => Promise<void>
}

export async function createTestHarness(): Promise<TestHarness> {
  const config = loadConfig({ NODE_ENV: 'test' } as NodeJS.ProcessEnv)
  const { db, sqlite } = createDb(':memory:')

  const adminPassword = 'admin-pass-123'
  const operatorPassword = 'operator-pass-123'
  const now = Date.now()
  db.insert(users)
    .values([
      {
        id: 'u-admin',
        username: 'admin',
        passwordHash: await hashPassword(adminPassword),
        role: 'admin',
        createdAt: now
      },
      {
        id: 'u-operator',
        username: 'operator',
        passwordHash: await hashPassword(operatorPassword),
        role: 'operator',
        createdAt: now
      }
    ])
    .run()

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
    close: async () => {
      await app.close()
      sqlite.close()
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
