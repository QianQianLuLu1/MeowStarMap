import { describe, expect, it, vi } from 'vitest'
import type { SettingsRepository } from '../database/repositories/settings-repository'
import { localDay, TelemetryReporter } from './reporter'

class FakeSettings {
  private readonly map = new Map<string, unknown>()

  readonly writes: Array<[string, unknown]> = []

  get<T>(key: string, fallback: T): T {
    return this.map.has(key) ? (this.map.get(key) as T) : fallback
  }

  async set(key: string, value: unknown): Promise<void> {
    this.map.set(key, value)
    this.writes.push([key, value])
  }
}

interface Captured {
  url: string
  body: Record<string, unknown>
  headers: Record<string, string>
}

function makeFetch(
  handler: (call: Captured, index: number) => Response | Promise<Response> = () =>
    new Response('{}', { status: 201 })
) {
  const calls: Captured[] = []
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    const call: Captured = {
      url,
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      headers: (init?.headers ?? {}) as Record<string, string>
    }
    calls.push(call)
    return handler(call, calls.length - 1)
  })
  return { fetchImpl, calls }
}

function createReporter(
  overrides: {
    settings?: FakeSettings
    fetchImpl?: ReturnType<typeof makeFetch>['fetchImpl']
    now?: () => Date
  } = {}
) {
  const settings = overrides.settings ?? new FakeSettings()
  const reporter = new TelemetryReporter({
    endpoint: 'http://127.0.0.1:8787/api/v1/telemetry/events',
    appVersion: '0.1.0',
    platform: 'win32',
    settings: settings as unknown as SettingsRepository,
    fetchImpl: overrides.fetchImpl,
    now: overrides.now ?? (() => new Date('2026-12-04T13:30:00.000Z'))
  })
  return { reporter, settings }
}

describe('客户端日活上报', () => {
  it('首次上报：载荷口径正确，并记录当日标记与设备标识', async () => {
    const { fetchImpl, calls } = makeFetch()
    const { reporter, settings } = createReporter({ fetchImpl })

    await expect(reporter.reportDailyActive()).resolves.toBe('sent')

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('http://127.0.0.1:8787/api/v1/telemetry/events')
    expect(calls[0]!.body).toMatchObject({
      event: 'client_dau',
      source: 'client',
      appVersion: '0.1.0',
      platform: 'win32',
      dedupeKey: '',
      occurredAt: '2026-12-04T13:30:00.000Z'
    })
    expect(String(calls[0]!.body['deviceId'])).toMatch(/^[A-Za-z0-9_.:-]{8,64}$/)
    expect(calls[0]!.headers['content-type']).toBe('application/json')
    expect(calls[0]!.headers['x-ingest-token']).toBeUndefined()

    expect(settings.writes.map(([key]) => key)).toEqual([
      'telemetry.device_id',
      'telemetry.last_dau_day'
    ])
    expect(settings.get('telemetry.last_dau_day', '')).toBe('2026-12-04')
  })

  it('同一天重启不再上报', async () => {
    const { fetchImpl, calls } = makeFetch()
    const { reporter } = createReporter({ fetchImpl })

    await reporter.reportDailyActive()
    await expect(reporter.reportDailyActive()).resolves.toBe('skipped')
    expect(calls).toHaveLength(1)
  })

  it('跨天后再次上报，且复用存储的设备标识', async () => {
    const settings = new FakeSettings()
    const day1 = makeFetch()
    const first = createReporter({
      settings,
      fetchImpl: day1.fetchImpl,
      now: () => new Date('2026-12-04T01:00:00.000Z')
    })
    await first.reporter.reportDailyActive()

    const day2 = makeFetch()
    // 模拟次日重启：新实例、共享同一份设置
    const second = createReporter({
      settings,
      fetchImpl: day2.fetchImpl,
      now: () => new Date('2026-12-05T01:00:00.000Z')
    })
    await expect(second.reporter.reportDailyActive()).resolves.toBe('sent')

    expect(day2.calls).toHaveLength(1)
    expect(day2.calls[0]!.body['deviceId']).toBe(day1.calls[0]!.body['deviceId'])
    expect(settings.get('telemetry.last_dau_day', '')).toBe('2026-12-05')
  })

  it('上报失败不写当日标记，下次启动会重试', async () => {
    const failed = makeFetch(() => new Response('boom', { status: 500 }))
    const { reporter, settings } = createReporter({ fetchImpl: failed.fetchImpl })

    await expect(reporter.reportDailyActive()).resolves.toBe('failed')
    expect(settings.get('telemetry.last_dau_day', '')).toBe('')

    await expect(reporter.reportDailyActive()).resolves.toBe('failed')
    expect(failed.calls).toHaveLength(2)
  })

  it('网络异常被吞掉，不抛给启动流程', async () => {
    const throwing = makeFetch(() => {
      throw new Error('ECONNREFUSED')
    })
    const { reporter } = createReporter({ fetchImpl: throwing.fetchImpl })
    await expect(reporter.reportDailyActive()).resolves.toBe('failed')
  })

  it('观察者入口同一天只入队一次，排空后只发送一条', async () => {
    const { fetchImpl, calls } = makeFetch()
    const { reporter } = createReporter({ fetchImpl })

    expect(reporter.enqueueDailyActive()).toBe(true)
    expect(reporter.enqueueDailyActive()).toBe(false)
    await reporter.whenIdle()

    expect(calls).toHaveLength(1)
    expect(calls[0]!.body['event']).toBe('client_dau')
  })

  it('本地自然日按用户时区补零', () => {
    expect(localDay(new Date(2026, 0, 5))).toBe('2026-01-05')
    expect(localDay(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31')
  })
})
