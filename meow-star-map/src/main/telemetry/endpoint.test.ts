import { describe, expect, it } from 'vitest'
import { TELEMETRY_ENDPOINT_DEFAULT } from '../../shared/telemetry/events'
import { resolveTelemetryEndpoint } from './endpoint'

describe('埋点端点解析', () => {
  it('运行时覆盖优先，并去掉首尾空白', () => {
    expect(resolveTelemetryEndpoint('  https://telemetry.example/e  ')).toBe(
      'https://telemetry.example/e'
    )
  })

  it('没有运行时覆盖时回落到默认端点', () => {
    expect(resolveTelemetryEndpoint('')).toBe(TELEMETRY_ENDPOINT_DEFAULT)
    expect(resolveTelemetryEndpoint('   ')).toBe(TELEMETRY_ENDPOINT_DEFAULT)
  })
})
