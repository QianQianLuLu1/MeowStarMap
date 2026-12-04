import { describe, expect, it } from 'vitest'
import {
  METRICS_DEFAULT_DAYS,
  METRICS_MAX_DAYS,
  metricsRangeQuerySchema,
  telemetryEventSchema
} from './telemetry.js'

const dau = {
  event: 'client_dau',
  source: 'client',
  deviceId: 'device-abcdef-123456',
  appVersion: '0.1.0',
  platform: 'win32',
  dedupeKey: ''
}

const install = {
  event: 'installer_install',
  source: 'installer',
  deviceId: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4',
  appVersion: '0.1.0',
  platform: 'win32',
  dedupeKey: '9f8e7d6c5b4a3210'
}

describe('埋点契约', () => {
  it('日活事件：dedupeKey 留空合法', () => {
    const parsed = telemetryEventSchema.parse(dau)
    expect(parsed.event).toBe('client_dau')
    expect(parsed.payload).toEqual({})
  })

  it('安装事件：必须带唯一幂等键', () => {
    expect(telemetryEventSchema.parse(install).dedupeKey).toBe(install.dedupeKey)
    expect(() => telemetryEventSchema.parse({ ...install, dedupeKey: '' })).toThrow()
    expect(() => telemetryEventSchema.parse({ ...install, dedupeKey: 'short' })).toThrow()
  })

  it('日活事件不允许带幂等键（保证同日只计一次）', () => {
    expect(() => telemetryEventSchema.parse({ ...dau, dedupeKey: 'abc12345' })).toThrow()
  })

  it('事件与上报方必须匹配', () => {
    expect(() => telemetryEventSchema.parse({ ...install, source: 'client' })).toThrow()
    expect(() => telemetryEventSchema.parse({ ...dau, source: 'installer' })).toThrow()
  })

  it('安装异常携带失败阶段与原文', () => {
    const parsed = telemetryEventSchema.parse({
      ...install,
      event: 'installer_install_failed',
      payload: { stage: 'extract', message: '解包安装文件失败' }
    })
    expect(parsed.payload).toMatchObject({ stage: 'extract' })
  })

  it('拒绝未知字段与非法设备标识', () => {
    expect(() => telemetryEventSchema.parse({ ...dau, extra: true })).toThrow()
    expect(() => telemetryEventSchema.parse({ ...dau, deviceId: 'bad device!' })).toThrow()
    expect(() => telemetryEventSchema.parse({ ...dau, deviceId: 'short' })).toThrow()
  })

  it('区间参数：默认近七日，支持天数与自定义起止日', () => {
    expect(METRICS_DEFAULT_DAYS).toBe(7)
    expect(METRICS_MAX_DAYS).toBe(180)
    expect(metricsRangeQuerySchema.parse({}).days).toBe(7)
    expect(metricsRangeQuerySchema.parse({ days: '30' }).days).toBe(30)
    expect(metricsRangeQuerySchema.parse({ days: 'abc' }).days).toBe(7)
    expect(
      metricsRangeQuerySchema.parse({ from: '2026-11-01', to: '2026-11-30' })
    ).toMatchObject({ from: '2026-11-01', to: '2026-11-30' })
    expect(() => metricsRangeQuerySchema.parse({ from: '2026/11/01' })).toThrow()
  })
})
