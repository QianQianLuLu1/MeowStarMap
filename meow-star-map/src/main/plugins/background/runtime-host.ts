// @core-change: 后台插件上下文注入宿主 paper.notebook()，令牌留在主进程。
/**
 * hybrid 插件后台运行时（utilityProcess 入口）。
 * 进程由宿主按 job/scheduled/service 三类启动；插件代码直接加载到进程内，
 * 能力调用（当前为 storage）经 parentPort 回主进程校验。
 */
import { pathToFileURL } from 'node:url'
import type { PluginManifest } from '../../../shared/plugin-kernel/manifest'
import {
  beginHandlerTask,
  endHandlerTask,
  type TaskCancellationState
} from './task-state'
import type {
  BackgroundIdentitySummary,
  BackgroundLibraryCount,
  BackgroundLibraryImportInput,
  BackgroundLibraryImportResult,
  BackgroundLibraryItem,
  BackgroundLibraryListInput,
  BackgroundLibraryListResult,
  BackgroundPluginDescriptor,
  BackgroundPluginFile,
  BackgroundPluginFileStat,
  BackgroundPaperNotebookResult,
  BackgroundPaperSuitListResult,
  BackgroundProbeSummary,
  BackgroundWsEvent,
  HostToRuntimeMessage,
  RuntimeToHostMessage
} from './protocol'

interface BackgroundHttpRequest {
  method: string
  url: string
  headers: Record<string, string>
  bodyBase64: string
  remoteAddress: string | null
}

interface BackgroundHttpResponse {
  status: number
  headers?: Record<string, string>
  body?: string
  bodyEncoding?: 'utf8' | 'base64'
  file?: string
  thumbnail?: { mediaId: number; quality?: 'low' | 'standard' | 'high' }
}

interface BackgroundSocket {
  /** 升级请求的原始路径（含 query），用于鉴权/路由 */
  url: string
  headers: Record<string, string>
  send(data: string): void
  close(): void
  onMessage(listener: (data: string) => void): void
  onClose(listener: () => void): void
}

interface BackgroundTaskReport {
  label?: string
  percent?: number | null
  message?: string | null
  state?: 'running' | 'done' | 'error' | 'cancelled'
}

