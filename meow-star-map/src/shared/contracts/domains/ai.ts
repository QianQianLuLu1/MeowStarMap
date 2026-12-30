import { z } from 'zod'
import { PLUGIN_AI_TASKS, type PluginAiTask } from '../../plugin-kernel/manifest'

export const AI_TASK_LABELS: Record<PluginAiTask, string> = {
  segment: '主体分割',
  inpaint: '图像消除',
  upscale: '图像超分'
}

export const aiTaskSchema = z.enum(PLUGIN_AI_TASKS)
export type AiTask = z.infer<typeof aiTaskSchema>

/** 单张图片/蒙版的 data URL 上限（base64 字符数） */
export const MAX_AI_DATA_URL_CHARS = 24 * 1024 * 1024

const aiDataUrlSchema = z
  .string()
  .min(16)
  .max(MAX_AI_DATA_URL_CHARS)
  .refine((value) => /^data:image\/(?:png|jpeg|webp);base64,/i.test(value), 'AI 输入必须是 PNG/JPEG/WebP data URL')

export const aiModelStateSchema = z.enum(['missing', 'downloading', 'ready', 'error'])
export type AiModelState = z.infer<typeof aiModelStateSchema>

export const aiModelInfoSchema = z.object({
  id: z.string(),
  task: aiTaskSchema,
  name: z.string(),
  description: z.string(),
  version: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  license: z.string(),
  recommended: z.boolean(),
  selected: z.boolean(),
  downloaded: z.boolean(),
  state: aiModelStateSchema,
  progress: z.number().min(0).max(100).nullable(),
  error: z.string().nullable()
})
export type AiModelInfo = z.infer<typeof aiModelInfoSchema>

export const aiStateSchema = z.object({
  models: z.array(aiModelInfoSchema)
})
export type AiState = z.infer<typeof aiStateSchema>

export const aiModelProgressEventSchema = z.object({
  modelId: z.string(),
  state: aiModelStateSchema,
  receivedBytes: z.number().int().nonnegative(),
  totalBytes: z.number().int().nonnegative().nullable(),
  progress: z.number().min(0).max(100).nullable(),
  error: z.string().nullable()
})
export type AiModelProgressEvent = z.infer<typeof aiModelProgressEventSchema>

export const aiGrantSchema = z.object({
  plugin: z.string(),
  version: z.string(),
  status: z.enum(['approved', 'denied']),
  tasks: z.array(aiTaskSchema)
})
export type AiGrant = z.infer<typeof aiGrantSchema>

const modelInput = z.object({ modelId: z.string().min(1).max(128) })

export const aiChannels = {
  /** 模型目录、下载状态与当前按任务选中的模型 */
  'ai:models': {
    input: z.void(),
    output: aiStateSchema
  },
  /** 按任务切换用户选用的模型（须已下载） */
  'ai:model-select': {
    input: z.object({ task: aiTaskSchema, modelId: z.string().min(1).max(128) }),
    output: aiStateSchema
  },
  /** 用户主动下载模型（在线下载到宿主私有目录，校验 SHA-256） */
  'ai:model-download': {
    input: modelInput,
    output: z.object({ started: z.boolean() })
  },
  'ai:model-remove': {
    input: modelInput,
    output: aiStateSchema
  },
  /** 插件 AI 授权记录（插件管理页展示/撤回） */
  'ai:grants': {
    input: z.void(),
    output: z.array(aiGrantSchema)
  },
  'ai:grant-revoke': {
    input: z.object({ plugin: z.string().min(1).max(128) }),
    output: z.object({ ok: z.literal(true) })
  },
  /** 插件统一 AI 推理入口：task 决定语义，模型选择/授权/下载/推理全部在宿主完成 */
  'ai:run': {
    input: z.object({
      plugin: z.string().min(1).max(128),
      task: aiTaskSchema,
      image: aiDataUrlSchema,
      mask: aiDataUrlSchema.optional(),
      scale: z.union([z.literal(2), z.literal(4)]).optional()
    }),
    output: z.object({ dataUrl: aiDataUrlSchema })
  }
}
