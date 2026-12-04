import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/** 统一日志结构：时间、级别、模块、机器事件名、人读消息、结构化字段 */
export interface LogEntry {
  time: string
  level: LogLevel
  scope: string
  event?: string
  message: string
  data?: Record<string, unknown>
}

export type LogSubscriber = (entry: LogEntry) => void

export interface LogSink {
  write(entry: LogEntry): void
}

const LEVEL_WEIGHT: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 }

export interface LoggerOptions {
  sinks?: LogSink[]
  minLevel?: LogLevel
  now?: () => Date
}

/**
 * 主进程日志器：所有输出先归一成 LogEntry，再广播给 sink（落盘/控制台）与订阅者
 * （埋点观察者等）。sink/订阅者异常一律吞掉，日志不能反过来影响业务。
 */
export class Logger {
  private readonly sinks: LogSink[]
  private readonly subscribers = new Set<LogSubscriber>()
  private readonly minLevel: LogLevel
  private readonly now: () => Date

  constructor(options: LoggerOptions = {}) {
    this.sinks = options.sinks ?? []
    this.minLevel = options.minLevel ?? 'info'
    this.now = options.now ?? (() => new Date())
  }

  debug(scope: string, message: string, data?: Record<string, unknown>): void {
    this.log('debug', scope, message, data)
  }

  info(scope: string, message: string, data?: Record<string, unknown>): void {
    this.log('info', scope, message, data)
  }

  warn(scope: string, message: string, data?: Record<string, unknown>): void {
    this.log('warn', scope, message, data)
  }

  error(scope: string, message: string, data?: Record<string, unknown>): void {
    this.log('error', scope, message, data)
  }

  log(level: LogLevel, scope: string, message: string, data?: Record<string, unknown>): void {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[this.minLevel]) return
    this.emit({ time: this.now().toISOString(), level, scope, message, ...(data ? { data } : {}) })
  }

  /** 机器可读事件（event 名称稳定，埋点只认白名单里的事件） */
  event(
    level: LogLevel,
    scope: string,
    event: string,
    message: string,
    data?: Record<string, unknown>
  ): void {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[this.minLevel]) return
    this.emit({
      time: this.now().toISOString(),
      level,
      scope,
      event,
      message,
      ...(data ? { data } : {})
    })
  }

  subscribe(subscriber: LogSubscriber): () => void {
    this.subscribers.add(subscriber)
    return () => {
      this.subscribers.delete(subscriber)
    }
  }

  private emit(entry: LogEntry): void {
    for (const sink of this.sinks) {
      try {
        sink.write(entry)
      } catch {
        // 日志落盘失败不应影响主流程
      }
    }
    for (const subscriber of this.subscribers) {
      try {
        subscriber(entry)
      } catch {
        // 订阅者（埋点等）异常同样隔离
      }
    }
  }
}

/** 单行控制台输出：固定字段顺序，data 序列化成 JSON 尾缀 */
export class ConsoleSink implements LogSink {
  write(entry: LogEntry): void {
    const suffix = entry.data ? ` ${JSON.stringify(entry.data)}` : ''
    const event = entry.event ? ` ${entry.event}` : ''
    const line = `${entry.time} ${entry.level.toUpperCase().padEnd(5)} [${entry.scope}]${event} ${entry.message}${suffix}`
    if (entry.level === 'error') console.error(line)
    else if (entry.level === 'warn') console.warn(line)
    else console.log(line)
  }
}

/** JSON Lines 落盘：每行一个 LogEntry；超过上限保留一份 .1 轮转文件 */
export class JsonLineFileSink implements LogSink {
  private ready = false
  private size = 0

  constructor(
    private readonly filePath: string,
    private readonly maxBytes = 4 * 1024 * 1024
  ) {}

  write(entry: LogEntry): void {
    if (!this.ready) {
      mkdirSync(path.dirname(this.filePath), { recursive: true })
      this.size = existsSync(this.filePath) ? statSync(this.filePath).size : 0
      this.ready = true
    }
    const line = `${JSON.stringify(entry)}\n`
    const bytes = Buffer.byteLength(line)
    if (this.size + bytes > this.maxBytes) {
      const rotated = `${this.filePath}.1`
      rmSync(rotated, { force: true })
      if (existsSync(this.filePath)) renameSync(this.filePath, rotated)
      this.size = 0
    }
    appendFileSync(this.filePath, line)
    this.size += bytes
  }
}

export interface CreateLoggerOptions {
  minLevel?: LogLevel
  /** 测试或冒烟可关掉落盘，只走控制台与订阅者 */
  file?: boolean
  now?: () => Date
}

/** 主进程默认日志器：控制台 + `{userData}/logs/main.log`（JSON Lines） */
export function createAppLogger(
  userDataPath: string,
  options: CreateLoggerOptions = {}
): Logger {
  const sinks: LogSink[] = [new ConsoleSink()]
  if (options.file !== false) {
    sinks.push(new JsonLineFileSink(path.join(userDataPath, 'logs', 'main.log')))
  }
  return new Logger({ sinks, minLevel: options.minLevel, now: options.now })
}
