/**
 * 种子管理员（幂等）：存在同名用户则更新密码，否则创建；并确保拥有内置 admin 角色。
 * 凭据读取 ADMIN_USERNAME / ADMIN_PASSWORD 环境变量，缺省 admin / admin123（仅限本地）。
 *
 * 用法：npm run seed:admin
 */
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { hashPassword } from '../auth/password.js'
import { loadConfig } from '../config.js'
import { loadEnvFile } from '../env.js'
import { createDb } from './index.js'
import { BUILTIN_ROLE_IDS, userRoles, users } from './schema.js'

loadEnvFile()

const config = loadConfig()
const { db, close } = await createDb(config.databaseUrl)

const username = process.env.ADMIN_USERNAME ?? 'admin'
const password = process.env.ADMIN_PASSWORD ?? 'admin123'

if (password === 'admin123') {
  console.warn('[seed] 正在使用默认密码 admin123，生产环境请通过 ADMIN_PASSWORD 修改')
}

const passwordHash = await hashPassword(password)
const rows = await db.select().from(users).where(eq(users.username, username)).limit(1)
const existing = rows[0]

let userId: string
if (existing) {
  await db.update(users).set({ passwordHash }).where(eq(users.id, existing.id))
  userId = existing.id
  console.log(`[seed] 已重置管理员 ${username} 的密码`)
} else {
  userId = randomUUID()
  await db
    .insert(users)
    .values({ id: userId, username, passwordHash, createdAt: Date.now() })
  console.log(`[seed] 已创建管理员 ${username}`)
}

await db
  .insert(userRoles)
  .values({ userId, roleId: BUILTIN_ROLE_IDS.admin })
  .onDuplicateKeyUpdate({ set: { roleId: BUILTIN_ROLE_IDS.admin } })
console.log('[seed] 已确保账号拥有 admin 角色')

await close()