interface BackgroundContext {
  manifest: PluginManifest
  log(level: 'info' | 'warn' | 'error', message: string): void
  /** 供渲染层 RPC 调用的处理器（需声明 main.handlers 插槽） */
  handlers: {
    register(name: string, handler: (payload: unknown) => unknown | Promise<unknown>): void
  }
  /** 向本插件的渲染层推送事件（无需轮询 storage） */
  events: {
    emit(name: string, payload?: unknown): void
  }
  /** 长任务进度与取消（宿主在侧栏「任务」页统一展示） */
  task: {
    report(update: BackgroundTaskReport): void
    onCancel(listener: () => void): void
    isCancelled(): boolean
  }
  /** 瞬时通知（宿主轻提示，不常驻）；用于后台自动任务的开始告知 */
  notify(message: string): void
  storage: {
    get<T = unknown>(key: string): Promise<T | null>
    set(key: string, value: unknown): Promise<void>
    remove(key: string): Promise<void>
  }
  tls: {
    identity(): Promise<{ fingerprintSha256: string; certificatePem: string }>
  }
  net: {
    serve(options: {
      /** 监听器 id；同一插件可声明多个，默认 default */
      id?: string
      port?: number
      /** true = 使用本地 CA 签发的浏览器可信证书；否则沿用局域网同步自签证书 */
      browser?: boolean
      /** 绑定入口；默认 browser=true 时 loopback，否则 lan */
      bind?: 'lan' | 'loopback'
      /** 浏览器服务允许的 Web Origin；配置后宿主统一处理 CORS 预检 */
      origins?: string[]
      /** 端口被占用时失败，不回退 +1 */
      strictPort?: boolean
      onRequest?: (
        request: BackgroundHttpRequest
      ) => BackgroundHttpResponse | Promise<BackgroundHttpResponse>
      onWebSocket?: (socket: BackgroundSocket) => void
    }): Promise<{ listenerId: string; port: number; addresses: string[] }>
    /** 宿主代连的 WSS 客户端；域名只能是 manifest.network.hosts，重连由宿主退避 */
    ws: {
      open(url: string): Promise<number>
      send(connectionId: number, data: string): void
      close(connectionId: number): void
      onEvent(listener: (event: BackgroundWsEvent) => void): () => void
    }
    /** 网络探针：只读、带缓存；失败不等于不可用 */
    probe(options?: { force?: boolean }): Promise<BackgroundProbeSummary>
  }
  /** 每插件 Ed25519 身份：私钥不可导出，签名带 purpose 域分离 */
  identity: {
    summary(): Promise<BackgroundIdentitySummary>
    sign(purpose: string, dataBase64: string): Promise<string>
  }
  /** 只读媒体库（manifest 需声明 library.read）；不含写操作与任意 SQL */
  library: {
    list(input?: BackgroundLibraryListInput): Promise<BackgroundLibraryListResult>
    get(id: number): Promise<BackgroundLibraryItem | null>
    getMany(ids: number[]): Promise<BackgroundLibraryItem[]>
    count(): Promise<BackgroundLibraryCount>
    /** 软删除/恢复媒体记录；需 library.write；文件本身由宿主管理 */
    trash(ids: number[]): Promise<number>
    restore(ids: number[]): Promise<number>
    /** 重命名文件；需 library.write */
    rename(id: number, fileName: string): Promise<unknown>
    /** 复制/移动文件到目录；需 library.write */
    transfer(ids: number[], mode: 'copy' | 'move', targetDir: string): Promise<unknown>
    /** 把 plugin-files 暂存文件迁入图库；需 library.import */
    import(input: BackgroundLibraryImportInput): Promise<BackgroundLibraryImportResult>
    /** 物理删除/清空回收站；需 library.delete */
    permanentDelete(ids: number[], skipSystemTrash?: boolean): Promise<unknown>
    emptyTrash(skipSystemTrash?: boolean): Promise<unknown>
  }
  /** 宿主代查叠纸账号数据（需 paper.read；令牌不出主进程） */
  paper: {
    /** 用宿主已保存的登录会话读取奇想手账原始响应 */
    notebook(): Promise<BackgroundPaperNotebookResult>
    /** 用宿主已保存的登录会话读取官方套装列表（用于套装抽数计算） */
    suitList(): Promise<BackgroundPaperSuitListResult>
  }
  /** 插件私有文件目录（宿主管控，需 files.read/files.write 权限） */
  files: {
    list(path?: string): Promise<BackgroundPluginFile[]>
    stat(path: string): Promise<BackgroundPluginFileStat | null>
    readBase64(path: string): Promise<string>
    writeBase64(path: string, dataBase64: string): Promise<void>
    /** 分块上传暂存：单次 ≤8MB，最终文件 ≤2GB；超限直接失败 */
    appendBase64(path: string, dataBase64: string): Promise<void>
    remove(path: string): Promise<void>
  }
}

interface LoadedPlugin {
  deactivate?: () => void | Promise<void>
}

interface TaskState extends TaskCancellationState {
  listeners: Set<() => void>
}

const HANDLER_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
const MAX_HANDLER_RESULT_BYTES = 1024 * 1024

const loaded = new Map<string, LoadedPlugin>()
const handlerMaps = new Map<string, Map<string, (payload: unknown) => unknown | Promise<unknown>>>()
const taskStates = new Map<string, TaskState>()
const storagePending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>()
const tlsPending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>()
const filesPending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>()
const libraryPending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>()
const identityPending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>()
const probePending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>()
const paperPending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>()
const wsOpenPending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>()
const wsOpPending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void }
>()
const wsListeners = new Map<string, Set<(event: BackgroundWsEvent) => void>>()
const serverPending = new Map<
  number,
  {
    resolve: (value: { listenerId: string; port: number; addresses: string[] }) => void
    reject: (error: Error) => void
  }
