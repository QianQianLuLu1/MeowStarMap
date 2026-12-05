import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestHarness, loginAs, type TestHarness } from '../testing/harness.js'

let h: TestHarness
let adminCookie: string

async function roleId(name: string): Promise<string> {
  const res = await h.app.inject({
    method: 'GET',
    url: '/api/admin/roles',
    headers: { cookie: adminCookie }
  })
  const item = (res.json().items as Array<{ id: string; name: string }>).find((r) => r.name === name)
  if (!item) throw new Error(`角色不存在: ${name}`)
  return item.id
}

async function createUser(username: string, password: string, roleIds: string[]): Promise<string> {
  const res = await h.app.inject({
    method: 'POST',
    url: '/api/admin/users',
    headers: { cookie: adminCookie },
    payload: { username, password, roleIds }
  })
  expect(res.statusCode).toBe(201)
  return res.json().id as string
}

beforeAll(async () => {
  h = await createTestHarness()
  adminCookie = await loginAs(h.app, h.credentials.admin)
})

afterAll(async () => {
  await h.close()
})

describe('角色与权限管理', () => {
  it('内置角色与权限目录', async () => {
    const rolesRes = await h.app.inject({
      method: 'GET',
      url: '/api/admin/roles',
      headers: { cookie: adminCookie }
    })
    expect(rolesRes.statusCode).toBe(200)
    const items = rolesRes.json().items as Array<{
      name: string
      builtin: boolean
      permissions: Array<{ action: string; subject: string }>
    }>
    expect(items.map((r) => r.name).sort()).toEqual(['admin', 'operator'])
    const adminRole = items.find((r) => r.name === 'admin')!
    expect(adminRole.builtin).toBe(true)
    expect(adminRole.permissions).toEqual([{ action: 'manage', subject: 'all' }])
    const operatorRole = items.find((r) => r.name === 'operator')!
    // 权限行来自数据库，顺序不稳定：按 subject 排序后比对
    expect([...operatorRole.permissions].sort((a, b) => a.subject.localeCompare(b.subject))).toEqual(
      [
        { action: 'read', subject: 'Metrics' },
        { action: 'read', subject: 'Report' }
      ]
    )

    const catalog = await h.app.inject({
      method: 'GET',
      url: '/api/admin/permissions',
      headers: { cookie: adminCookie }
    })
    expect(catalog.statusCode).toBe(200)
    expect((catalog.json().items as unknown[]).length).toBe(4)
  })

  it('operator 无角色管理权限', async () => {
    const cookie = await loginAs(h.app, h.credentials.operator)
    const roles = await h.app.inject({
      method: 'GET',
      url: '/api/admin/roles',
      headers: { cookie }
    })
    expect(roles.statusCode).toBe(403)
    expect(roles.json().error.code).toBe('FORBIDDEN')
  })

  it('admin 创建自定义角色；重复标识 409；operator 越权创建 403', async () => {
    const payload = {
      name: 'auditor',
      description: '审计：看上报与用户',
      permissions: [
        { action: 'read', subject: 'Report' },
        { action: 'read', subject: 'User' }
      ]
    }
    const created = await h.app.inject({
      method: 'POST',
      url: '/api/admin/roles',
      headers: { cookie: adminCookie },
      payload
    })
    expect(created.statusCode).toBe(201)

    const duplicate = await h.app.inject({
      method: 'POST',
      url: '/api/admin/roles',
      headers: { cookie: adminCookie },
      payload
    })
    expect(duplicate.statusCode).toBe(409)
    expect(duplicate.json().error.code).toBe('ROLE_NAME_TAKEN')

    const operatorCookie = await loginAs(h.app, h.credentials.operator)
    const forbidden = await h.app.inject({
      method: 'POST',
      url: '/api/admin/roles',
      headers: { cookie: operatorCookie },
      payload: { name: 'hacker', permissions: [] }
    })
    expect(forbidden.statusCode).toBe(403)
  })

  it('内置角色不可修改/删除', async () => {
    const operatorRoleId = await roleId('operator')
    const update = await h.app.inject({
      method: 'PUT',
      url: `/api/admin/roles/${operatorRoleId}`,
      headers: { cookie: adminCookie },
      payload: { description: '篡改', permissions: [{ action: 'read', subject: 'User' }] }
    })
    expect(update.statusCode).toBe(409)
    expect(update.json().error.code).toBe('BUILTIN_ROLE')

    const remove = await h.app.inject({
      method: 'DELETE',
      url: `/api/admin/roles/${operatorRoleId}`,
      headers: { cookie: adminCookie }
    })
    expect(remove.statusCode).toBe(409)
    expect(remove.json().error.code).toBe('BUILTIN_ROLE')
  })

  it('创建用户并分配自定义角色后，登录权限生效', async () => {
    const auditorId = await roleId('auditor')
    await createUser('auditor1', 'auditor-pass-123', [auditorId])

    const cookie = await loginAs(h.app, {
      username: 'auditor1',
      password: 'auditor-pass-123'
    })
    const me = await h.app.inject({ method: 'GET', url: '/api/me', headers: { cookie } })
    expect(me.statusCode).toBe(200)
    expect(me.json().user.roles).toEqual(['auditor'])
    const rules = me.json().rules as Array<{ action: string; subject: string }>
    expect(rules).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: 'read', subject: 'Report' }),
        expect.objectContaining({ action: 'read', subject: 'User' })
      ])
    )

    const reports = await h.app.inject({
      method: 'GET',
      url: '/api/admin/reports',
      headers: { cookie }
    })
    expect(reports.statusCode).toBe(200)
    const users = await h.app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie }
    })
    expect(users.statusCode).toBe(200)
    const roles = await h.app.inject({
      method: 'GET',
      url: '/api/admin/roles',
      headers: { cookie }
    })
    expect(roles.statusCode).toBe(403)
  })

  it('重复用户名 409', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { cookie: adminCookie },
      payload: { username: 'auditor1', password: 'whatever-123', roleIds: [] }
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('USERNAME_TAKEN')
  })

  it('重新分配角色后同会话内即时生效', async () => {
    const cookie = await loginAs(h.app, {
      username: 'auditor1',
      password: 'auditor-pass-123'
    })
    const operatorRoleId = await roleId('operator')
    const usersRes = await h.app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie: adminCookie }
    })
    const target = (usersRes.json().items as Array<{ id: string; username: string }>).find(
      (u) => u.username === 'auditor1'
    )!

    const assign = await h.app.inject({
      method: 'PUT',
      url: `/api/admin/users/${target.id}/roles`,
      headers: { cookie: adminCookie },
      payload: { roleIds: [operatorRoleId] }
    })
    expect(assign.statusCode).toBe(200)

    const reports = await h.app.inject({
      method: 'GET',
      url: '/api/admin/reports',
      headers: { cookie }
    })
    expect(reports.statusCode).toBe(200)
    const users = await h.app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie }
    })
    expect(users.statusCode).toBe(403)
  })

  it('角色使用中不可删除，解除后可删除', async () => {
    const auditorId = await roleId('auditor')
    const usersRes = await h.app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie: adminCookie }
    })
    const target = (usersRes.json().items as Array<{ id: string; username: string }>).find(
      (u) => u.username === 'auditor1'
    )!
    const reAssign = await h.app.inject({
      method: 'PUT',
      url: `/api/admin/users/${target.id}/roles`,
      headers: { cookie: adminCookie },
      payload: { roleIds: [auditorId] }
    })
    expect(reAssign.statusCode).toBe(200)

    const inUse = await h.app.inject({
      method: 'DELETE',
      url: `/api/admin/roles/${auditorId}`,
      headers: { cookie: adminCookie }
    })
    expect(inUse.statusCode).toBe(409)
    expect(inUse.json().error.code).toBe('ROLE_IN_USE')

    await h.app.inject({
      method: 'PUT',
      url: `/api/admin/users/${target.id}/roles`,
      headers: { cookie: adminCookie },
      payload: { roleIds: [] }
    })

    const removed = await h.app.inject({
      method: 'DELETE',
      url: `/api/admin/roles/${auditorId}`,
      headers: { cookie: adminCookie }
    })
    expect(removed.statusCode).toBe(200)
  })

  it('不能修改自己的角色', async () => {
    const res = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/users/u-admin/roles',
      headers: { cookie: adminCookie },
      payload: { roleIds: [] }
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('SELF_MODIFY')
  })

  it('不能授予超出自身权限的角色/权限点', async () => {
    const managerRole = await h.app.inject({
      method: 'POST',
      url: '/api/admin/roles',
      headers: { cookie: adminCookie },
      payload: {
        name: 'user-manager',
        description: '用户管理员',
        permissions: [
          { action: 'read', subject: 'User' },
          { action: 'update', subject: 'User' },
          { action: 'read', subject: 'Role' },
          { action: 'create', subject: 'Role' }
        ]
      }
    })
    expect(managerRole.statusCode).toBe(201)
    const managerRoleId = await roleId('user-manager')
    await createUser('manager1', 'manager-pass-123', [managerRoleId])

    const cookie = await loginAs(h.app, {
      username: 'manager1',
      password: 'manager-pass-123'
    })

    const escalate = await h.app.inject({
      method: 'POST',
      url: '/api/admin/roles',
      headers: { cookie },
      payload: {
        name: 'super-hacker',
        permissions: [{ action: 'delete', subject: 'User' }]
      }
    })
    expect(escalate.statusCode).toBe(403)
    expect(escalate.json().error.code).toBe('CANNOT_GRANT')

    const adminRoleId = await roleId('admin')
    const usersRes = await h.app.inject({
      method: 'GET',
      url: '/api/admin/users',
      headers: { cookie: adminCookie }
    })
    const auditor = (usersRes.json().items as Array<{ id: string; username: string }>).find(
      (u) => u.username === 'auditor1'
    )!
    const assignAdmin = await h.app.inject({
      method: 'PUT',
      url: `/api/admin/users/${auditor.id}/roles`,
      headers: { cookie },
      payload: { roleIds: [adminRoleId] }
    })
    expect(assignAdmin.statusCode).toBe(403)
    expect(assignAdmin.json().error.code).toBe('CANNOT_GRANT')
  })

  it('不能移除最后一个管理员的角色', async () => {
    const cookie = await loginAs(h.app, {
      username: 'manager1',
      password: 'manager-pass-123'
    })
    const res = await h.app.inject({
      method: 'PUT',
      url: '/api/admin/users/u-admin/roles',
      headers: { cookie },
      payload: { roleIds: [] }
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('LAST_ADMIN')
  })
})
