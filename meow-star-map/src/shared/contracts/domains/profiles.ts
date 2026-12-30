import { z } from 'zod'

export const profileSchema = z.object({
  uid: z.string().min(1).max(64),
  nickname: z.string().max(32),
  level: z.number().int().nonnegative().nullable(),
  mediaCount: z.number().int().nonnegative()
})

export type ProfileDto = z.infer<typeof profileSchema>

export const profilesChannels = {
  'profiles:list': {
    input: z.void(),
    output: z.object({ profiles: z.array(profileSchema) })
  },
  'profiles:upsert': {
    input: z.object({
      uid: z.string().trim().min(1).max(64),
      nickname: z.string().trim().max(32),
      level: z.number().int().nonnegative().nullable().optional()
    }),
    output: z.object({ updated: z.literal(true) })
  },
  'profiles:remove': {
    input: z.object({ uid: z.string().min(1).max(64) }),
    output: z.object({ removed: z.literal(true) })
  }
}