>()
interface NetHandler {
  onRequest?: (
    request: BackgroundHttpRequest
  ) => BackgroundHttpResponse | Promise<BackgroundHttpResponse>
  onWebSocket?: (socket: BackgroundSocket) => void
  sockets: Map<number, { message: Array<(data: string) => void>; close: Array<() => void> }>
}

/** key = plugin + listenerId；同一插件可有多个监听器 */
const netHandlers = new Map<string, NetHandler>()
const legacyListenerWarned = new Set<string>()
let requestSeq = 0

function listenerKey(plugin: string, listenerId: string): string {
  return `${plugin}\u0000${listenerId}`
}

function removePluginListeners(plugin: string): void {
  const prefix = `${plugin}\u0000`
  for (const key of [...netHandlers.keys()]) {
    if (key.startsWith(prefix)) netHandlers.delete(key)
  }
  wsListeners.delete(plugin)
}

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
  const id = ++requestSeq
  return new Promise((resolve, reject) => {
    storagePending.set(id, { resolve, reject })
    post({ type: 'storage-request', id, plugin, op, key, value })
  })
}

function requestTls(plugin: string): Promise<unknown> {
  const id = ++requestSeq
  return new Promise((resolve, reject) => {
    tlsPending.set(id, { resolve, reject })
    post({ type: 'tls-request', id, plugin })
  })
}

function requestFiles(
  plugin: string,
  op: 'list' | 'stat' | 'read' | 'write' | 'append' | 'remove',
  pathValue?: string,
  dataBase64?: string
): Promise<unknown> {
  const id = ++requestSeq
  return new Promise((resolve, reject) => {
    filesPending.set(id, { resolve, reject })
    post({ type: 'files-request', id, plugin, op, path: pathValue, dataBase64 })
  })
}

function requestLibrary(
  plugin: string,
  op:
    | 'list'
    | 'get'
    | 'get-many'
    | 'count'
    | 'trash'
    | 'restore'
    | 'rename'
    | 'transfer'
    | 'import'
    | 'permanent-delete'
    | 'empty-trash',
  input?: unknown
): Promise<unknown> {
  const id = ++requestSeq
  return new Promise((resolve, reject) => {
    libraryPending.set(id, { resolve, reject })
    post({ type: 'library-request', id, plugin, op, input })
  })
}

function requestIdentity(
  plugin: string,
  op: 'summary' | 'sign',
  purpose?: string,
  dataBase64?: string
): Promise<unknown> {
  const id = ++requestSeq
  return new Promise((resolve, reject) => {
    identityPending.set(id, { resolve, reject })
    post({ type: 'identity-request', id, plugin, op, purpose, dataBase64 })
  })
}

function requestProbe(plugin: string, force: boolean): Promise<unknown> {
  const id = ++requestSeq
  return new Promise((resolve, reject) => {
    probePending.set(id, { resolve, reject })
    post({ type: 'probe-request', id, plugin, force })
  })
}

function requestPaper(plugin: string, op: 'notebook' | 'suit-list'): Promise<unknown> {
  const id = ++requestSeq
  return new Promise((resolve, reject) => {
    paperPending.set(id, { resolve, reject })
    post({ type: 'paper-request', id, plugin, op })
  })
}

function requestWsOpen(plugin: string, url: string): Promise<unknown> {
  const id = ++requestSeq
  return new Promise((resolve, reject) => {
    wsOpenPending.set(id, { resolve, reject })
    post({ type: 'ws-open-request', id, plugin, url })
  })
}

function requestWsSend(plugin: string, connectionId: number, data: string): Promise<unknown> {
  const id = ++requestSeq
  return new Promise((resolve, reject) => {
    wsOpPending.set(id, { resolve, reject })
    post({ type: 'ws-send-request', id, plugin, connectionId, data })
  })
}

function requestWsClose(plugin: string, connectionId: number): Promise<unknown> {
  const id = ++requestSeq
  return new Promise((resolve, reject) => {
    wsOpPending.set(id, { resolve, reject })
    post({ type: 'ws-close-request', id, plugin, connectionId })
  })
}

