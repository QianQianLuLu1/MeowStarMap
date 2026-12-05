import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq, sql } from 'drizzle-orm'
import { buildApp } from '../app.js'
import { telemetryEvents } from '../db/schema.js'
import { telemetryDay } from '../metrics/day.js'
import { TelemetryIngestQueue } from '../telemetry/ingest-queue.js'
import { createTestHarness, loginAs, type TestHarness } from '../testing/harness.js'

let h: TestHarness

beforeAll(async () => {
  h = await createTestHarness()
})

afterAll(async () => {
  await h.close()
})

const INGEST = '/api/v1/telemetry/events'
const OVERVIEW = '/api/admin/metrics/overview'

function dauPayload(deviceId: string, occurredAt?: string, appVersion = '0.1.0') {
  return {
    event: 'client_dau',
    source: 'client',
    deviceId,
    appVersion,
    platform: 'win32',
    dedupeKey: '',
    ...(occurredAt ? { occurredAt } : {})
  }
}

function installerPayload(event: string, deviceId: string, dedupeKey: string, extra = {}) {
  return {
    event,
    source: 'installer',
    deviceId,
    appVersion: '0.1.0',
    platform: 'win32',
    dedupeKey,
    ...extra
  }
}

async function countEvents(event: string, deviceId: string): Promise<number> {
  const [row] = await h.db
    .select({ n: sql<number>`COUNT(*)` })
    .from(telemetryEvents)
    .where(and(eq(telemetryEvents.event, event), eq(telemetryEvents.deviceId, deviceId)))
  return Number(row?.n ?? 0)
}

async function clearTelemetry(): Promise<void> {
  await h.db.execute(sql`DELETE FROM telemetry_events`)
}

async function ingest(body: Record<string, unknown>): Promise<void> {
  const res = await h.app.inject({ method: 'POST', url: INGEST, payload: body })
  // 202 只代表入队成功；断言数据前必须等队列落库
  expect(res.statusCode).toBe(202)
  expect(res.json().accepted).toBe(true)
  await h.flushTelemetry()
}

describe('埋点上报 POST /api/v1/telemetry/events', () => {
  it('上报入队 202，落库为当天业务日', async () => {
    const device = 'device-dau-aaaaaaaa'
    await ingest(dauPayload(device))

    const [row] = await h.db
      .select({ day: telemetryEvents.day })
      .from(telemetryEvents)
      .where(and(eq(telemetryEvents.event, 'client_dau'), eq(telemetryEvents.deviceId, device)))
    expect(row?.day).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(await countEvents('client_dau', device)).toBe(1)
  })

  it('同设备同日重复日活只计一次（唯一键去重）', async () => {
    const device = 'device-dau-aaaaaaaa'
    await ingest(dauPayload(device))
    await ingest(dauPayload(device))
    expect(await countEvents('client_dau', device)).toBe(1)
  })

  it('安装事件每次独立计数；同幂等键重放被去重', async () => {
    const device = 'a1b2c3d4e5f6a1b2'
    await ingest(
      installerPayload('installer_install', device, 'key-install-0001', {
        payload: { mode: 'install' }
      })
    )
    // 同一台机器同一天再装一次（覆盖升级）——不同幂等键，必须各自计数
    await ingest(
      installerPayload('installer_install', device, 'key-install-0002', {
        payload: { mode: 'upgrade' }
      })
    )
    // 重放同一条（网络重试）不重复计数
    await ingest(installerPayload('installer_install', device, 'key-install-0001'))

    expect(await countEvents('installer_install', device)).toBe(2)
  })

  it('卸载与安装独立计数', async () => {
    const device = 'b2c3d4e5f6a1b2c3'
    const events = ['installer_uninstall', 'installer_install'] as const
    for (const [index, event] of events.entries()) {
      await ingest(installerPayload(event, device, `key-mixed-000${index}`))
    }
    expect(await countEvents('installer_uninstall', device)).toBe(1)
    expect(await countEvents('installer_install', device)).toBe(1)
  })

  it('schema 违约 400 并指出字段', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: INGEST,
      payload: { ...dauPayload('device-dau-bbbbbbbb'), source: 'installer' }
    })
    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe('VALIDATION')
    expect(body.error.details.some((d: { path: string }) => d.path === 'source')).toBe(true)
  })

  it('超大上报体被 413 拒绝，不进队列', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: INGEST,
      payload: {
        ...dauPayload('device-big-bbbbbbbb'),
        payload: { blob: 'x'.repeat(16 * 1024) }
      }
    })
    expect(res.statusCode).toBe(413)
  })

  it('队列满时回 429，不把压力转给数据库', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const queue = new TelemetryIngestQueue(async () => {
      await gate
    }, { capacity: 1, batchSize: 1 })
    const app = await buildApp({ config: h.config, db: h.db, telemetryQueue: queue })
    await app.ready()
    try {
      const send = (device: string) =>
        app.inject({ method: 'POST', url: INGEST, payload: dauPayload(device) })
      // 第一条被 worker 取走并阻塞；第二条占住容量；第三条必须被拒
      expect((await send('device-queue-aaa')).statusCode).toBe(202)
      expect((await send('device-queue-bbb')).statusCode).toBe(202)
      const rejected = await send('device-queue-ccc')
      expect(rejected.statusCode).toBe(429)
      expect(rejected.json().accepted).toBe(false)
      expect(queue.droppedCount).toBe(1)
    } finally {
      release()
      await app.close()
    }
  })
})

