import { z } from 'zod'

export const paperProfileSchema = z.object({
  nid: z.string(),
  nickname: z.string(),
  uid: z.string(),
  level: z.number().int().nonnegative().nullable(),
  /** 头像已转成 data URL，渲染层不直连外域图片 */
  avatar: z.string().nullable()
})

export type PaperProfile = z.infer<typeof paperProfileSchema>

export const mapTrackedSchema = z.object({
  key: z.string(),
  label: z.string(),
  total: z.number().int().nonnegative(),
  /** 未登录或未同步时为 null */
  collected: z.number().int().nonnegative().nullable()
})

export const mapOverviewSchema = z.object({
  fetchedAt: z.string(),
  loggedIn: z.boolean(),
  profile: paperProfileSchema.nullable(),
  /** enabled / disabled 来自 user/info 的同步状态；未登录为 unknown */
  syncStatus: z.enum(['unknown', 'enabled', 'disabled']),
  tracked: z.array(mapTrackedSchema)
})

export type MapOverview = z.infer<typeof mapOverviewSchema>

export const paperChannels = {
  'paper:status': {
    input: z.void(),
    output: z.object({
      loggedIn: z.boolean(),
      profile: paperProfileSchema.nullable()
    })
  },
  'paper:login': {
    input: z.void(),
    output: z.object({
      ok: z.boolean(),
      cancelled: z.boolean().optional(),
      profile: paperProfileSchema.optional(),
      error: z.string().optional()
    })
  },
  'paper:logout': {
    input: z.void(),
    output: z.object({ ok: z.literal(true) })
  },
  'map:overview': {
    input: z.object({ refresh: z.boolean().optional() }).optional(),
    output: mapOverviewSchema
  },
  'map:sync': {
    input: z.void(),
    output: z.object({
      ok: z.boolean(),
      message: z.string().optional()
    })
  }
}