function requestServer(  plugin: string,
  options: {
    listenerId: string
    port?: number
    browser: boolean
    bind?: 'lan' | 'loopback'
    origins?: string[]
    strictPort?: boolean
  }
): Promise<{ listenerId: string; port: number; addresses: string[] }> {
  const requestId = ++requestSeq
  return new Promise((resolve, reject) => {
    serverPending.set(requestId, { resolve, reject })
    post({ type: 'server-start', requestId, plugin, ...options })
  })
}

function contextFor(plugin: BackgroundPluginDescriptor): BackgroundContext {
  let handlers = handlerMaps.get(plugin.name)
  if (!handlers) {
    handlers = new Map()
    handlerMaps.set(plugin.name, handlers)
  }
  let task = taskStates.get(plugin.name)
  if (!task) {
    task = { cancelled: false, active: 0, listeners: new Set() }
    taskStates.set(plugin.name, task)
  }
  const taskState = task
  return {
    manifest: plugin.manifest,
    log: (level, message) => logFor(plugin.name, level, message),
    handlers: {
      register: (name, handler) => {
        if (!plugin.manifest.slots.includes('main.handlers')) {
          throw new Error('注册 handler 需在清单 slots 中声明 main.handlers')
        }
        if (!HANDLER_NAME.test(name)) throw new Error(`非法的 handler 名: ${name}`)
        if (typeof handler !== 'function') throw new Error('handler 必须是函数')
        const map = handlers as Map<string, (payload: unknown) => unknown | Promise<unknown>>
        map.set(name, handler)
        post({ type: 'handlers', plugin: plugin.name, names: [...map.keys()] })
      }
    },
    events: {
      emit: (name, payload) => {
        if (!HANDLER_NAME.test(name)) throw new Error(`非法的事件名: ${name}`)
        let data: unknown = null
        if (payload !== undefined) {
          let json: string
          try {
            json = JSON.stringify(payload)
          } catch {
            throw new Error('事件 payload 无法序列化为 JSON')
          }
          if (Buffer.byteLength(json, 'utf8') > 256 * 1024) {
            throw new Error('事件 payload 超过 256KB，请改用 files/storage')
          }
          data = JSON.parse(json)
        }
        post({ type: 'plugin-event', plugin: plugin.name, name, payload: data })
      }
    },
    task: {
      report: (update) => {
        const percent =
          typeof update.percent === 'number' && Number.isFinite(update.percent)
            ? Math.min(100, Math.max(0, update.percent))
            : null
        post({
          type: 'task-update',
          task: {
            plugin: plugin.name,
            label: update.label ?? '插件任务',
            percent,
            message: update.message ?? null,
            state: update.state ?? 'running'
          }
        })
      },
      onCancel: (listener) => {
        taskState.listeners.add(listener)
      },
      isCancelled: () => taskState.cancelled
    },
    notify: (message) => {
      const text = message.trim()
      if (!text) throw new Error('通知内容不能为空')
      if (text.length > 200) throw new Error('通知内容不能超过 200 字')
      post({ type: 'notice', plugin: plugin.name, message: text })
    },
    storage: {
      get: async <T = unknown>(key: string) =>
        (await requestStorage(plugin.name, 'get', key)) as T | null,
      set: async (key, value) => {
        await requestStorage(plugin.name, 'set', key, value)
      },
      remove: async (key) => {
        await requestStorage(plugin.name, 'remove', key)
      }
    },
    tls: {
      identity: async () =>
        (await requestTls(plugin.name)) as {
          fingerprintSha256: string
          certificatePem: string
        }
    },
    net: {
      serve: async (options) => {
        if (plugin.manifest.listeners.length === 0 && !legacyListenerWarned.has(plugin.name)) {
          legacyListenerWarned.add(plugin.name)
          logFor(
            plugin.name,
            'warn',
            '未在 manifest.listeners 声明监听器，使用运行时 serve 参数仅为兼容；建议迁移到 manifest 声明 + serve({ id })'
          )
        }
        const listenerId = options.id ?? 'default'
        if (!/^[a-zA-Z0-9._-]{1,32}$/.test(listenerId)) {
          throw new Error('监听器 id 只允许字母/数字/._-，最长 32 字符')
        }
        const key = listenerKey(plugin.name, listenerId)
        if (netHandlers.has(key)) throw new Error(`该监听器已启动：${listenerId}`)
        // 宿主确认监听成功后再登记 handler；授权失败/端口错误时不留下残留状态
        const result = await requestServer(plugin.name, {
          listenerId,
          port: options.port,
          browser: options.browser === true,
          ...(options.bind ? { bind: options.bind } : {}),
          ...(options.origins ? { origins: options.origins } : {}),
          ...(options.strictPort ? { strictPort: true } : {})
        })
        netHandlers.set(key, {
          onRequest: options.onRequest,
          onWebSocket: options.onWebSocket,
          sockets: new Map()
        })
        return result
      },
      ws: {
        open: async (url) => (await requestWsOpen(plugin.name, url)) as number,
        send: (connectionId, data) => {
          void requestWsSend(plugin.name, connectionId, data).catch((error: unknown) => {
            logFor(
              plugin.name,
              'warn',
              `WebSocket 发送失败：${error instanceof Error ? error.message : String(error)}`
            )
          })
        },
        close: (connectionId) => {
          void requestWsClose(plugin.name, connectionId).catch(() => {})
        },
        onEvent: (listener) => {
          let set = wsListeners.get(plugin.name)
          if (!set) {
            set = new Set()
            wsListeners.set(plugin.name, set)
          }
          set.add(listener)
          return () => {
            set.delete(listener)
          }
        }
      },
      probe: async (probeOptions) =>
        (await requestProbe(plugin.name, probeOptions?.force === true)) as BackgroundProbeSummary
    },
    identity: {
      summary: async () => (await requestIdentity(plugin.name, 'summary')) as BackgroundIdentitySummary,
      sign: async (purpose, dataBase64) =>
        (await requestIdentity(plugin.name, 'sign', purpose, dataBase64)) as string
    },
    library: {
      list: async (input) =>
        (await requestLibrary(plugin.name, 'list', input)) as BackgroundLibraryListResult,
      get: async (id) =>
        (await requestLibrary(plugin.name, 'get', { id })) as BackgroundLibraryItem | null,
      getMany: async (ids) =>
        (await requestLibrary(plugin.name, 'get-many', { ids })) as BackgroundLibraryItem[],
      count: async () => (await requestLibrary(plugin.name, 'count')) as BackgroundLibraryCount,
      trash: async (ids) =>
        (await requestLibrary(plugin.name, 'trash', { ids })) as number,
      restore: async (ids) =>
        (await requestLibrary(plugin.name, 'restore', { ids })) as number,
      rename: async (id, fileName) =>
        await requestLibrary(plugin.name, 'rename', { id, fileName }),
      transfer: async (ids, mode, targetDir) =>
        await requestLibrary(plugin.name, 'transfer', { ids, mode, targetDir }),
      import: async (input) =>
        (await requestLibrary(plugin.name, 'import', input)) as BackgroundLibraryImportResult,
      permanentDelete: async (ids, skipSystemTrash = false) =>
        await requestLibrary(plugin.name, 'permanent-delete', { ids, skipSystemTrash }),
      emptyTrash: async (skipSystemTrash = false) =>
        await requestLibrary(plugin.name, 'empty-trash', { skipSystemTrash })
    },
    paper: {
      notebook: async () =>
        (await requestPaper(plugin.name, 'notebook')) as BackgroundPaperNotebookResult,
      suitList: async () =>
        (await requestPaper(plugin.name, 'suit-list')) as BackgroundPaperSuitListResult
    },
    files: {
      list: async (pathValue) =>
        (await requestFiles(plugin.name, 'list', pathValue)) as BackgroundPluginFile[],
      stat: async (pathValue) =>
        (await requestFiles(plugin.name, 'stat', pathValue)) as BackgroundPluginFileStat | null,
      readBase64: async (pathValue) =>
        (await requestFiles(plugin.name, 'read', pathValue)) as string,
      writeBase64: async (pathValue, dataBase64) => {
        await requestFiles(plugin.name, 'write', pathValue, dataBase64)
      },
      appendBase64: async (pathValue, dataBase64) => {
        await requestFiles(plugin.name, 'append', pathValue, dataBase64)
      },
      remove: async (pathValue) => {
        await requestFiles(plugin.name, 'remove', pathValue)
      }
    }
  }
}

