/**
 * 种子管理员（幂等）：存在同名用户则更新密码与角色，否则创建。
 * 凭据读取 ADMIN_USERNAME / ADMIN_PASSWORD 环境变量，缺省 admin / admin123（仅限本地）。
 *
 * 用法：npm run seed:admin
 */
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { hashPassword } from '../auth/password.js'
import { loadConfig } from '../config.js'
import { createDb } from './index.js'
import { users } from './schema.js'

const config = loadConfig()
const { db, sqlite } = createDb(config.dbPath)

const username = process.env.ADMIN_USERNAME ?? 'admin'
const password = process.env.ADMIN_PASSWORD ?? 'admin123'

if (password === 'admin123') {
  console.warn('[seed] 正在使用默认密码 admin123，生产环境请通过 ADMIN_PASSWORD 修改')
}

const passwordHash = await hashPassword(password)
const existing = db.select().from(users).where(eq(users.username, username)).get()

if (existing) {
  db.update(users).set({ passwordHash, role: 'admin' }).where(eq(users.id, existing.id)).run()
  console.log(`[seed] 已重置管理员 ${username} 的密码（角色 admin）`)
} else {
  db.insert(users)
    .values({ id: randomUUID(), username, passwordHash, role: 'admin', createdAt: Date.now() })
    .run()
  console.log(`[seed] 已创建管理员 ${username}`)
}

sqlite.close()
