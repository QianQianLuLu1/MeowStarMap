// @core-change: 后台插件管理器转发 paper.read 查询到宿主主进程令牌服务。
import { utilityProcess, type UtilityProcess } from 'electron'
import type { PluginManifest } from '../../../shared/plugin-kernel/manifest'
import { listLanAddresses } from '../../sync/lan-addresses'
import { LocalSyncServer } from '../../sync/local-server'
import type { BrowserTlsIdentityService } from '../../sync/browser-tls-identity'
import type { BrowserServiceRegistry } from '../browser-services'
import type { TlsIdentityService } from '../../sync/tls-identity'
import type { PluginStorageStore } from '../plugin-storage'
import type { PluginIdentityService } from '../identity'
import type { PluginWsClientService } from '../ws-client'
import type { NetworkProbeService } from '../probe/probe-service'
import type { PluginFilesService } from './files-service'
import type { PluginLibraryImportService } from './library-import-service'
import type { PluginMediaService } from './media-service'
import { effectiveBackgroundMode } from './protocol'
import type {
  BackgroundClass,
  BackgroundLibraryImportInput,
  BackgroundLibraryListInput,
  BackgroundPaperNotebookResult,
  BackgroundPaperSuitListResult,
  BackgroundPluginDescriptor,
  BackgroundTaskUpdate,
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
  tls: TlsIdentityService
  browserTls: BrowserTlsIdentityService
  browserServices: BrowserServiceRegistry
  mediaService: PluginMediaService
  libraryImport: PluginLibraryImportService
  files: PluginFilesService
  identity: PluginIdentityService
  ws: PluginWsClientService
  probe: NetworkProbeService
  /** 宿主叠纸账号服务：为后台插件代查数据，不向插件暴露令牌 */
  paper: {
    notebook(): Promise<BackgroundPaperNotebookResult>
    suitList(): Promise<BackgroundPaperSuitListResult>
  }
  isMediaPath(filePath: string): boolean
  getManifest(name: string): PluginManifest | undefined
  resolveEntry(name: string, entry: string): string
  /** 首次监听前征求用户同意；结果按插件版本持久化 */
  approveListen(name: string, version: string): Promise<boolean>
  /** 浏览器服务需额外安装本地根证书，单独征求同意 */
  approveBrowserListen(name: string, version: string): Promise<boolean>
  /** 插件长任务进度（宿主转发到任务页） */
  onTask(task: BackgroundTaskUpdate): void
  /** 插件瞬时通知（宿主渲染为自动消失的轻提示） */
  onNotice?(notice: { plugin: string; message: string }): void
  /** 插件后台主动推送给自身渲染层的事件 */
  onPluginEvent(event: { plugin: string; name: string; payload: unknown }): void
  log(message: string): void
  /** on-demand 后台空闲回收时间（测试用） */
  onDemandIdleMs?: number
}

function normalizeOrigins(values: string[] | undefined): string[] {
  if (!values) return []
  const origins = new Set<string>()
  for (const value of values.slice(0, 20)) {
    let url: URL
    try {
      url = new URL(value)
    } catch {
      throw new Error(`无效的网页 Origin：${value}`)
    }
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin !== value) {
      throw new Error(`网页 Origin 必须是 http(s)://host[:port]：${value}`)
    }
    origins.add(value)
  }
  return [...origins]
}

function listenerKey(plugin: string, listenerId: string): string {
  return `${plugin}\u0000${listenerId}`
}

function normalizeLibraryIds(value: unknown): number[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 500) {
    throw new Error('媒体 id 列表不合法（1–500 个）')
  }
  const ids = new Set<number>()
  for (const item of value) {
    if (!Number.isSafeInteger(item) || (item as number) <= 0) throw new Error('媒体 id 不合法')
    ids.add(item as number)
  }
  return [...ids]
}

const CLASSES: BackgroundClass[] = ['job', 'scheduled', 'service', 'on-demand']
const RESTART_DELAY_MS = 1000
const HANDLER_TIMEOUT_MS = 30_000
const ON_DEMAND_START_TIMEOUT_MS = 30_000
const ON_DEMAND_IDLE_MS = 5 * 60_000


/**
 * hybrid 插件后台进程管理：按 job / scheduled / service / on-demand 四类共享进程，
 * 每个进程可加载多个插件；storage 走宿主 RPC，进程退出自动重启。
 * on-demand 仅在调用 handler 时拉起，无进行中调用/任务时空闲回收进程。
 */
