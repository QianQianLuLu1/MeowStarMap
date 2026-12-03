import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestHarness, loginAs, type TestHarness } from '../testing/harness.js'

let h: TestHarness

beforeAll(async () => {
  h = await createTestHarness()
})

afterAll(async () => {
  await h.close()
})

const validReport = {
  deviceId: 'device-abcdef-123456',
  appVersion: '2.5.7',
  platform: 'win32',
  kind: 'crash',
  payload: { message: 'boom' }
}

describe('上报接收 POST /api/v1/reports', () => {
  it('合法体 201 落库，管理端可查到', async () => {
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      payload: validReport
    })
    expect(created.statusCode).toBe(201)
    const { id } = created.json()
    expect(typeof id).toBe('number')

    const cookie = await loginAs(h.app, h.credentials.admin)
    const list = await h.app.inject({
      method: 'GET',
      url: '/api/admin/reports',
      headers: { cookie }
    })
    expect(list.statusCode).toBe(200)
    const body = list.json()
    expect(body.total).toBeGreaterThanOrEqual(1)
    expect(body.items[0]).toMatchObject({
      id,
      deviceId: validReport.deviceId,
      appVersion: validReport.appVersion,
      kind: 'crash'
    })
    expect(JSON.parse(body.items[0].payload)).toEqual(validReport.payload)
  })

  it('schema 违约 400 且指出字段', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      payload: { ...validReport, platform: 'android' }
    })
    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe('VALIDATION')
    expect(body.error.details.some((d: { path: string }) => d.path === 'platform')).toBe(true)
  })

  it('未认证访问管理查询 401', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/api/admin/reports' })
    expect(res.statusCode).toBe(401)
  })
})

describe('分页 clamp', () => {
  it('越界参数被收敛后仍 200', async () => {
    const cookie = await loginAs(h.app, h.credentials.admin)
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/admin/reports?page=0&pageSize=9999',
      headers: { cookie }
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.page).toBe(1)
    expect(body.pageSize).toBe(100)
  })

  it('第二页返回正确偏移', async () => {
    // 再补两条，总计 ≥ 3
    for (const suffix of ['a', 'b']) {
      await h.app.inject({
        method: 'POST',
        url: '/api/v1/reports',
        payload: { ...validReport, deviceId: `device-paging-${suffix}-xyz` }
      })
    }
    const cookie = await loginAs(h.app, h.credentials.admin)
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/admin/reports?page=2&pageSize=1',
      headers: { cookie }
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.items).toHaveLength(1)
    expect(body.page).toBe(2)
  })
})
