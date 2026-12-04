import { z } from 'zod'

export const updateSourceSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** builtin = 核心内置（AtomGit）；plugin = 由插件声明接入 */
  origin: z.enum(['builtin', 'plugin']),
  /** 来源插件名（仅 origin=plugin 时有值） */
  plugin: z.string().optional()
})

export type UpdateSourceDto = z.infer<typeof updateSourceSchema>

export const updateChannels = {
  'update:get-config': {
    input: z.void(),
    output: z.object({
      sources: z.array(updateSourceSchema),
      currentId: z.string()
    })
  },
  /** 只保存用户选择的源；真正的检查/下载/安装由更新器（待接入）负责 */
  'update:set-source': {
    input: z.object({ sourceId: z.string().min(1).max(64) }),
    output: z.object({ updated: z.literal(true) })
  }
}
