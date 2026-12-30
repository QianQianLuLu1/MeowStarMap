import { z } from 'zod'

export const pluginTaskEventSchema = z.object({
  plugin: z.string(),
  label: z.string(),
  percent: z.number().min(0).max(100).nullable(),
  message: z.string().nullable(),
  state: z.enum(['running', 'done', 'error', 'cancelled'])
})

export type PluginTaskEvent = z.infer<typeof pluginTaskEventSchema>

export const HOST_TASK_SOURCE = 'meow-star-map'

const taskPluginInput = z.object({ plugin: z.string().min(1).max(128) })

export const tasksChannels = {
  /** 当前运行中与失败待处理的长任务（宿主任务与插件通过后台 ctx.task.report 声明的任务） */
  'tasks:list': {
    input: z.void(),
    output: z.array(pluginTaskEventSchema)
  },
  'tasks:cancel': {
    input: taskPluginInput,
    output: z.object({ ok: z.literal(true) })
  },
  'tasks:dismiss': {
    input: taskPluginInput,
    output: z.object({ ok: z.literal(true) })
  }
}
