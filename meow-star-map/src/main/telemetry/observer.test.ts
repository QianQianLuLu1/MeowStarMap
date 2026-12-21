import { describe, expect, it, vi } from 'vitest'
import { Logger } from '../logging/logger'
import { APP_LAUNCH_EVENT, observeTelemetry, startDailyActiveRollover } from './observer'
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

  it('常驻跨过本地自然日后补报新一天日活，同一天不重复触发', () => {
    const reporter = fakeReporter()
    let current = new Date(2026, 11, 4, 23, 59)
    let tick: (() => void) | null = null
    const timer = { unref: vi.fn() }
    const setIntervalImpl = vi.fn((handler: () => void) => {
      tick = handler
      return timer
    })
    const clearIntervalImpl = vi.fn()
    const stop = startDailyActiveRollover(reporter, {
      now: () => current,
      setIntervalImpl,
      clearIntervalImpl
    })

    expect(setIntervalImpl).toHaveBeenCalledWith(expect.any(Function), 7_200_000)
    tick!()
    expect(reporter.enqueueDailyActive).not.toHaveBeenCalled()

    current = new Date(2026, 11, 5, 0, 0)
    tick!()
    expect(reporter.enqueueDailyActive).toHaveBeenCalledTimes(1)
    tick!()
    expect(reporter.enqueueDailyActive).toHaveBeenCalledTimes(1)

    stop()
    expect(clearIntervalImpl).toHaveBeenCalledWith(timer)
  })

  it('系统时钟回拨再前进不会对已处理的日期重复入队', () => {
    const reporter = fakeReporter()
    let current = new Date(2026, 11, 4, 23, 59)
    let tick: (() => void) | null = null
    const setIntervalImpl = vi.fn((handler: () => void) => {
      tick = handler
      return { unref: vi.fn() }
    })
    startDailyActiveRollover(reporter, {
      now: () => current,
      setIntervalImpl,
      clearIntervalImpl: vi.fn()
    })

    current = new Date(2026, 11, 5, 0, 0)
    tick!()
    expect(reporter.enqueueDailyActive).toHaveBeenCalledTimes(1)

    current = new Date(2026, 11, 4, 23, 59)
    tick!()
    current = new Date(2026, 11, 5, 0, 0)
    tick!()
    expect(reporter.enqueueDailyActive).toHaveBeenCalledTimes(1)
  })

  it('入队抛错时吞掉异常并在下个周期重试当天上报', () => {
    const enqueue = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('settings read failed')
      })
      .mockReturnValue(true)
    const reporter = { enqueueDailyActive: enqueue } as unknown as TelemetryReporter
    let current = new Date(2026, 11, 4, 23, 59)
    let tick: (() => void) | null = null
    const setIntervalImpl = vi.fn((handler: () => void) => {
      tick = handler
      return { unref: vi.fn() }
    })
    startDailyActiveRollover(reporter, {
      now: () => current,
      setIntervalImpl,
      clearIntervalImpl: vi.fn()
    })

    current = new Date(2026, 11, 5, 0, 0)
    expect(() => tick!()).not.toThrow()
    expect(enqueue).toHaveBeenCalledTimes(1)

    tick!()
    expect(enqueue).toHaveBeenCalledTimes(2)
    tick!()
    expect(enqueue).toHaveBeenCalledTimes(2)
  })
})
