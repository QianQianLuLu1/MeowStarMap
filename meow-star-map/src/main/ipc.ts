import { ipcMain } from 'electron'
import { z } from 'zod'
import { channels, isKnownChannel, type ChannelName } from '../shared/contracts/index'
import type { PluginInstallResult } from '../shared/contracts/domains/plugins'
import { CONTRACT_CALL } from '../shared/contracts/registry'
import type { PluginManifest } from '../shared/plugin-kernel/manifest'
import type { HealthMonitor } from './plugins/health'
import type { PluginHost } from './plugins/host'

export interface PluginServices {
  /** 弹文件选择框并从 zip 安装；用户取消返回 cancelled */
  install(): Promise<PluginInstallResult>
  uninstall(name: string): void
  readEntry(name: string): { source: string; manifest: PluginManifest }
}

export interface IpcDeps {
  host: PluginHost
  monitor: HealthMonitor
  plugins: PluginServices
  /** 主进程日志（冒烟模式据此观察 ui-ready） */
  log: (message: string) => void
}

type ParsedInput<K extends ChannelName> = z.output<(typeof channels)[K]['input']>

function run(deps: IpcDeps, channel: ChannelName, input: unknown): unknown {
  switch (channel) {
    case 'plugins:list':
      return deps.host.list()
    case 'plugins:set-enabled': {
      const { name, enabled } = input as ParsedInput<'plugins:set-enabled'>
      return deps.host.setEnabled(name, enabled)
    }
    case 'plugins:install':
      return deps.plugins.install()
    case 'plugins:uninstall': {
      const { name } = input as ParsedInput<'plugins:uninstall'>
      deps.plugins.uninstall(name)
      return { ok: true as const }
    }
    case 'plugins:read-entry': {
      const { name } = input as ParsedInput<'plugins:read-entry'>
      return deps.plugins.readEntry(name)
    }
    case 'health:ui-ready': {
      const { plugin } = input as ParsedInput<'health:ui-ready'>
      deps.monitor.markReady(plugin)
      deps.log(`[health] ui-ready received plugin=${plugin}`)
      return { ok: true }
    }
    case 'health:plugin-error': {
      const { plugin, message } = input as ParsedInput<'health:plugin-error'>
      // 异常已确定，无需再等心跳
      deps.monitor.markReady(plugin)
      const action = deps.host.markAbnormal(plugin, message)
      deps.log(`[health] plugin-error plugin=${plugin} action=${action}`)
      return { action }
    }
  }
}

/**
 * 统一契约通道：入参/出参均按契约表校验后才送达实现。
 * 校验失败或实现抛错时 invoke 端收到 rejected Promise。
 */
export function registerContractHandlers(deps: IpcDeps): void {
  ipcMain.handle(CONTRACT_CALL, async (_event, channel: unknown, input: unknown) => {
    if (typeof channel !== 'string' || !isKnownChannel(channel)) {
      throw new Error(`未知通道: ${String(channel)}`)
    }
    const contract = channels[channel]
    const parsedInput = contract.input.safeParse(input)
    if (!parsedInput.success) {
      throw new Error(`通道 ${channel} 入参非法: ${z.prettifyError(parsedInput.error)}`)
    }
    const result = await run(deps, channel, parsedInput.data)
    const parsedOutput = contract.output.safeParse(result)
    if (!parsedOutput.success) {
      deps.log(
        `[ipc] 通道 ${channel} 出参不符合契约: ${z.prettifyError(parsedOutput.error)}`
      )
      throw new Error(`通道 ${channel} 出参不符合契约`)
    }
    return parsedOutput.data
  })
}
