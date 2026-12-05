import { z } from 'zod'

export const historyEntrySchema = z.object({
  id: z.number().int().positive(),
  kind: z.enum(['rename', 'move']),
  payload: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
  undone: z.boolean()
})

export const historyChannels = {
  'history:list': {
    input: z.object({ limit: z.number().int().min(1).max(200).default(50) }),
    output: z.object({ items: z.array(historyEntrySchema) })
  },
  'history:undo': {
    input: z.object({ id: z.number().int().positive() }),
    output: z.object({ undone: z.literal(true) })
  }
}
