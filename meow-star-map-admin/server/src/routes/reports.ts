import type { FastifyInstance } from 'fastify'
import { desc, sql } from 'drizzle-orm'
import type { AppDeps } from '../app.js'
import { buildAbility } from '../auth/ability.js'
import { paginationSchema, reportPayloadSchema } from '../contracts/report.js'
import { reports } from '../db/schema.js'
import { requireUser, sendError, zodDetails } from './guard.js'

export function registerReportsRoutes(app: FastifyInstance, deps: AppDeps): void {
  // 客户端上报入口（第一批暂不要求设备认证，后续接入设备凭据时在此加鉴权）
  app.post('/api/v1/reports', async (req, reply) => {
    const parsed = reportPayloadSchema.safeParse(req.body)
    if (!parsed.success) {
      return sendError(reply, 400, 'VALIDATION', '上报体不合法', zodDetails(parsed.error.issues))
    }
    const input = parsed.data
    const now = deps.now?.() ?? Date.now()
    const result = deps.db
      .insert(reports)
      .values({
        deviceId: input.deviceId,
        appVersion: input.appVersion,
        platform: input.platform,
        kind: input.kind,
        payload: JSON.stringify(input.payload),
        receivedAt: now
      })
      .run()
    return reply.code(201).send({ id: Number(result.lastInsertRowid) })
  })

  // 管理端查询入口（RBAC：Report:read）
  app.get('/api/admin/reports', async (req, reply) => {
    const user = requireUser(req, reply, deps.db)
    if (!user) return

    const ability = buildAbility(user.role)
    if (!ability.can('read', 'Report')) {
      return sendError(reply, 403, 'FORBIDDEN', '没有访问上报数据的权限')
    }

    const { page, pageSize } = paginationSchema.parse(req.query)
    const totalRow = deps.db.select({ count: sql<number>`count(*)` }).from(reports).get()
    const total = totalRow?.count ?? 0
    const items = deps.db
      .select()
      .from(reports)
      .orderBy(desc(reports.receivedAt), desc(reports.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .all()

    return reply.send({ items, total, page, pageSize })
  })
}
