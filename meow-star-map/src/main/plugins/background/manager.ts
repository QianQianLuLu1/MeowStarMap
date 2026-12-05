import { utilityProcess, type UtilityProcess } from 'electron'
import type { PluginManifest } from '../../../shared/plugin-kernel/manifest'
import type { PluginStorageStore } from '../plugin-storage'
import type {
  BackgroundClass,
  BackgroundPluginDescriptor,
  HostToRuntimeMessage,
  RuntimeToHostMessage
} from './protocol'

interface ClassState {
  worker: UtilityProcess | null
  ready: boolean
  queue: HostToRuntimeMessage[]
  plugins: Map<string, BackgroundPluginDescriptor>
  restartTimer: NodeJS.Timeout | null
}

interface ManagerOptions {
  workerPath: string
  storage: PluginStorageStore
  getManifest(name: string): PluginManifest | undefined
  resolveEntry(name: string, entry: string): string
  log(message: string): void
}

const CLASSES: BackgroundClass[] = ['job', 'scheduled', 'service']
const RESTART_DELAY_MS = 1000

/**
 * hybrid 插件后台进程管理：按 job / scheduled / service 三类共享进程，
 * 每个进程可加载多个插件；storage 走宿主 RPC，进程退出自动重启。
 */
export class PluginBackgroundManager {
  private states: Record<BackgroundClass, ClassState> = {
    job: emptyState(),
    scheduled: emptyState(),
    service: emptyState()
  }
  private pluginClass = new Map<string, BackgroundClass>()
  private disposed = false

  constructor(private readonly options: ManagerOptions) {}

  start(manifest: PluginManifest): void {
    if (manifest.type !== 'hybrid' || !manifest.background) return
    if (this.pluginClass.has(manifest.name)) return
    const mode = manifest.background.mode
    const entry = manifest.background.entry
    const descriptor: BackgroundPluginDescriptor = {
      name: manifest.name,
      entry: this.options.resolveEntry(manifest.name, entry),
      manifest
    }
    const state = this.states[mode]
    state.plugins.set(manifest.name, descriptor)
    this.pluginClass.set(manifest.name, mode)
    this.ensureProcess(mode)
    this.send(mode, { type: 'start', plugin: descriptor })
  }

  stop(name: string): void {
    const mode = this.pluginClass.get(name)
    if (!mode) return
    this.pluginClass.delete(name)
    const state = this.states[mode]
    state.plugins.delete(name)
    this.send(mode, { type: 'stop', name })
    if (state.plugins.size === 0) this.disposeClass(mode)
  }

  setEnabled(name: string, enabled: boolean): void {
    if (!enabled) {
      this.stop(name)
      return
    }
    const manifest = this.options.getManifest(name)
    if (manifest) this.start(manifest)
  }

  dispose(): void {
    this.disposed = true
    for (const mode of CLASSES) this.disposeClass(mode)
  }

  private ensureProcess(mode: BackgroundClass): void {
    const state = this.states[mode]
    if (state.worker || this.disposed) return
    if (state.restartTimer) {
      clearTimeout(state.restartTimer)
      state.restartTimer = null
    }
    const worker = utilityProcess.fork(this.options.workerPath, [mode], {
      serviceName: `plugin-runtime-${mode}`,
      stdio: 'pipe'
    })
    state.worker = worker
    state.ready = false
    state.queue = []
    worker.on('message', (message: unknown) => {
      if (state.worker === worker) this.onMessage(mode, message as RuntimeToHostMessage)
    })
    worker.on('exit', (code: number) => this.onExit(mode, worker, code))
    this.options.log(`[plugin-bg:${mode}] started`)
  }

  private send(mode: BackgroundClass, message: HostToRuntimeMessage): void {
    const state = this.states[mode]
    if (!state.worker) return
    if (!state.ready) {
      state.queue.push(message)
      return
    }
    try {
      state.worker.postMessage(message)
    } catch (error) {
      this.options.log(`[plugin-bg:${mode}] post failed: ${String(error)}`)
    }
  }

  private onMessage(mode: BackgroundClass, message: RuntimeToHostMessage): void {
    const state = this.states[mode]
    switch (message.type) {
      case 'ready':
        state.ready = true
        for (const queued of state.queue.splice(0)) {
          try {
            state.worker?.postMessage(queued)
          } catch (error) {
            this.options.log(`[plugin-bg:${mode}] flush failed: ${String(error)}`)
          }
        }
        return
      case 'log':
        this.options.log(
          `[plugin-bg:${mode}]${message.plugin ? `[${message.plugin}]` : ''} ${message.message}`
        )
        return
      case 'error':
        this.options.log(`[plugin-bg:${mode}][${message.plugin}] ${message.message}`)
        return
      case 'storage-request':
        void this.handleStorage(mode, message)
        return
    }
  }

  private async handleStorage(
    mode: BackgroundClass,
    message: Extract<RuntimeToHostMessage, { type: 'storage-request' }>
  ): Promise<void> {
    const state = this.states[mode]
    try {
      let value: unknown
      if (message.op === 'get') value = this.options.storage.get(message.plugin, message.key ?? '')
      else if (message.op === 'set') {
        this.options.storage.set(message.plugin, message.key ?? '', message.value)
      } else {
        this.options.storage.remove(message.plugin, message.key ?? '')
      }
      state.worker?.postMessage({ type: 'storage-result', id: message.id, value })
    } catch (error) {
      state.worker?.postMessage({
        type: 'storage-result',
        id: message.id,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  private onExit(mode: BackgroundClass, worker: UtilityProcess, code: number): void {
    const state = this.states[mode]
    if (state.worker !== worker) return
    state.worker = null
    state.ready = false
    state.queue = []
    if (this.disposed || state.plugins.size === 0) return
    this.options.log(`[plugin-bg:${mode}] exited (${code})，准备重启`)
    state.restartTimer = setTimeout(() => {
      state.restartTimer = null
      if (this.disposed || state.plugins.size === 0) return
      this.ensureProcess(mode)
      for (const plugin of state.plugins.values()) {
        this.send(mode, { type: 'start', plugin })
      }
    }, RESTART_DELAY_MS)
  }

  private disposeClass(mode: BackgroundClass): void {
    const state = this.states[mode]
    if (state.restartTimer) {
      clearTimeout(state.restartTimer)
      state.restartTimer = null
    }
    const worker = state.worker
    state.worker = null
    state.ready = false
    state.queue = []
    if (!worker) return
    try {
      worker.postMessage({ type: 'dispose' } satisfies HostToRuntimeMessage)
    } catch {
      // 进程已退出
    }
    setTimeout(() => worker.kill(), 500)
  }
}

function emptyState(): ClassState {
  return {
    worker: null,
    ready: false,
    queue: [],
    plugins: new Map(),
    restartTimer: null
  }
}
