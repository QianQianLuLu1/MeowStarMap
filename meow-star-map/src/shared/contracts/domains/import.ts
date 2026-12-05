import { z } from 'zod'

const pathInput = z.string().min(1).max(4096)

export const importRootSchema = z.object({
  rootPath: z.string(),
  enabled: z.boolean()
})

export const importChannels = {
  'import:list-roots': {
    input: z.void(),
    output: z.object({
      roots: z.array(importRootSchema),
      /** 自动探测到的游戏图片目录，作为输入框默认值（不会自动登记） */
      suggestedPath: z.string().nullable()
    })
  },
  /** 系统目录选择框；用户取消返回 null */
  'import:pick-directory': {
    input: z.void(),
    output: z.object({ path: z.string().nullable() })
  },
  'import:add-root': {
    input: z.object({ rootPath: pathInput }),
    output: z.object({
      /** false = 该目录已登记过 */
      added: z.boolean(),
      /** 重新添加时按前缀从回收站恢复的记录数 */
      restored: z.number().int().nonnegative()
    })
  },
  'import:remove-root': {
    input: z.object({ rootPath: pathInput, purgeRecords: z.boolean().default(true) }),
    output: z.object({
      removed: z.boolean(),
      /** 本次整批软删的媒体数（进入回收站「因移除导入源而隐藏」分区） */
      softDeleted: z.number().int().nonnegative()
    })
  },
  'import:set-root-enabled': {
    input: z.object({ rootPath: pathInput, enabled: z.boolean() }),
    output: z.object({ updated: z.literal(true) })
  }
}
