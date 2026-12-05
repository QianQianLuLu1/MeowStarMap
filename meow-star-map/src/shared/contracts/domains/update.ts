import { z } from 'zod'

export const updateSourceSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** builtin = 核心内置（AtomGit）；plugin = 由插件声明接入 */
  origin: z.enum(['builtin', 'plugin']),
  /** 来源插件名（仅 origin=plugin 时有值） */
  plugin: z.string().optional(),
  /** 插件源允许用户自定义元数据地址 */
  configurable: z.boolean().optional(),
  /** 当前生效的元数据地址（仅插件源） */
  feedUrl: z.string().optional()
})

export type UpdateSourceDto = z.infer<typeof updateSourceSchema>

/**
 * 检查结果：
 * - available = 有新版本
 * - up-to-date = 当前已是最新
 * - no-release = 更新源暂无可解析的发布（尚未发布过）
 */
export const updateCheckResultSchema = z.object({
  sourceId: z.string(),
  currentVersion: z.string(),
  status: z.enum(['available', 'up-to-date', 'no-release']),
  latestVersion: z.string().optional(),
  releaseDate: z.string().optional(),
  notes: z.string().max(20000).optional(),
  size: z.number().int().positive().optional()
})

export type UpdateCheckResult = z.infer<typeof updateCheckResultSchema>

export const updateChannels = {
  'update:get-config': {
    input: z.void(),
    output: z.object({
      sources: z.array(updateSourceSchema),
      currentId: z.string()
    })
  },
  /** 只保存用户选择的源；检查/下载/安装由 update:check / update:install 负责 */
  'update:set-source': {
    input: z.object({ sourceId: z.string().min(1).max(64) }),
    output: z.object({ updated: z.literal(true) })
  },
  /** 设置插件源的元数据地址；空串表示清除，回落到插件声明值 */
  'update:set-feed-url': {
    input: z.object({
      sourceId: z.string().min(1).max(64),
      feedUrl: z.string().max(2048)
    }),
    output: z.object({ updated: z.literal(true) })
  },
  'update:check': {
    input: z.void(),
    output: updateCheckResultSchema
  },
  /** 下载并校验安装包后启动安装器；调用成功即应用即将退出 */
  'update:install': {
    input: z.void(),
    output: z.object({ started: z.literal(true), version: z.string() })
  }
}
