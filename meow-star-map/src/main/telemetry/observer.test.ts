import { describe, expect, it, vi } from 'vitest'
import { Logger } from '../logging/logger'
import { APP_LAUNCH_EVENT, observeTelemetry } from './observer'
import type { TelemetryReporter } from './reporter'

function fakeReporter() {
  return { enqueueDailyActive: vi.fn(() => true) } as unknown as TelemetryReporter
}

describe('埋点观察者', () => {
  it('只有白名单事件触发上报，其余日志不出本机', () => {
    const reporter = fakeReporter()
    const logger = new Logger()
    const unsubscribe = observeTelemetry(logger, reporter)

    logger.event('info', 'app', APP_LAUNCH_EVENT, '应用启动')
    logger.info('app', '普通日志')
    logger.event('info', 'app', 'other.event', '未登记事件')
    logger.event('info', 'app', APP_LAUNCH_EVENT, '再次启动')

    expect(reporter.enqueueDailyActive).toHaveBeenCalledTimes(2)

    unsubscribe()
    logger.event('info', 'app', APP_LAUNCH_EVENT, '退订后')
    expect(reporter.enqueueDailyActive).toHaveBeenCalledTimes(2)
  })
})
