import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestHarness, loginAs, type TestHarness } from '../testing/harness.js'

let h: TestHarness

beforeAll(async () => {
  h = await createTestHarness()
})

afterAll(async () => {
  await h.close()
})

describe('登录 / 会话 / RBAC', () => {
  it('正确凭据登录成功并颁发 cookie', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/login',
      payload: h.credentials.admin
    })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      user: { id: 'u-admin', username: 'admin', roles: ['admin'] }
    })
    const setCookie = res.headers['set-cookie']
    const raw = Array.isArray(setCookie) ? setCookie[0]! : setCookie!
    expect(raw).toContain('msm_session=')
    expect(raw).toContain('HttpOnly')
  })

  it('/api/me 返回用户与 CASL rules', async () => {
    const cookie = await loginAs(h.app, h.credentials.admin)
    const res = await h.app.inject({ method: 'GET', url: '/api/me', headers: { cookie } })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.user).toEqual({ id: 'u-admin', username: 'admin', roles: ['admin'] })
    expect(Array.isArray(body.rules)).toBe(true)
    expect(body.rules.some((r: { action: string; subject: string }) => r.action === 'manage' && r.subject === 'all')).toBe(true)
  })

  it('错误密码 401，未登录访问 /api/me 401', async () => {
    const bad = await h.app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { username: 'admin', password: 'wrong-password' }
    })
    expect(bad.statusCode).toBe(401)

    const me = await h.app.inject({ method: 'GET', url: '/api/me' })
    expect(me.statusCode).toBe(401)
    expect(me.json().error.code).toBe('UNAUTHENTICATED')
  })

  it('请求体缺字段 400', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { username: 'admin' }
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('VALIDATION')
  })

  it('连续失败触发限速 429（正确密码也被拦）', async () => {
    const max = h.config.loginRateMaxFailures
    for (let i = 0; i < max; i++) {
      const res = await h.app.inject({
        method: 'POST',
        url: '/api/login',
        payload: { username: 'ratelimited', password: 'nope' }
      })
      expect(res.statusCode).toBe(401)
    }
    const blocked = await h.app.inject({
      method: 'POST',
      url: '/api/login',
      payload: { username: 'ratelimited', password: 'nope' }
    })
    expect(blocked.statusCode).toBe(429)
    expect(blocked.json().error.code).toBe('RATE_LIMITED')
  })

  it('注销后会话失效', async () => {
    const cookie = await loginAs(h.app, h.credentials.admin)
    const logout = await h.app.inject({
      method: 'POST',
      url: '/api/logout',
      headers: { cookie }
    })
    expect(logout.statusCode).toBe(200)
    const me = await h.app.inject({ method: 'GET', url: '/api/me', headers: { cookie } })
    expect(me.statusCode).toBe(401)
  })

  it('无载荷 POST 即使带 JSON content-type 也可正常注销', async () => {
    const cookie = await loginAs(h.app, h.credentials.operator)
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/logout',
      headers: { cookie, 'content-type': 'application/json' }
    })
    expect(res.statusCode).toBe(200)
  })

  it('JSON 语法错误的请求体返回 400 而非 500', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/login',
      headers: { 'content-type': 'application/json' },
      payload: '{"username": bad json}'
    })
    expect(res.statusCode).toBe(400)
  })
})

describe('管理接口 RBAC 分工', () => {
  it('operator 可读上报列表', async () => {
    const cookie = await loginAs(h.app, h.credentials.operator)
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/admin/reports',
      headers: { cookie }
    })
    expect(res.statusCode).toBe(200)
  })

  it('operator 访问用户列表 403', async () => {
    const cookie = await loginAs(h.app, h.credentials.operator)
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie }
    })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe('FORBIDDEN')
  })

  it('admin 可访问用户列表且不见密码哈希', async () => {
    const cookie = await loginAs(h.app, h.credentials.admin)
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie }
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.items.length).toBe(2)
    expect(JSON.stringify(body)).not.toContain('passwordHash')
  })
})