async function startPlugin(plugin: BackgroundPluginDescriptor): Promise<void> {
  if (loaded.has(plugin.name)) return
  handlerMaps.delete(plugin.name)
  taskStates.delete(plugin.name)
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
    post({ type: 'activated', plugin: plugin.name })
    logFor(plugin.name, 'info', '后台插件已启动')
  } catch (error) {
    removePluginListeners(plugin.name)
    handlerMaps.delete(plugin.name)
    taskStates.delete(plugin.name)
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
  removePluginListeners(name)
  handlerMaps.delete(name)
  taskStates.delete(name)
}

/** handler 结果必须可 JSON 序列化并受大小限制，避免拖垮 IPC */
function serializeHandlerResult(value: unknown): unknown {
  if (value === undefined) return null
  let json: string
  try {
    json = JSON.stringify(value)
  } catch {
    throw new Error('handler 返回值无法序列化为 JSON')
  }
  if (json === undefined) return null
  if (Buffer.byteLength(json, 'utf8') > MAX_HANDLER_RESULT_BYTES) {
    throw new Error('handler 返回值超过 1MB，请改用 files/storage 传递大对象')
  }
  return JSON.parse(json)
}

async function handleHandlerCall(
  message: Extract<HostToRuntimeMessage, { type: 'handler-call' }>
): Promise<void> {
  const taskState = taskStates.get(message.plugin)
  if (taskState) beginHandlerTask(taskState)
  try {
    const handler = handlerMaps.get(message.plugin)?.get(message.name)
    if (!handler) throw new Error(`handler 未注册: ${message.name}`)
    const value = serializeHandlerResult(await handler(message.payload))
    post({ type: 'handler-result', id: message.id, value })
  } catch (error) {
    post({
      type: 'handler-result',
      id: message.id,
      error: error instanceof Error ? error.message : String(error)
    })
  } finally {
    if (taskState) endHandlerTask(taskState)
  }
}

