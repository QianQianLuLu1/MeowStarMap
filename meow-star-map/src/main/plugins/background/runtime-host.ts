/**
 * hybrid 插件后台运行时（utilityProcess 入口）。
 * 进程由宿主按 job/scheduled/service 三类启动；插件代码直接加载到进程内，
 * 能力调用（当前为 storage）经 parentPort 回主进程校验。
 */
import { pathToFileURL } from 'node:url'
import type { PluginManifest } from '../../../shared/plugin-kernel/manifest'
import type {
  BackgroundPluginDescriptor,
  HostToRuntimeMessage,
  RuntimeToHostMessage
} from './protocol'

interface BackgroundContext {
  manifest: PluginManifest
  log(level: 'info' | 'warn' | 'error', message: string): void
  storage: {
    get<T = unknown>(key: string): Promise<T | null>
    set(key: string, value: unknown): Promise<void>
    remove(key: string): Promise<void>
  }
}

interface LoadedPlugin {
  deactivate?: () => void | Promise<void>
}

const loaded = new Map<string, LoadedPlugin>()
const storagePending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>()
let storageSeq = 0

function post(message: RuntimeToHostMessage): void {
  process.parentPort?.postMessage(message)
}

function logFor(plugin: string | undefined, level: 'info' | 'warn' | 'error', message: string): void {
  post({ type: 'log', level, plugin, message })
}

function requestStorage(
  plugin: string,
  op: 'get' | 'set' | 'remove',
  key: string,
  value?: unknown
): Promise<unknown> {
  const id = ++storageSeq
  return new Promise((resolve, reject) => {
    storagePending.set(id, { resolve, reject })
    post({ type: 'storage-request', id, plugin, op, key, value })
  })
}

function contextFor(plugin: BackgroundPluginDescriptor): BackgroundContext {
  return {
    manifest: plugin.manifest,
    log: (level, message) => logFor(plugin.name, level, message),
    storage: {
      get: async <T = unknown>(key: string) =>
        (await requestStorage(plugin.name, 'get', key)) as T | null,
      set: async (key, value) => {
        await requestStorage(plugin.name, 'set', key, value)
      },
      remove: async (key) => {
        await requestStorage(plugin.name, 'remove', key)
      }
    }
  }
}

async function startPlugin(plugin: BackgroundPluginDescriptor): Promise<void> {
  if (loaded.has(plugin.name)) return
  try {
    const module = await import(pathToFileURL(plugin.entry).href)
    const activate = module.activate ?? module.default?.activate
    if (typeof activate !== 'function') {
      throw new Error('后台入口必须导出 activate(ctx)')
    }
    const deactivate = module.deactivate ?? module.default?.deactivate
    await activate(contextFor(plugin))
    loaded.set(plugin.name, {
      ...(typeof deactivate === 'function' ? { deactivate } : {})
    })
    logFor(plugin.name, 'info', '后台插件已启动')
  } catch (error) {
    post({
      type: 'error',
      plugin: plugin.name,
      message: error instanceof Error ? error.message : String(error)
    })
  }
}

async function stopPlugin(name: string): Promise<void> {
  const plugin = loaded.get(name)
  if (!plugin) return
  try {
    await plugin.deactivate?.()
  } catch (error) {
    logFor(name, 'warn', `后台插件停用失败: ${String(error)}`)
  }
  loaded.delete(name)
}

process.parentPort?.on('message', (event: { data: unknown }) => {
  const message = event.data as HostToRuntimeMessage
  switch (message.type) {
    case 'start':
      void startPlugin(message.plugin)
      return
    case 'stop':
      void stopPlugin(message.name)
      return
    case 'storage-result': {
      const pending = storagePending.get(message.id)
      if (!pending) return
      storagePending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error))
      else pending.resolve(message.value)
      return
    }
    case 'dispose':
      void Promise.all([...loaded.keys()].map(stopPlugin)).finally(() => process.exit(0))
      return
  }
})

post({ type: 'ready' })
