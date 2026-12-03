export interface AppConfig {
  host: string
  port: number
  dbPath: string
  sessionTtlMs: number
  loginRateWindowMs: number
  loginRateMaxFailures: number
  isProduction: boolean
}

function positiveNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    host: env.HOST ?? '127.0.0.1',
    port: positiveNumber(env.PORT, 8787),
    dbPath: env.DB_PATH ?? './data/admin.db',
    sessionTtlMs: positiveNumber(env.SESSION_TTL_HOURS, 24) * 3_600_000,
    loginRateWindowMs: positiveNumber(env.LOGIN_RATE_WINDOW_SECONDS, 300) * 1000,
    loginRateMaxFailures: positiveNumber(env.LOGIN_RATE_MAX_FAILURES, 5),
    isProduction: env.NODE_ENV === 'production'
  }
}
