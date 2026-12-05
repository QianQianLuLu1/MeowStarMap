import type { PluginManifest } from '../../../shared/plugin-kernel/manifest'

export type BackgroundClass = 'job' | 'scheduled' | 'service'

export interface BackgroundPluginDescriptor {
  name: string
  /** 后台入口绝对路径 */
  entry: string
  manifest: PluginManifest
}

export type BackgroundStorageOp = 'get' | 'set' | 'remove'

export type HostToRuntimeMessage =
  | { type: 'start'; plugin: BackgroundPluginDescriptor }
  | { type: 'stop'; name: string }
  | { type: 'storage-result'; id: number; value?: unknown; error?: string }
  | { type: 'dispose' }

export type RuntimeToHostMessage =
  | { type: 'ready' }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; plugin?: string; message: string }
  | {
      type: 'storage-request'
      id: number
      plugin: string
      op: BackgroundStorageOp
      key?: string
      value?: unknown
    }
  | { type: 'error'; plugin: string; message: string }
