import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { paginationSchema, reportPayloadSchema } from './report.js'

const validReport = {
  deviceId: 'device-abcdef-123456',
  appVersion: '2.5.7',
  platform: 'win32' as const,
  kind: 'crash' as const,
  payload: { message: 'boom', stack: 'at x' }
}

describe('reportPayloadSchema', () => {
  it('合法上报体解析通过并保留 payload', () => {
    const parsed = reportPayloadSchema.parse(validReport)
    expect(parsed.deviceId).toBe(validReport.deviceId)
    expect(parsed.payload).toEqual(validReport.payload)
  })

  it('payload 缺省为空对象', () => {
    const withoutPayload = { ...validReport }
    delete (withoutPayload as { payload?: unknown }).payload
    const parsed = reportPayloadSchema.parse(withoutPayload)
    expect(parsed.payload).toEqual({})
  })

  it('非法平台被拒绝', () => {
    const result = reportPayloadSchema.safeParse({ ...validReport, platform: 'android' })
    expect(result.success).toBe(false)
  })

  it('非 semver 版本被拒绝', () => {
    const result = reportPayloadSchema.safeParse({ ...validReport, appVersion: 'v2.5' })
    expect(result.success).toBe(false)
  })

  it('未知字段被 strict 拒绝', () => {
    const result = reportPayloadSchema.safeParse({ ...validReport, extra: true })
    expect(result.success).toBe(false)
  })

  it('可导出 JSON Schema（语言中立契约）', () => {
    const schema = z.toJSONSchema(reportPayloadSchema, { io: 'input' })
    expect(schema.type).toBe('object')
    const properties = (schema as { properties?: Record<string, unknown> }).properties ?? {}
    expect(Object.keys(properties)).toEqual(
      expect.arrayContaining(['deviceId', 'appVersion', 'platform', 'kind', 'payload'])
    )
    // 可被再次 JSON 解析
    expect(JSON.parse(JSON.stringify(schema))).toBeTruthy()
  })
})

describe('paginationSchema clamp', () => {
  it('缺省 page=1 pageSize=20', () => {
    expect(paginationSchema.parse({})).toEqual({ page: 1, pageSize: 20 })
  })

  it('字符串数字可强制转换', () => {
    expect(paginationSchema.parse({ page: '3', pageSize: '50' })).toEqual({
      page: 3,
      pageSize: 50
    })
  })

  it('越界值 clamp 而非报错', () => {
    expect(paginationSchema.parse({ page: 0, pageSize: 500 })).toEqual({ page: 1, pageSize: 100 })
    expect(paginationSchema.parse({ page: -5, pageSize: 0 })).toEqual({ page: 1, pageSize: 1 })
  })

  it('非法字符串回退缺省值', () => {
    expect(paginationSchema.parse({ page: 'abc', pageSize: 'xyz' })).toEqual({
      page: 1,
      pageSize: 20
    })
  })
})
