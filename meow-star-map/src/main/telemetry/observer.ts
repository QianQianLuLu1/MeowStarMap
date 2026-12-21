import type { Logger } from '../logging/logger'
import { localDay, type TelemetryReporter } from './reporter'

/** 应用启动事件：启动当天的日活触发点 */
export const APP_LAUNCH_EVENT = 'app.launch'

/**
 * 日志事件 → 埋点动作白名单。只有这里登记过的事件会离开本机；
 * 其余日志无论级别如何都只落本地文件。
 */
const TELEMETRY_ROUTES: Record<string, (reporter: TelemetryReporter) => void> = {
  [APP_LAUNCH_EVENT]: (reporter) => {
    reporter.enqueueDailyActive()
  }
}

/** 观察者：订阅标准日志事件，命中白名单才交给上报队列 */
export function observeTelemetry(logger: Logger, reporter: TelemetryReporter): () => void {
  return logger.subscribe((entry) => {
    if (!entry.event) return
    TELEMETRY_ROUTES[entry.event]?.(reporter)
  })
}

export interface DailyRolloverOptions {
  now?: () => Date
  intervalMs?: number
  setIntervalImpl?: (handler: () => void, timeout: number) => unknown
  clearIntervalImpl?: (timer: unknown) => void
}

/**
 * 常驻跨天补报：托盘/后台服务让进程活过本地零点时，新的一天也要上报一次日活。
 * 每两小时比对本地自然日，避免直接算到下一个零点的定时器受休眠与改系统时间影响；
 * handledDays 防止系统时钟回拨再前进时对已处理日期重复入队。
 */
export function startDailyActiveRollover(
  reporter: Pick<TelemetryReporter, 'enqueueDailyActive'>,
  options: DailyRolloverOptions = {}
): () => void {
  const now = options.now ?? (() => new Date())
  const intervalMs = options.intervalMs ?? 2 * 60 * 60 * 1000
  const schedule =
    options.setIntervalImpl ?? ((handler: () => void, timeout: number) => setInterval(handler, timeout))
  const cancel =
    options.clearIntervalImpl ??
    ((timer: unknown) => clearInterval(timer as ReturnType<typeof setInterval>))
  let lastDay = localDay(now())
  const handledDays = new Set([lastDay])
  const timer = schedule(() => {
    const day = localDay(now())
    if (day === lastDay || handledDays.has(day)) return
    try {
      const accepted = reporter.enqueueDailyActive()
      if (accepted) {
        lastDay = day
        handledDays.add(day)
      }
    } catch {
      // 入队失败（如读取设置异常）保留 lastDay，下一个周期重试当天上报
    }
  }, intervalMs)
  if (typeof timer === 'object' && timer !== null && 'unref' in timer) {
    const handle = timer as { unref?: () => void }
    handle.unref?.()
  }
  return () => cancel(timer)
}
