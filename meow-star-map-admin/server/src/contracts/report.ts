import { z } from 'zod'

export const REPORT_PLATFORMS = ['win32', 'darwin', 'linux'] as const
export const REPORT_KINDS = ['crash', 'error', 'usage', 'plugin_health'] as const

/** 客户端上报协议（契约单源；`npm run export:schema` 导出 JSON Schema） */
export const reportPayloadSchema = z
  .object({
    deviceId: z.string().min(8).max(128),
    appVersion: z
      .string()
      .max(32)
      .regex(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/, '必须是 semver 版本号'),
    platform: z.enum(REPORT_PLATFORMS),
    kind: z.enum(REPORT_KINDS),
    occurredAt: z.iso.datetime().optional(),
    payload: z.record(z.string(), z.unknown()).default({})
  })
  .strict()

export type ReportInput = z.infer<typeof reportPayloadSchema>

/** 分页参数：越界值 clamp 而非报错 */
export const paginationSchema = z.object({
  page: z.coerce
    .number()
    .int()
    .catch(1)
    .transform((n) => Math.max(1, n))
    .default(1),
  pageSize: z.coerce
    .number()
    .int()
    .catch(20)
    .transform((n) => Math.min(100, Math.max(1, n)))
    .default(20)
})

export type PaginationInput = z.infer<typeof paginationSchema>
