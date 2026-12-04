import type { Logger } from '../logging/logger'
import type { TelemetryReporter } from './reporter'

/** 应用启动事件：日活上报的唯一触发点 */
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