describe('业务日切分（UTC+8）', () => {
  it('UTC 16:30 归入次日（北京时间 00:30）', () => {
    expect(telemetryDay('2026-12-03T16:30:00.000Z', Date.now())).toBe('2026-12-04')
  })

  it('UTC 15:59 仍属当日', () => {
    expect(telemetryDay('2026-12-03T15:59:59.000Z', Date.now())).toBe('2026-12-03')
  })

  it('非法时刻回落服务器当前时间', () => {
    const now = Date.UTC(2026, 11, 4, 2, 0, 0)
    expect(telemetryDay('not-a-date', now)).toBe('2026-12-04')
  })
})

describe('大屏 GET /api/admin/metrics/overview', () => {
  it('未登录 401', async () => {
    const res = await h.app.inject({ method: 'GET', url: OVERVIEW })
    expect(res.statusCode).toBe(401)
  })

  it('operator（只读看板）与 admin 均可访问', async () => {
    for (const credentials of [h.credentials.operator, h.credentials.admin]) {
      const cookie = await loginAs(h.app, credentials)
      const res = await h.app.inject({ method: 'GET', url: OVERVIEW, headers: { cookie } })
      expect(res.statusCode).toBe(200)
      expect(res.json().range.days).toBe(7)
    }
  })

  it('近七日趋势、今日块、窗口汇总与三个比率', async () => {
    await clearTelemetry()
    const today = telemetryDay(undefined, Date.now())
    const now = new Date().toISOString()
    const yesterday = new Date(Date.now() - 86_400_000).toISOString()

    // 今日：三台设备，其中两台在最新版 0.1.0
    await ingest(dauPayload('device-m-1', now, '0.1.0'))
    await ingest(dauPayload('device-m-2', now, '0.0.9'))
    await ingest(dauPayload('device-m-3', now, '0.1.0'))
    // 昨天：设备 1 还在旧版；跨版本必须只算一台设备
    await ingest(dauPayload('device-m-1', yesterday, '0.0.9'))

    // 安装：今日 2 次、昨日 1 次；卸载 1 次；异常 1 次
    await ingest(installerPayload('installer_install', 'device-m-2', 'key-ov-install-0001'))
    await ingest(installerPayload('installer_install', 'device-m-2', 'key-ov-install-0002'))
    await ingest(
      installerPayload('installer_install', 'device-m-2', 'key-ov-install-0003', {
        occurredAt: yesterday
      })
    )
    await ingest(installerPayload('installer_uninstall', 'device-m-2', 'key-ov-uninstall-0001'))
    await ingest(installerPayload('installer_install_failed', 'device-m-2', 'key-ov-failed-0001'))

    const cookie = await loginAs(h.app, h.credentials.operator)
    const res = await h.app.inject({ method: 'GET', url: OVERVIEW, headers: { cookie } })
    expect(res.statusCode).toBe(200)
    const body = res.json()

    // 近七日趋势：7 个点、升序、空白天补 0
    expect(body.range.days).toBe(7)
    expect(body.series).toHaveLength(7)
    expect(body.series.at(-1)).toEqual({ day: today, dau: 3 })
    expect(body.series.at(-2)).toEqual({
      day: telemetryDay(yesterday, Date.now()),
      dau: 1
    })
    expect(body.series[0]).toEqual({ day: expect.any(String), dau: 0 })

    // 今日实时块
    expect(body.today).toMatchObject({
      day: today,
      dau: 3,
      installs: 2,
      uninstalls: 1,
      failures: 1,
      netInstalls: 1
    })

    // 近七日汇总 + 比率
    expect(body.window).toMatchObject({
      installs: 3,
      uninstalls: 1,
      failures: 1,
      netInstalls: 2,
      uniqueDevices: 3,
      latestVersion: '0.1.0',
      latestVersionDevices: 2,
      latestVersionRate: 0.6667,
      uninstallRate: 0.3333,
      installFailureRate: 0.25
    })
    expect(Number.isNaN(Date.parse(body.asOf))).toBe(false)
  })

  it('实时语义：新事件立即反映到今日与趋势，无缓存', async () => {
    const cookie = await loginAs(h.app, h.credentials.operator)
    const before = (
      await h.app.inject({ method: 'GET', url: OVERVIEW, headers: { cookie } })
    ).json() as { today: { dau: number }; window: { installs: number } }

    await ingest(dauPayload('device-m-live', new Date().toISOString()))
    await ingest(installerPayload('installer_install', 'device-m-live', 'key-ov-live-0001'))

    const after = (
      await h.app.inject({ method: 'GET', url: OVERVIEW, headers: { cookie } })
    ).json() as {
      today: { dau: number }
      window: { installs: number; uniqueDevices: number }
      series: Array<{ dau: number }>
    }

    expect(after.today.dau).toBe(before.today.dau + 1)
    expect(after.window.installs).toBe(before.window.installs + 1)
    expect(after.series.at(-1)!.dau).toBe(after.today.dau)
  })

  it('没有数据时三个比率都是 0，不出现 NaN', async () => {
    await clearTelemetry()
    const cookie = await loginAs(h.app, h.credentials.admin)
    const res = await h.app.inject({ method: 'GET', url: OVERVIEW, headers: { cookie } })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.window).toMatchObject({
      installs: 0,
      uninstalls: 0,
      failures: 0,
      netInstalls: 0,
      uniqueDevices: 0,
      latestVersion: '',
      latestVersionDevices: 0,
      latestVersionRate: 0,
      uninstallRate: 0,
      installFailureRate: 0
    })
    expect(body.series.every((point: { dau: number }) => point.dau === 0)).toBe(true)
  })

  it('设备都没上报版本时更新率为 0，而不是全员「最新版」', async () => {
    await clearTelemetry()
    const cookie = await loginAs(h.app, h.credentials.operator)
    await ingest(dauPayload('device-nover-1', new Date().toISOString(), ''))
    await ingest(dauPayload('device-nover-2', new Date().toISOString(), ''))
    const res = await h.app.inject({ method: 'GET', url: OVERVIEW, headers: { cookie } })
    expect(res.statusCode).toBe(200)
    expect(res.json().window).toMatchObject({
      uniqueDevices: 2,
      latestVersion: '',
      latestVersionDevices: 0,
      latestVersionRate: 0
    })
  })

  it('区间可参数化：days=30 返回 30 个点，超出上限被 clamp 到 180', async () => {
    const cookie = await loginAs(h.app, h.credentials.operator)
    const thirty = await h.app.inject({
      method: 'GET',
      url: `${OVERVIEW}?days=30`,
      headers: { cookie }
    })
    expect(thirty.statusCode).toBe(200)
    expect(thirty.json().range.days).toBe(30)
    expect(thirty.json().series).toHaveLength(30)

    const huge = await h.app.inject({
      method: 'GET',
      url: `${OVERVIEW}?days=9999`,
      headers: { cookie }
    })
    expect(huge.statusCode).toBe(200)
    expect(huge.json().range.days).toBe(180)
    expect(huge.json().series).toHaveLength(180)
  })

  it('区间可参数化：自定义起止日按给定区间统计', async () => {
    await clearTelemetry()
    const cookie = await loginAs(h.app, h.credentials.operator)
    const today = telemetryDay(undefined, Date.now())
    const threeDaysAgo = telemetryDay(new Date(Date.now() - 3 * 86_400_000).toISOString(), Date.now())

    await ingest(dauPayload('device-range-1', new Date().toISOString()))
    await ingest(
      dauPayload(
        'device-range-2',
        new Date(Date.now() - 3 * 86_400_000).toISOString()
      )
    )

    const res = await h.app.inject({
      method: 'GET',
      url: `${OVERVIEW}?from=${threeDaysAgo}&to=${today}`,
      headers: { cookie }
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.range).toEqual({ from: threeDaysAgo, to: today, days: 4 })
    expect(body.series).toHaveLength(4)
    expect(body.series.at(-1)).toEqual({ day: today, dau: 1 })
    expect(body.series[0]).toEqual({ day: threeDaysAgo, dau: 1 })
    expect(body.window.uniqueDevices).toBe(2)
  })

  it('非法区间返回 400', async () => {
    const cookie = await loginAs(h.app, h.credentials.admin)
    const reversed = await h.app.inject({
      method: 'GET',
      url: `${OVERVIEW}?from=2026-12-05&to=2026-12-01`,
      headers: { cookie }
    })
    expect(reversed.statusCode).toBe(400)
    expect(reversed.json().error.code).toBe('VALIDATION')

    const tooLong = await h.app.inject({
      method: 'GET',
      url: `${OVERVIEW}?from=2025-01-01&to=2026-12-01`,
      headers: { cookie }
    })
    expect(tooLong.statusCode).toBe(400)

    const badShape = await h.app.inject({
      method: 'GET',
      url: `${OVERVIEW}?from=2026/12/01`,
      headers: { cookie }
    })
    expect(badShape.statusCode).toBe(400)
  })
})
