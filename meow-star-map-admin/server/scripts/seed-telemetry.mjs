#!/usr/bin/env node
/**
 * 生成看板演示数据（本地开发/演示用，不参与正式统计）。
 *
 * 用法：
 *   node scripts/seed-telemetry.mjs                 # 近 30 天，设备量随时间缓升
 *   node scripts/seed-telemetry.mjs --days 90       # 近 90 天
 *   node scripts/seed-telemetry.mjs --clear         # 只清理 demo-* 设备的数据
 *   node scripts/seed-telemetry.mjs --days 7 --clear-after   # 播种后再清掉（自检用）
 *
 * 所有演示设备 id 以 `demo-` 开头，清理时按前缀删除，不会碰真实上报数据。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

const DAY_MS = 86_400_000
const CST_OFFSET_MS = 8 * 3_600_000
const DEMO_PREFIX = 'demo-'

function parseArgs(argv) {
  const args = { days: 30, clear: false, clearAfter: false, dryRun: false }
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i]
    if (item === '--days') args.days = Math.min(180, Math.max(1, Number(argv[++i] ?? '30')))
    else if (item === '--clear') args.clear = true
    else if (item === '--clear-after') args.clearAfter = true
    else if (item === '--dry-run') args.dryRun = true
  }
  return args
}

function loadEnv() {
  const file = path.resolve(process.cwd(), '.env.dev')
  if (!fs.existsSync(file)) return
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    if (!(key in process.env)) process.env[key] = trimmed.slice(eq + 1).trim()
  }
}

function dayString(offsetDays) {
  const now = new Date(Date.now() + CST_OFFSET_MS)
  const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return new Date(base - offsetDays * DAY_MS).toISOString().slice(0, 10)
}

/** 稳定的伪随机：同一天同种子 → 同一批数字，重复播种结果一致 */
function seeded(seed) {
  const hash = createHash('sha256').update(seed).digest()
  let cursor = 0
  return () => {
    if (cursor + 4 > hash.length) cursor = 0
    const value = hash.readUInt32BE(cursor) / 0xffffffff
    cursor += 4
    return value
  }
}

const args = parseArgs(process.argv.slice(2))
loadEnv()

if (!process.env.DATABASE_URL) {
  console.error('缺少 DATABASE_URL（可写在 server/.env.dev）')
  process.exit(1)
}

const mysql = (await import('mysql2/promise')).default
const url = new URL(process.env.DATABASE_URL)
const connection = await mysql.createConnection({
  host: url.hostname,
  port: url.port ? Number(url.port) : 3306,
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  database: decodeURIComponent(url.pathname.replace(/^\//, '')),
  allowPublicKeyRetrieval: true
})

async function clearDemo() {
  const [result] = await connection.execute(
    `DELETE FROM telemetry_events WHERE device_id LIKE '${DEMO_PREFIX}%'`
  )
  console.log(`已清理演示数据 ${result.affectedRows} 条`)
}

try {
  if (args.clear && !args.clearAfter) {
    await clearDemo()
    process.exit(0)
  }

  const today = dayString(0)
  const rows = []
  for (let offset = args.days - 1; offset >= 0; offset -= 1) {
    const day = dayString(offset)
    const rand = seeded(`meow-${day}`)
    // 日活随天数缓升，周末轻微回落；安装 2–8、卸载 0–4、异常 0–2，保证曲线有起伏
    const weekend = new Date(`${day}T00:00:00Z`).getUTCDay() % 6 === 0
    const dau = Math.round((18 + (args.days - offset) * 1.4) * (0.85 + rand() * 0.3) * (weekend ? 0.85 : 1))
    const installs = 2 + Math.round(rand() * 6)
    const uninstalls = Math.round(rand() * 4)
    const failures = rand() > 0.72 ? Math.round(rand() * 2) : 0

    for (let i = 0; i < dau; i += 1) {
      // 约七成设备在最新版 0.1.0，其余留在 0.0.9：让「最新版更新率」有真实感
      const version = i % 10 < 7 ? '0.1.0' : '0.0.9'
      rows.push([day, 'client_dau', 'client', `${DEMO_PREFIX}dev-${i}`, version, 'win32', '', null, Date.now()])
    }
    for (let i = 0; i < installs; i += 1) {
      rows.push([
        day, 'installer_install', 'installer', `${DEMO_PREFIX}dev-${i}`, '0.1.0', 'win32',
        `demo-install-${day}-${i}`, JSON.stringify({ mode: i % 3 === 0 ? 'upgrade' : 'install', version: '0.1.0' }), Date.now()
      ])
    }
    for (let i = 0; i < uninstalls; i += 1) {
      rows.push([
        day, 'installer_uninstall', 'installer', `${DEMO_PREFIX}dev-${i}`, '0.1.0', 'win32',
        `demo-uninstall-${day}-${i}`, JSON.stringify({ version: '0.1.0' }), Date.now()
      ])
    }
    for (let i = 0; i < failures; i += 1) {
      rows.push([
        day, 'installer_install_failed', 'installer', `${DEMO_PREFIX}dev-${i}`, '0.1.0', 'win32',
        `demo-failed-${day}-${i}`, JSON.stringify({ stage: 'extract', message: '解包安装文件失败' }), Date.now()
      ])
    }
  }

  if (args.dryRun) {
    console.log(`[dry-run] 将写入 ${rows.length} 条（${args.days} 天，${today} 结束）`)
  } else {
    await clearDemo()
    const CHUNK = 500
    for (let start = 0; start < rows.length; start += CHUNK) {
      const chunk = rows.slice(start, start + CHUNK)
      await connection.query(
        'INSERT IGNORE INTO telemetry_events (day, event, source, device_id, app_version, platform, dedupe_key, payload, received_at) VALUES ?',
        [chunk]
      )
    }
    console.log(`已写入 ${rows.length} 条演示数据（${args.days} 天，止于 ${today}）`)
  }

  if (args.clearAfter) await clearDemo()
} finally {
  await connection.end()
}
