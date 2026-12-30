import type { z } from 'zod'
import { aiChannels } from './domains/ai'
import { appChannels } from './domains/app'
import { categoriesChannels } from './domains/categories'
import { diagnosticsChannels } from './domains/diagnostics'
import { healthChannels } from './domains/health'
import { historyChannels } from './domains/history'
import { importChannels } from './domains/import'
import { mediaChannels } from './domains/media'
import { paperChannels } from './domains/paper'
import { pluginsChannels } from './domains/plugins'
import { profilesChannels } from './domains/profiles'
import { scannerChannels } from './domains/scanner'
import { settingsChannels } from './domains/settings'
import { systemChannels } from './domains/system'
import { tasksChannels } from './domains/tasks'
import { updateChannels } from './domains/update'
import { windowChannels } from './domains/window'
import type { ChannelContract } from './registry'

/** 契约通道总表（新增域时在此汇总；键即通道名） */
export const channels = {
  ...pluginsChannels,
  ...paperChannels,
  ...aiChannels,
  ...tasksChannels,
  ...healthChannels,
  ...diagnosticsChannels,
  ...historyChannels,
  ...mediaChannels,
  ...categoriesChannels,
  ...profilesChannels,
  ...scannerChannels,
  ...importChannels,
  ...settingsChannels,
  ...systemChannels,
  ...appChannels,
  ...updateChannels,
  ...windowChannels
} satisfies Record<string, ChannelContract<z.ZodType, z.ZodType>>

export type ChannelName = keyof typeof channels
export type ChannelInput<K extends ChannelName> = z.input<(typeof channels)[K]['input']>
export type ChannelOutput<K extends ChannelName> = z.output<(typeof channels)[K]['output']>

export function isKnownChannel(name: string): name is ChannelName {
  return Object.hasOwn(channels, name)
}
