/**
 * 脱敏日志：只序列化白名单字段，调用方多传的键一律丢弃。
 * 禁止字段：路径、UID、码串、坐标、原始载荷、异常堆栈。
 */
const ALLOWED_FIELDS = [
  'event',
  'handler',
  'status',
  'code',
  'elapsedMs',
  'count',
  'formatVersion',
  'kind'
] as const

export interface LogFields {
  event: string
  handler?: string
  status?: string
  code?: string
  elapsedMs?: number
  count?: number
  formatVersion?: string | number
  kind?: string
}

export type LogSink = (level: 'info' | 'warn' | 'error', message: string) => void

export interface SafeLogger {
  info(fields: LogFields): void
  warn(fields: LogFields): void
  error(fields: LogFields): void
}

export function formatLogLine(fields: LogFields): string {
  const record: Record<string, string | number> = {}
  for (const key of ALLOWED_FIELDS) {
    const value = (fields as unknown as Record<string, unknown>)[key]
    if (value === undefined) continue
    if (typeof value === 'number') {
      if (Number.isFinite(value)) record[key] = Math.round(value)
    } else if (typeof value === 'string') {
      record[key] = value.slice(0, 120)
    }
  }
  return JSON.stringify(record)
}

export function createSafeLogger(sink: LogSink): SafeLogger {
  const emit =
    (level: 'info' | 'warn' | 'error') =>
    (fields: LogFields): void => {
      try {
        sink(level, formatLogLine(fields))
      } catch {
        /* 日志失败不影响主流程 */
      }
    }
  return { info: emit('info'), warn: emit('warn'), error: emit('error') }
}

export function measured<T>(
  logger: SafeLogger,
  handler: string,
  run: () => T,
  describe: (value: T) => Partial<LogFields>
): T {
  const started = Date.now()
  const value = run()
  try {
    const summary = describe(value)
    logger.info({
      event: 'handler',
      handler,
      elapsedMs: Date.now() - started,
      ...summary
    })
  } catch {
    /* ignore */
  }
  return value
}