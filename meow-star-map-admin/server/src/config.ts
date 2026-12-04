export interface AppConfig {
  host: string
  port: number
  databaseUrl: string
  sessionTtlMs: number
  loginRateWindowMs: number
  loginRateMaxFailures: number
  /** 埋点上报共享令牌：配置后上报必须带 x-ingest-token，未配置时不鉴权（仅限内网/开发） */
  telemetryIngestToken?: string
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
    databaseUrl: env.DATABASE_URL ?? 'mysql://root@127.0.0.1:3306/meow_star_map_admin',
    sessionTtlMs: positiveNumber(env.SESSION_TTL_HOURS, 24) * 3_600_000,
    loginRateWindowMs: positiveNumber(env.LOGIN_RATE_WINDOW_SECONDS, 300) * 1000,
    loginRateMaxFailures: positiveNumber(env.LOGIN_RATE_MAX_FAILURES, 5),
    telemetryIngestToken: env.TELEMETRY_INGEST_TOKEN || undefined,
    isProduction: env.NODE_ENV === 'production'
  }
}
