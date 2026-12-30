import { z } from 'zod'
import { scanCompleteSchema, scannerStatusSchema } from './domains/scanner'
import { pluginTaskEventSchema, type PluginTaskEvent } from './domains/tasks'
import { aiModelProgressEventSchema } from './domains/ai'
import { appSettingsSchema } from './domains/settings'
import { CONTRACT_EVENT, type ContractEventName } from './event-names'

export { CONTRACT_EVENT, pluginTaskEventSchema }
export type { ContractEventName, PluginTaskEvent }

/** 所有主进程推送统一走这一个 IPC 通道，事件名在信封内传递 */

export const pluginNoticeEventSchema = z.object({
  plugin: z.string(),
  message: z.string()
})

export type PluginNoticeEvent = z.infer<typeof pluginNoticeEventSchema>

export const pluginEventSchema = z.object({
  plugin: z.string(),
  name: z.string(),
  payload: z.unknown()
})

export type PluginEventMessage = z.infer<typeof pluginEventSchema>

export const contractEvents = {
  'scanner:progress': scannerStatusSchema,
  'scanner:complete': scanCompleteSchema,
  'media:updated': z.object({ reason: z.string() }),
  'plugins:task': pluginTaskEventSchema,
  'plugins:notice': pluginNoticeEventSchema,
  'ai:model-progress': aiModelProgressEventSchema,
  'settings:changed': appSettingsSchema,
  'plugins:event': pluginEventSchema,
  'window:state': z.object({ maximized: z.boolean() }),
  'window:fullscreen': z.object({ fullscreen: z.boolean() }),
  'window:resized': z.object({ width: z.number(), height: z.number() })
} satisfies Record<ContractEventName, z.ZodType>

export type ContractEventPayload<K extends ContractEventName> = z.output<(typeof contractEvents)[K]>

export { isKnownEventName as isKnownEvent } from './event-names'
