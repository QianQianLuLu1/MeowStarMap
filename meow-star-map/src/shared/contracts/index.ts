import type { z } from 'zod'
import { appChannels } from './domains/app'
import { categoriesChannels } from './domains/categories'
import { healthChannels } from './domains/health'
import { importChannels } from './domains/import'
import { mediaChannels } from './domains/media'
import { pluginsChannels } from './domains/plugins'
import { scannerChannels } from './domains/scanner'
import { updateChannels } from './domains/update'
import { windowChannels } from './domains/window'
import type { ChannelContract } from './registry'

/** 契约通道总表（新增域时在此汇总；键即通道名） */
export const channels = {
  ...pluginsChannels,
  ...healthChannels,
  ...mediaChannels,
  ...categoriesChannels,
  ...scannerChannels,
  ...importChannels,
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
