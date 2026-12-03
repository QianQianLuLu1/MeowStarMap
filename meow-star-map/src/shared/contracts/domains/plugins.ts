import { z } from 'zod'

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
  disabledReason: z.string().optional()
})

export type PluginInfo = z.infer<typeof pluginInfoSchema>

const setEnabledInput = z.object({
  name: z.string().min(1).max(128),
  enabled: z.boolean()
})

export const pluginsChannels = {
  'plugins:list': {
    input: z.void(),
    output: z.array(pluginInfoSchema)
  },
  'plugins:set-enabled': {
    input: setEnabledInput,
    output: pluginInfoSchema
  }
}