export class PluginBackgroundManager {
  private states: Record<BackgroundClass, ClassState> = {
    job: emptyState(),
    scheduled: emptyState(),
    service: emptyState(),
    'on-demand': emptyState()
  }
  private pluginClass = new Map<string, BackgroundClass>()
  private scheduleTimers = new Map<string, NodeJS.Timeout>()
  private readonly onDemandIdleMs: number
  /** 已启用的 on-demand 插件描述（未拉起也保留，供首次调用时启动） */
  private readonly onDemandPlugins = new Map<string, BackgroundPluginDescriptor>()
  private readonly onDemandActivated = new Set<string>()
  private readonly onDemandStarting = new Map<string, Promise<void>>()
  private readonly onDemandPending = new Map<
    string,
    { resolve: () => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
  >()
  private readonly onDemandInflight = new Map<string, number>()
  private onDemandIdleTimer: NodeJS.Timeout | null = null
  private readonly listeners = new Map<
    string,
    {
      server: LocalSyncServer
      plugin: string
      listenerId: string
      browser: boolean
      loopback: boolean
    }
  >()
  private disposed = false
  private handlerSeq = 0
  private readonly pendingHandlers = new Map<
    number,
    {
      plugin: string
      resolve: (value: unknown) => void
      reject: (error: Error) => void
      timer: NodeJS.Timeout
    }
  >()
  private readonly lastTasks = new Map<string, BackgroundTaskUpdate>()

  constructor(private readonly options: ManagerOptions) {
    this.onDemandIdleMs = options.onDemandIdleMs ?? ON_DEMAND_IDLE_MS
  }

  start(manifest: PluginManifest): void {
    if (
      (manifest.type !== 'hybrid' && manifest.type !== 'main-process') ||
      !manifest.background
    ) {
      return
    }
    if (this.pluginClass.has(manifest.name)) return
    const resolved = effectiveBackgroundMode(manifest)
    const mode = resolved.mode
    if (resolved.legacyScheduled) {
      this.options.log(
        `[plugin-bg] ${manifest.name} 的 background.mode=scheduled 未声明 schedule，已按 on-demand 处理；请更新清单为 mode: on-demand`
      )
    }
    const entry = manifest.background.entry
    const descriptor: BackgroundPluginDescriptor = {
      name: manifest.name,
      entry: this.options.resolveEntry(manifest.name, entry),
      manifest
    }
    this.pluginClass.set(manifest.name, mode)
    if (mode === 'on-demand') {
      this.onDemandPlugins.set(manifest.name, descriptor)
      return
    }
    const state = this.states[mode]
    state.plugins.set(manifest.name, descriptor)
    this.ensureProcess(mode)
    this.send(mode, { type: 'start', plugin: descriptor })
    const schedule = manifest.background.schedule
    if (mode === 'scheduled' && schedule) {
      const timer = setInterval(
        () => this.restartScheduled(descriptor),
        schedule.intervalMinutes * 60_000
      )
      timer.unref()
      this.scheduleTimers.set(manifest.name, timer)
    }
  }

  stop(name: string): void {
    const mode = this.pluginClass.get(name)
    if (!mode) return
    this.pluginClass.delete(name)
    this.rejectHandlers(name, '插件已停止')
    this.lastTasks.delete(name)
    const timer = this.scheduleTimers.get(name)
    if (timer) {
      clearInterval(timer)
      this.scheduleTimers.delete(name)
    }
    const state = this.states[mode]
    if (mode === 'on-demand') {
      this.onDemandPlugins.delete(name)
      this.onDemandActivated.delete(name)
      this.onDemandInflight.delete(name)
      this.onDemandStarting.delete(name)
      const pending = this.onDemandPending.get(name)
      if (pending) {
        clearTimeout(pending.timer)
        this.onDemandPending.delete(name)
        pending.reject(new Error('插件已停止'))
      }
      state.plugins.delete(name)
      this.closePluginListeners(name)
      this.options.ws.forget(name)
      if (state.worker) this.send(mode, { type: 'stop', name })
      if (state.plugins.size === 0) {
        this.clearOnDemandIdleTimer()
        this.disposeClass(mode)
      }
      return
    }
    state.plugins.delete(name)
    this.closePluginListeners(name)
    this.options.ws.forget(name)
    this.send(mode, { type: 'stop', name })
    if (state.plugins.size === 0) this.disposeClass(mode)
  }

  isRunning(name: string): boolean {
    const mode = this.pluginClass.get(name)
    if (!mode) return false
    if (mode === 'on-demand') {
      return this.onDemandActivated.has(name) && this.states[mode].plugins.has(name)
    }
    return this.states[mode].plugins.has(name)
  }

  /** 宿主主动向后台插件推送消息（WebSocket 事件等）；插件未运行时丢弃 */
  sendToPlugin(plugin: string, message: HostToRuntimeMessage): void {
    const mode = this.pluginClass.get(plugin)
    if (!mode) return
    if (mode === 'on-demand' && !this.isRunning(plugin)) return
    this.send(mode, message)
  }

  private dispatchHandler(
    mode: BackgroundClass,
    plugin: string,
    name: string,
    payload?: unknown,
    timeoutMs = HANDLER_TIMEOUT_MS
  ): Promise<unknown> {
    const id = ++this.handlerSeq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingHandlers.delete(id)
        reject(new Error(`handler 调用超时（${timeoutMs / 1000}s）：${name}`))
      }, timeoutMs)
      timer.unref()
      this.pendingHandlers.set(id, { plugin, resolve, reject, timer })
      this.send(mode, { type: 'handler-call', id, plugin, name, payload })
    })
  }

  /** 调用后台插件注册的 handler；on-demand 首次调用按需拉起，超时或插件停止都会 reject */
  callHandler(
    plugin: string,
    name: string,
    payload?: unknown,
    options?: { timeoutMs?: number }
  ): Promise<unknown> {
    const mode = this.pluginClass.get(plugin)
    if (!mode) return Promise.reject(new Error(`插件后台未运行：${plugin}`))
    const timeoutMs = options?.timeoutMs ?? HANDLER_TIMEOUT_MS
    if (mode !== 'on-demand') {
      return this.dispatchHandler(mode, plugin, name, payload, timeoutMs)
    }
    this.clearOnDemandIdleTimer()
    this.onDemandInflight.set(plugin, (this.onDemandInflight.get(plugin) ?? 0) + 1)
    return this.ensureOnDemandStarted(plugin)
      .then(() => this.dispatchHandler('on-demand', plugin, name, payload, timeoutMs))
      .finally(() => {
        const remaining = (this.onDemandInflight.get(plugin) ?? 1) - 1
        if (remaining > 0) this.onDemandInflight.set(plugin, remaining)
        else this.onDemandInflight.delete(plugin)
        this.scheduleOnDemandIdleIfIdle()
      })
  }

  /** 当前运行中与失败待处理的插件长任务 */
  listTasks(): BackgroundTaskUpdate[] {
    return [...this.lastTasks.values()]
      .filter((task) => task.state === 'running' || task.state === 'error')
      .map((task) => ({ ...task }))
  }

  /** 请求插件取消当前长任务，并立即向任务页标记为已取消 */
  cancelTask(name: string): void {
    const mode = this.pluginClass.get(name)
    if (!mode) return
    if (mode === 'on-demand' && !this.isRunning(name)) return
    this.send(mode, { type: 'task-cancel', plugin: name })
    const last = this.lastTasks.get(name)
    if (!last || last.state !== 'running') return
    const cancelled: BackgroundTaskUpdate = {
      ...last,
      message: '已取消',
      state: 'cancelled'
    }
    this.lastTasks.set(name, cancelled)
    if (mode === 'on-demand') this.scheduleOnDemandIdleIfIdle()
    this.options.onTask(cancelled)
  }

  /** 移除已结束（失败等）的任务记录；运行中任务不能关闭 */
  dismissTask(name: string): void {
    if (this.lastTasks.get(name)?.state === 'running') return
    this.lastTasks.delete(name)
  }

  listenInfo(name: string): Array<{
    listenerId: string
    transport: 'https'
    tls: 'sync' | 'browser'
    port: number
    addresses: string[]
    fingerprintSha256: string
  }> {
    const result = []
    for (const entry of this.listeners.values()) {
      if (entry.plugin !== name) continue
      try {
        const tls = entry.browser ? this.options.browserTls : this.options.tls
        result.push({
          listenerId: entry.listenerId,
          transport: 'https' as const,
          tls: entry.browser ? ('browser' as const) : ('sync' as const),
          port: entry.server.listenPort,
          addresses: entry.loopback ? ['127.0.0.1'] : lanAddresses(),
          fingerprintSha256: tls.getOrCreate().fingerprintSha256
        })
      } catch {
        // TLS 初始化失败时跳过该监听器
      }
    }
    return result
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
    this.closeAllListeners()
    this.rejectHandlers(null, '插件后台已关闭')
    this.lastTasks.clear()
    for (const timer of this.scheduleTimers.values()) clearInterval(timer)
    this.scheduleTimers.clear()
    this.clearOnDemandIdleTimer()
    for (const pending of this.onDemandPending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error('插件后台已关闭'))
    }
    this.onDemandPending.clear()
    this.onDemandStarting.clear()
    this.onDemandPlugins.clear()
    this.onDemandActivated.clear()
    this.onDemandInflight.clear()
    for (const mode of CLASSES) this.disposeClass(mode)
  }

  private clearOnDemandIdleTimer(): void {
    if (this.onDemandIdleTimer) {
      clearTimeout(this.onDemandIdleTimer)
      this.onDemandIdleTimer = null
    }
  }

  private onDemandBusy(): boolean {
    for (const name of this.states['on-demand'].plugins.keys()) {
      if ((this.onDemandInflight.get(name) ?? 0) > 0) return true
      if (this.lastTasks.get(name)?.state === 'running') return true
    }
    return false
  }

  private scheduleOnDemandIdleIfIdle(): void {
    this.clearOnDemandIdleTimer()
    const state = this.states['on-demand']
    if (this.disposed || state.plugins.size === 0 || this.onDemandBusy()) return
    const timer = setTimeout(() => {
      this.onDemandIdleTimer = null
      if (this.onDemandBusy()) {
        this.scheduleOnDemandIdleIfIdle()
        return
      }
      this.recycleOnDemandProcess()
    }, this.onDemandIdleMs)
    timer.unref()
    this.onDemandIdleTimer = timer
  }

  private recycleOnDemandProcess(): void {
    const state = this.states['on-demand']
    if (state.plugins.size === 0) return
    for (const name of state.plugins.keys()) {
      this.rejectHandlers(name, '插件后台空闲已回收')
      this.onDemandActivated.delete(name)
      this.onDemandInflight.delete(name)
      this.lastTasks.delete(name)
      this.closePluginListeners(name)
      this.options.ws.forget(name)
    }
    state.plugins.clear()
    this.disposeClass('on-demand')
  }

  private settleOnDemandActivation(name: string, error?: Error): void {
    const pending = this.onDemandPending.get(name)
    if (!pending) return
    clearTimeout(pending.timer)
    this.onDemandPending.delete(name)
    if (error) pending.reject(error)
    else pending.resolve()
  }

  private ensureOnDemandStarted(name: string): Promise<void> {
    if (this.pluginClass.get(name) !== 'on-demand') return Promise.resolve()
    if (this.onDemandActivated.has(name) && this.states['on-demand'].worker) {
      return Promise.resolve()
    }
    const existing = this.onDemandStarting.get(name)
    if (existing) return existing
    const descriptor = this.onDemandPlugins.get(name)
    if (!descriptor) return Promise.reject(new Error(`插件后台未运行：${name}`))
    const state = this.states['on-demand']
    state.plugins.set(name, descriptor)
    this.ensureProcess('on-demand')
    const startPromise = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        const pending = this.onDemandPending.get(name)
        if (!pending) return
        this.onDemandPending.delete(name)
        state.plugins.delete(name)
        this.onDemandActivated.delete(name)
        if (state.plugins.size === 0) this.disposeClass('on-demand')
        reject(new Error(`插件后台启动超时：${name}`))
      }, ON_DEMAND_START_TIMEOUT_MS)
      timer.unref()
      this.onDemandPending.set(name, { resolve, reject, timer })
    })
    const tracked = startPromise.finally(() => {
      if (this.onDemandStarting.get(name) === tracked) this.onDemandStarting.delete(name)
    })
    this.onDemandStarting.set(name, tracked)
    this.send('on-demand', { type: 'start', plugin: descriptor })
    return tracked
  }

  private rejectHandlers(plugin: string | null, message: string): void {
    for (const [id, pending] of this.pendingHandlers) {
      if (plugin !== null && pending.plugin !== plugin) continue
      clearTimeout(pending.timer)
      this.pendingHandlers.delete(id)
      pending.reject(new Error(message))
    }
  }

  private restartScheduled(plugin: BackgroundPluginDescriptor): void {
    const mode = this.pluginClass.get(plugin.name)
    if (mode !== 'scheduled') return
    this.send(mode, { type: 'stop', name: plugin.name })
    setTimeout(() => {
      if (this.pluginClass.get(plugin.name) !== 'scheduled') return
      this.send(mode, { type: 'start', plugin })
    }, 100).unref()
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
      case 'activated':
        if (mode === 'on-demand') {
          if (
            this.pluginClass.get(message.plugin) !== 'on-demand' ||
            !this.states['on-demand'].plugins.has(message.plugin)
          ) {
            return
          }
          this.onDemandActivated.add(message.plugin)
          this.settleOnDemandActivation(message.plugin)
          return
        }
        if (this.pluginClass.get(message.plugin) === 'job') this.stop(message.plugin)
        return
      case 'log':
        this.options.log(
          `[plugin-bg:${mode}]${message.plugin ? `[${message.plugin}]` : ''} ${message.message}`
        )
        return
      case 'error':
        this.options.log(`[plugin-bg:${mode}][${message.plugin}] ${message.message}`)
        if (mode === 'on-demand' && this.onDemandPending.has(message.plugin)) {
          this.settleOnDemandActivation(message.plugin, new Error(message.message))
          const state = this.states['on-demand']
          state.plugins.delete(message.plugin)
          this.onDemandActivated.delete(message.plugin)
          if (state.plugins.size === 0) this.disposeClass('on-demand')
        }
        return
      case 'handlers':
        this.options.log(`[plugin-bg:${mode}][${message.plugin}] handlers: ${message.names.join(', ')}`)
        return
      case 'handler-result': {
        const pending = this.pendingHandlers.get(message.id)
        if (!pending) return
        this.pendingHandlers.delete(message.id)
        clearTimeout(pending.timer)
        if (message.error) pending.reject(new Error(message.error))
        else pending.resolve(message.value)
        return
      }
      case 'task-update':
        this.lastTasks.set(message.task.plugin, message.task)
        if (this.pluginClass.get(message.task.plugin) === 'on-demand') {
          if (message.task.state === 'running') this.clearOnDemandIdleTimer()
          else this.scheduleOnDemandIdleIfIdle()
        }
        this.options.onTask(message.task)
        return
      case 'notice':
        this.options.onNotice?.({ plugin: message.plugin, message: message.message })
        return
      case 'plugin-event':
        this.options.onPluginEvent({
          plugin: message.plugin,
          name: message.name,
          payload: message.payload
        })
        return
      case 'storage-request':
        void this.handleStorage(mode, message)
        return
      case 'tls-request':
        this.handleTls(mode, message)
        return
      case 'server-start':
        void this.handleServerStart(mode, message)
        return
      case 'library-request':
        void this.handleLibrary(mode, message)
        return
      case 'files-request':
        this.handleFiles(mode, message)
        return
      case 'identity-request':
        this.handleIdentity(mode, message)
        return
      case 'probe-request':
        void this.handleProbe(mode, message)
        return
      case 'paper-request':
        void this.handlePaperRequest(mode, message)
        return
      case 'ws-open-request':
        void this.handleWsOpen(mode, message)
        return
      case 'ws-send-request':
        this.handleWsSend(mode, message)
        return
      case 'ws-close-request':
        this.handleWsClose(mode, message)
        return
      case 'http-response':
        this.listeners
          .get(listenerKey(message.plugin, message.listenerId))
          ?.server.handleResponse(message.id, message.response)
        return
      case 'ws-send':
        this.listeners
          .get(listenerKey(message.plugin, message.listenerId))
          ?.server.wsSend(message.connectionId, message.data)
        return
      case 'ws-close':
        this.listeners
          .get(listenerKey(message.plugin, message.listenerId))
          ?.server.wsClose(message.connectionId)
        return
    }
  }

  private async handleServerStart(
    mode: BackgroundClass,
    message: Extract<RuntimeToHostMessage, { type: 'server-start' }>
  ): Promise<void> {
    const state = this.states[mode]
    try {
      const manifest = this.options.getManifest(message.plugin)
      if (!manifest) throw new Error(`插件未注册：${message.plugin}`)
      if (!manifest.permissions.includes('net.listen')) {
        throw new Error('插件未声明 net.listen 权限')
      }
      const listenerId = message.listenerId || 'default'
      if (!/^[a-zA-Z0-9._-]{1,32}$/.test(listenerId)) {
        throw new Error('监听器 id 只允许字母/数字/._-，最长 32 字符')
      }
      const declared =
        manifest.listeners.length > 0
          ? manifest.listeners.find((listener) => listener.id === listenerId)
          : undefined
      if (manifest.listeners.length > 0 && !declared) {
        throw new Error(`Listener 未在 manifest 中声明：${listenerId}`)
      }
      const browser = declared ? declared.tls === 'browser' : message.browser === true
      const approved = browser
        ? await this.options.approveBrowserListen(message.plugin, manifest.version)
        : await this.options.approveListen(message.plugin, manifest.version)
      if (!approved) {
        throw new Error(browser ? '用户未授权浏览器本地服务' : '用户未授权局域网监听')
      }
      if (browser) await this.options.browserTls.ensure()
      const origins = normalizeOrigins(declared ? declared.origins : message.origins)
      const key = listenerKey(message.plugin, listenerId)
      const existing = this.listeners.get(key)
      if (existing) {
        state.worker?.postMessage({
          type: 'server-result',
          requestId: message.requestId,
          listenerId,
          port: existing.server.listenPort,
          addresses: existing.loopback ? ['127.0.0.1'] : lanAddresses()
        } satisfies HostToRuntimeMessage)
        return
      }
      const bind = declared?.bind ?? message.bind ?? (browser ? 'loopback' : 'lan')
      const loopback = bind === 'loopback'
      const strictPort = declared?.strictPort ?? message.strictPort === true
      const requestedPort = declared?.port ?? message.port
      const server = new LocalSyncServer({
        plugin: message.plugin,
        listenerId,
        tls: browser ? this.options.browserTls : this.options.tls,
        ...(loopback ? { host: '127.0.0.1' } : {}),
        ...(origins.length > 0 ? { corsOrigins: new Set(origins) } : {}),
        ...(strictPort ? { strictPort: true } : {}),
        isMediaPath: (filePath) => this.options.isMediaPath(filePath),
        allowMedia: manifest.permissions.includes('library.read'),
        resolveThumbnail: (mediaId, quality) =>
          this.options.mediaService.thumbnail(mediaId, quality),
        sendToPlugin: (event) => this.send(mode, event),
        log: (line) => this.options.log(line)
      })
      const port = await server.start(requestedPort)
      this.listeners.set(key, {
        server,
        plugin: message.plugin,
        listenerId,
        browser,
        loopback
      })
      if (browser && (declared?.discoverable ?? true)) {
        this.options.browserServices.register({
          plugin: message.plugin,
          listenerId,
          version: manifest.version,
          title: manifest.description ?? manifest.name,
          url: `https://${loopback ? '127.0.0.1' : (lanAddresses()[0] ?? '127.0.0.1')}:${port}`,
          transports: ['https'],
          origins,
          auth: 'plugin'
        })
      }
      state.worker?.postMessage({
        type: 'server-result',
        requestId: message.requestId,
        listenerId,
        port,
        addresses: loopback ? ['127.0.0.1'] : lanAddresses()
      } satisfies HostToRuntimeMessage)
    } catch (error) {
      state.worker?.postMessage({
        type: 'server-result',
        requestId: message.requestId,
        error: error instanceof Error ? error.message : String(error)
      } satisfies HostToRuntimeMessage)
    }
  }

  private async handleLibrary(
    mode: BackgroundClass,
    message: Extract<RuntimeToHostMessage, { type: 'library-request' }>
  ): Promise<void> {
    const state = this.states[mode]
    try {
      const manifest = this.options.getManifest(message.plugin)
      if (!manifest) throw new Error(`插件未注册：${message.plugin}`)
      const destructive = message.op === 'permanent-delete' || message.op === 'empty-trash'
      const readOnly = message.op === 'list' || message.op === 'get' || message.op === 'get-many' || message.op === 'count'
      const write = !readOnly
      const permission =
        message.op === 'import'
          ? 'library.import'
          : destructive
            ? 'library.delete'
            : write
              ? 'library.write'
              : 'library.read'
      if (!manifest.permissions.includes(permission)) {
        throw new Error(`插件未声明 ${permission} 权限`)
      }
      const input = (message.input ?? {}) as Record<string, unknown>
      let value: unknown
      if (message.op === 'list') {
        value = this.options.mediaService.list(input as BackgroundLibraryListInput)
      } else if (message.op === 'get') {
        if (typeof input.id !== 'number') throw new Error('无效的媒体 id')
        value = this.options.mediaService.get(input.id)
      } else if (message.op === 'get-many') {
        if (!Array.isArray(input.ids) || input.ids.length === 0 || input.ids.length > 500) {
          throw new Error('媒体 id 列表不合法（1–500 个）')
        }
        value = this.options.mediaService.getMany(
          input.ids.filter((id): id is number => typeof id === 'number')
        )
      } else if (message.op === 'count') {
        value = this.options.mediaService.count()
      } else if (message.op === 'trash') {
        value = await this.options.mediaService.trash(normalizeLibraryIds(input.ids))
      } else if (message.op === 'restore') {
        value = await this.options.mediaService.restore(normalizeLibraryIds(input.ids))
      } else if (message.op === 'rename') {
        if (!Number.isSafeInteger(input.id) || (input.id as number) <= 0) {
          throw new Error('无效的媒体 id')
        }
        if (typeof input.fileName !== 'string') throw new Error('无效的文件名')
        value = await this.options.mediaService.rename(input.id as number, input.fileName)
      } else if (message.op === 'transfer') {
        const ids = normalizeLibraryIds(input.ids)
        if (input.mode !== 'copy' && input.mode !== 'move') throw new Error('无效的移动模式')
        if (typeof input.targetDir !== 'string' || input.targetDir.length === 0 || input.targetDir.length > 4096) {
          throw new Error('无效的目标目录')
        }
        value = await this.options.mediaService.transfer(ids, input.mode, input.targetDir)
      } else if (message.op === 'import') {
        value = await this.options.libraryImport.import(
          message.plugin,
          input as unknown as BackgroundLibraryImportInput
        )
      } else if (message.op === 'permanent-delete') {
        value = await this.options.mediaService.permanentDelete(
          normalizeLibraryIds(input.ids),
          input.skipSystemTrash === true
        )
      } else {
        value = await this.options.mediaService.emptyTrash(input.skipSystemTrash === true)
      }
      state.worker?.postMessage({
        type: 'library-result',
        id: message.id,
        value
      } satisfies HostToRuntimeMessage)
    } catch (error) {
      state.worker?.postMessage({
        type: 'library-result',
        id: message.id,
        error: error instanceof Error ? error.message : String(error)
      } satisfies HostToRuntimeMessage)
    }
  }

  private handleFiles(
    mode: BackgroundClass,
    message: Extract<RuntimeToHostMessage, { type: 'files-request' }>
  ): void {
    const state = this.states[mode]
    try {
      const manifest = this.options.getManifest(message.plugin)
      if (!manifest) throw new Error(`插件未注册：${message.plugin}`)
      const write =
        message.op === 'write' || message.op === 'append' || message.op === 'remove'
      if (!manifest.permissions.includes(write ? 'files.write' : 'files.read')) {
        throw new Error(write ? '插件未声明 files.write 权限' : '插件未声明 files.read 权限')
      }
      const rel = message.path ?? ''
      let value: unknown
      if (message.op === 'list') value = this.options.files.list(message.plugin, rel)
      else if (message.op === 'stat') value = this.options.files.stat(message.plugin, rel)
      else if (message.op === 'read') value = this.options.files.readBase64(message.plugin, rel)
      else if (message.op === 'write') {
        if (typeof message.dataBase64 !== 'string') throw new Error('缺少写入数据')
        this.options.files.writeBase64(message.plugin, rel, message.dataBase64)
      } else if (message.op === 'append') {
        if (typeof message.dataBase64 !== 'string') throw new Error('缺少追加数据')
        this.options.files.appendBase64(message.plugin, rel, message.dataBase64)
      } else {
        this.options.files.remove(message.plugin, rel)
      }
      state.worker?.postMessage({
        type: 'files-result',
        id: message.id,
        value
      } satisfies HostToRuntimeMessage)
    } catch (error) {
      state.worker?.postMessage({
        type: 'files-result',
        id: message.id,
        error: error instanceof Error ? error.message : String(error)
      } satisfies HostToRuntimeMessage)
    }
  }

  private handleIdentity(
    mode: BackgroundClass,
    message: Extract<RuntimeToHostMessage, { type: 'identity-request' }>
  ): void {
    const state = this.states[mode]
    try {
      const manifest = this.requireManifest(message.plugin)
      if (!manifest.permissions.includes('identity')) {
        throw new Error('插件未声明 identity 权限')
      }
      if (message.op === 'summary') {
        state.worker?.postMessage({
          type: 'identity-result',
          id: message.id,
          identity: this.options.identity.summary(message.plugin)
        } satisfies HostToRuntimeMessage)
        return
      }
      if (typeof message.purpose !== 'string' || typeof message.dataBase64 !== 'string') {
        throw new Error('签名请求缺少 purpose 或 data')
      }
      const data = Buffer.from(message.dataBase64, 'base64')
      if (data.byteLength === 0) throw new Error('签名数据为空')
      state.worker?.postMessage({
        type: 'identity-result',
        id: message.id,
        signature: this.options.identity.sign(message.plugin, message.purpose, data)
      } satisfies HostToRuntimeMessage)
    } catch (error) {
      state.worker?.postMessage({
        type: 'identity-result',
        id: message.id,
        error: error instanceof Error ? error.message : String(error)
      } satisfies HostToRuntimeMessage)
    }
  }

  private async handlePaperRequest(
    mode: BackgroundClass,
    message: Extract<RuntimeToHostMessage, { type: 'paper-request' }>
  ): Promise<void> {
    const state = this.states[mode]
    try {
      const manifest = this.requireManifest(message.plugin)
      if (!manifest.permissions.includes('paper.read')) {
        throw new Error('插件未声明 paper.read 权限')
      }
      let value: BackgroundPaperNotebookResult | BackgroundPaperSuitListResult
      if (message.op === 'notebook') value = await this.options.paper.notebook()
      else if (message.op === 'suit-list') value = await this.options.paper.suitList()
      else throw new Error(`不支持的账号查询：${String(message.op)}`)
      state.worker?.postMessage({
        type: 'paper-result',
        id: message.id,
        value
      } satisfies HostToRuntimeMessage)
    } catch (error) {
      state.worker?.postMessage({
        type: 'paper-result',
        id: message.id,
        error: error instanceof Error ? error.message : String(error)
      } satisfies HostToRuntimeMessage)
    }
  }

  private async handleProbe(
    mode: BackgroundClass,
    message: Extract<RuntimeToHostMessage, { type: 'probe-request' }>
  ): Promise<void> {
    const state = this.states[mode]
    try {
      const manifest = this.requireManifest(message.plugin)
      if (!manifest.permissions.includes('net.probe')) {
        throw new Error('插件未声明 net.probe 权限')
      }
      const summary = await this.options.probe.probe(message.force)
      state.worker?.postMessage({
        type: 'probe-result',
        id: message.id,
        summary
      } satisfies HostToRuntimeMessage)
    } catch (error) {
      state.worker?.postMessage({
        type: 'probe-result',
        id: message.id,
        error: error instanceof Error ? error.message : String(error)
      } satisfies HostToRuntimeMessage)
    }
  }

  private async handleWsOpen(
    mode: BackgroundClass,
    message: Extract<RuntimeToHostMessage, { type: 'ws-open-request' }>
  ): Promise<void> {
    const state = this.states[mode]
    try {
      const manifest = this.requireManifest(message.plugin)
      if (!manifest.permissions.includes('net.ws')) {
        throw new Error('插件未声明 net.ws 权限')
      }
      const hosts = manifest.network?.hosts ?? []
      if (hosts.length === 0) throw new Error('manifest.network.hosts 未声明 WebSocket 域名')
      const connectionId = await this.options.ws.open(message.plugin, message.url, hosts)
      state.worker?.postMessage({
        type: 'ws-open-result',
        id: message.id,
        connectionId
      } satisfies HostToRuntimeMessage)
    } catch (error) {
      state.worker?.postMessage({
        type: 'ws-open-result',
        id: message.id,
        error: error instanceof Error ? error.message : String(error)
      } satisfies HostToRuntimeMessage)
    }
  }

  private handleWsSend(
    mode: BackgroundClass,
    message: Extract<RuntimeToHostMessage, { type: 'ws-send-request' }>
  ): void {
    const state = this.states[mode]
    try {
      this.options.ws.send(message.plugin, message.connectionId, message.data)
      state.worker?.postMessage({ type: 'ws-op-result', id: message.id } satisfies HostToRuntimeMessage)
    } catch (error) {
      state.worker?.postMessage({
        type: 'ws-op-result',
        id: message.id,
        error: error instanceof Error ? error.message : String(error)
      } satisfies HostToRuntimeMessage)
    }
  }

  private handleWsClose(
    mode: BackgroundClass,
    message: Extract<RuntimeToHostMessage, { type: 'ws-close-request' }>
  ): void {
    const state = this.states[mode]
    this.options.ws.close(message.plugin, message.connectionId)
    state.worker?.postMessage({ type: 'ws-op-result', id: message.id } satisfies HostToRuntimeMessage)
  }

  private requireManifest(plugin: string): PluginManifest {
    const manifest = this.options.getManifest(plugin)
    if (!manifest) throw new Error(`插件未注册：${plugin}`)
    return manifest
  }

  private closePluginListeners(plugin: string): void {    for (const [key, entry] of [...this.listeners]) {
      if (entry.plugin !== plugin) continue
      this.listeners.delete(key)
      if (entry.browser) this.options.browserServices.unregister(plugin, entry.listenerId)
      void entry.server.close()
    }
  }

  private closeAllListeners(): void {
    for (const [key, entry] of [...this.listeners]) {
      this.listeners.delete(key)
      if (entry.browser) {
        this.options.browserServices.unregister(entry.plugin, entry.listenerId)
      }
      void entry.server.close()
    }
  }

  private handleTls(
    mode: BackgroundClass,
    message: Extract<RuntimeToHostMessage, { type: 'tls-request' }>
  ): void {
    const state = this.states[mode]
    try {
      const identity = this.options.tls.getOrCreate()
      state.worker?.postMessage({
        type: 'tls-result',
        id: message.id,
        identity: {
          fingerprintSha256: identity.fingerprintSha256,
          certificatePem: identity.certificatePem
        }
      } satisfies HostToRuntimeMessage)
    } catch (error) {
      state.worker?.postMessage({
        type: 'tls-result',
        id: message.id,
        error: error instanceof Error ? error.message : String(error)
      } satisfies HostToRuntimeMessage)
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
    if (mode === 'on-demand') {
      this.clearOnDemandIdleTimer()
      for (const name of state.plugins.keys()) {
        this.rejectHandlers(name, '插件后台进程已退出')
        this.settleOnDemandActivation(name, new Error('插件后台进程已退出'))
        this.onDemandActivated.delete(name)
        this.onDemandInflight.delete(name)
        this.onDemandStarting.delete(name)
        this.lastTasks.delete(name)
        this.closePluginListeners(name)
        this.options.ws.forget(name)
      }
      state.plugins.clear()
      return
    }
    for (const name of state.plugins.keys()) {
      this.rejectHandlers(name, '插件后台进程已退出')
      this.lastTasks.delete(name)
    }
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

function lanAddresses(): string[] {
  return listLanAddresses().map((item) => item.address)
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
