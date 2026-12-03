import fs from 'node:fs'
import path from 'node:path'

/**
 * 零依赖环境文件加载：解析 KEY=VALUE（忽略注释与空行）。
 * 已存在的进程环境变量优先，不被文件覆盖。
 */
export function loadEnvFile(file = process.env.ENV_FILE ?? '.env.dev'): void {
  let raw: string
  try {
    raw = fs.readFileSync(path.resolve(process.cwd(), file), 'utf-8')
  } catch {
    return
  }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let value = trimmed.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (!(key in process.env)) process.env[key] = value
  }
}
