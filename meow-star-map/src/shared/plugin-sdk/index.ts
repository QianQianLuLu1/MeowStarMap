import type { ComponentType } from 'react'
import { isKnownChannel, type ChannelInput, type ChannelName, type ChannelOutput } from '../contracts/index'
import type { PluginManifest } from '../plugin-kernel/manifest'

export interface PageContribution {
  id: string
  title: string
  component: ComponentType
}

export interface SidebarEntryContribution {
  pageId: string
  label: string
  order?: number
}

/** 契约调用的渲染层入口（窗口桥由 preload 注入） */
export async function invoke<K extends ChannelName>(
  channel: K,
  input: ChannelInput<K>
): Promise<ChannelOutput<K>> {
  const bridge = window.msm
  if (!bridge) throw new Error('主进程桥接不可用（preload 未注入）')
  if (!isKnownChannel(channel)) throw new Error(`未知通道: ${String(channel)}`)
  return (await bridge.call(channel, input)) as ChannelOutput<K>
}

export interface RendererPluginContext {
  manifest: PluginManifest
  registerPage(page: PageContribution): void
  registerSidebarEntry(entry: SidebarEntryContribution): void
  invoke: typeof invoke
}

export interface RendererPlugin {
  manifest: PluginManifest
  activate(ctx: RendererPluginContext): void | Promise<void>
  deactivate?(): void
}
