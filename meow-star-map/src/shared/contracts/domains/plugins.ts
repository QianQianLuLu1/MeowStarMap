import { z } from 'zod'
import { pluginManifestSchema } from '../../plugin-kernel/manifest'

export const PLUGIN_KINDS = ['core-ui', 'extension'] as const
export const PLUGIN_TYPES = ['renderer', 'main-process', 'hybrid'] as const

export const pluginKindSchema = z.enum(PLUGIN_KINDS)
export const pluginTypeSchema = z.enum(PLUGIN_TYPES)

export const pluginInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  kind: pluginKindSchema,
  type: pluginTypeSchema,
  enabled: z.boolean(),
  builtin: z.boolean(),
  slots: z.array(z.string()),
  description: z.string().optional(),
  author: z.string().optional(),
  disabledReason: z.string().optional()
})

export type PluginInfo = z.infer<typeof pluginInfoSchema>

const setEnabledInput = z.object({
  name: z.string().min(1).max(128),
  enabled: z.boolean()
})

const pluginNameInput = z.object({
  name: z.string().min(1).max(128)
})

const installResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('cancelled') }),
  z.object({ status: z.literal('installed'), plugin: pluginInfoSchema })
])

export type PluginInstallResult = z.infer<typeof installResultSchema>

/** 第三方插件入口源码上限（IPC 单条消息带源码） */
export const MAX_PLUGIN_ENTRY_BYTES = 10 * 1024 * 1024

export const pluginsChannels = {
  'plugins:list': {
    input: z.void(),
    output: z.array(pluginInfoSchema)
  },
  'plugins:set-enabled': {
    input: setEnabledInput,
    output: pluginInfoSchema
  },
  /** 客户端内安装：主进程弹文件选择框，仅接受 zip 插件包 */
  'plugins:install': {
    input: z.void(),
    output: installResultSchema
  },
  'plugins:uninstall': {
    input: pluginNameInput,
    output: z.object({ ok: z.literal(true) })
  },
  /** 读取已注册插件的入口源码与清单（渲染层据此动态求值加载） */
  'plugins:read-entry': {
    input: pluginNameInput,
    output: z.object({
      source: z.string().max(MAX_PLUGIN_ENTRY_BYTES),
      manifest: pluginManifestSchema
    })
  }
}