function handleTaskCancel(plugin: string): void {
  const state = taskStates.get(plugin)
  if (!state) return
  state.cancelled = true
  for (const listener of state.listeners) {
    try {
      listener()
    } catch (error) {
      logFor(plugin, 'warn', `任务取消回调失败: ${String(error)}`)
    }
  }
}

async function handleHttpRequest(
  message: Extract<HostToRuntimeMessage, { type: 'http-request' }>
): Promise<void> {
  const handler = netHandlers.get(listenerKey(message.plugin, message.listenerId))
  if (!handler?.onRequest) {
    post({
      type: 'http-response',
      id: message.id,
      plugin: message.plugin,
      listenerId: message.listenerId,
      response: { status: 404, body: 'not found' }
    })
    return
  }
  try {
    const response = await handler.onRequest(message.request)
    post({
      type: 'http-response',
      id: message.id,
      plugin: message.plugin,
      listenerId: message.listenerId,
      response
    })
  } catch (error) {
    logFor(message.plugin, 'warn', `HTTP 处理失败: ${String(error)}`)
    post({
      type: 'http-response',
      id: message.id,
      plugin: message.plugin,
      listenerId: message.listenerId,
      response: { status: 500, body: 'internal error' }
    })
  }
}

function handleWsOpen(message: Extract<HostToRuntimeMessage, { type: 'ws-open' }>): void {
  const handler = netHandlers.get(listenerKey(message.plugin, message.listenerId))
  if (!handler?.onWebSocket) {
    post({
      type: 'ws-close',
      plugin: message.plugin,
      listenerId: message.listenerId,
      connectionId: message.connectionId
    })
    return
  }
  const listeners: {
    message: Array<(data: string) => void>
    close: Array<() => void>
  } = { message: [], close: [] }
  handler.sockets.set(message.connectionId, listeners)
  handler.onWebSocket({
    url: message.url,
    headers: message.headers,
    send: (data) =>
      post({
        type: 'ws-send',
        plugin: message.plugin,
        listenerId: message.listenerId,
        connectionId: message.connectionId,
        data
      }),
    close: () =>
      post({
        type: 'ws-close',
        plugin: message.plugin,
        listenerId: message.listenerId,
        connectionId: message.connectionId
      }),
    onMessage: (listener) => listeners.message.push(listener),
    onClose: (listener) => listeners.close.push(listener)
  })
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
    case 'handler-call':
      void handleHandlerCall(message)
      return
    case 'task-cancel':
      handleTaskCancel(message.plugin)
      return
    case 'storage-result': {
      const pending = storagePending.get(message.id)
      if (!pending) return
      storagePending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error))
      else pending.resolve(message.value)
      return
    }
    case 'tls-result': {
      const pending = tlsPending.get(message.id)
      if (!pending) return
      tlsPending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error))
      else pending.resolve(message.identity)
      return
    }
    case 'files-result': {
      const pending = filesPending.get(message.id)
      if (!pending) return
      filesPending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error))
      else pending.resolve(message.value)
      return
    }
    case 'library-result': {
      const pending = libraryPending.get(message.id)
      if (!pending) return
      libraryPending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error))
      else pending.resolve(message.value)
      return
    }
    case 'identity-result': {
      const pending = identityPending.get(message.id)
      if (!pending) return
      identityPending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error))
      else if (message.signature !== undefined) pending.resolve(message.signature)
      else pending.resolve(message.identity)
      return
    }
    case 'probe-result': {
      const pending = probePending.get(message.id)
      if (!pending) return
      probePending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error))
      else pending.resolve(message.summary)
      return
    }
    case 'paper-result': {
      const pending = paperPending.get(message.id)
      if (!pending) return
      paperPending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error))
      else pending.resolve(message.value)
      return
    }
    case 'ws-open-result': {
      const pending = wsOpenPending.get(message.id)
      if (!pending) return
      wsOpenPending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error))
      else pending.resolve(message.connectionId)
      return
    }
    case 'ws-op-result': {
      const pending = wsOpPending.get(message.id)
      if (!pending) return
      wsOpPending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error))
      else pending.resolve(null)
      return
    }
    case 'ws-event': {
      for (const listener of wsListeners.get(message.plugin) ?? []) {
        try {
          listener(message.event)
        } catch (error) {
          logFor(message.plugin, 'warn', `WebSocket 事件回调失败：${String(error)}`)
        }
      }
      return
    }
    case 'server-result': {
      const pending = serverPending.get(message.requestId)
      if (!pending) return
      serverPending.delete(message.requestId)
      if (message.error) pending.reject(new Error(message.error))
      else if (message.port === undefined) pending.reject(new Error('监听服务未返回端口'))
      else {
        pending.resolve({
          listenerId: message.listenerId ?? 'default',
          port: message.port,
          addresses: message.addresses ?? []
        })
      }
      return
    }
    case 'http-request':
      void handleHttpRequest(message)
      return
    case 'ws-open':
      handleWsOpen(message)
      return
    case 'ws-message': {
      const target = netHandlers.get(listenerKey(message.plugin, message.listenerId))
      for (const listener of target?.sockets.get(message.connectionId)?.message ?? []) {
        listener(message.data)
      }
      return
    }
    case 'ws-close': {
      const target = netHandlers.get(listenerKey(message.plugin, message.listenerId))
      const listeners = target?.sockets.get(message.connectionId)
      for (const listener of listeners?.close ?? []) listener()
      target?.sockets.delete(message.connectionId)
      return
    }
    case 'dispose':
      void Promise.all([...loaded.keys()].map(stopPlugin)).finally(() => process.exit(0))
      return
  }
})

post({ type: 'ready' })
