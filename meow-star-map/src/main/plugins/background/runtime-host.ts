/**
 * hybrid 插件后台运行时（utilityProcess 入口）。
 * 进程由宿主按 job/scheduled/service 三类启动；插件代码直接加载到进程内，
 * 能力调用（当前为 storage）经 parentPort 回主进程校验。
 */
import { pathToFileURL } from 'node:url'
import type { PluginManifest } from '../../../shared/plugin-kernel/manifest'
import type {
  BackgroundLibraryCount,
  BackgroundLibraryItem,
  BackgroundLibraryListInput,
  BackgroundLibraryListResult,
  BackgroundPluginDescriptor,
  BackgroundPluginFile,
  BackgroundPluginFileStat,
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

interface BackgroundContext {
  manifest: PluginManifest
  log(level: 'info' | 'warn' | 'error', message: string): void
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
      port?: number
      onRequest?: (
        request: BackgroundHttpRequest
      ) => BackgroundHttpResponse | Promise<BackgroundHttpResponse>
      onWebSocket?: (socket: BackgroundSocket) => void
    }): Promise<{ port: number; addresses: string[] }>
  }
  /** 只读媒体库（manifest 需声明 library.read）；不含写操作与任意 SQL */
  library: {
    list(input?: BackgroundLibraryListInput): Promise<BackgroundLibraryListResult>
    get(id: number): Promise<BackgroundLibraryItem | null>
    count(): Promise<BackgroundLibraryCount>
  }
  /** 插件私有文件目录（宿主管控，需 files.read/files.write 权限） */
  files: {
    list(path?: string): Promise<BackgroundPluginFile[]>
    stat(path: string): Promise<BackgroundPluginFileStat | null>
    readBase64(path: string): Promise<string>
    writeBase64(path: string, dataBase64: string): Promise<void>
    remove(path: string): Promise<void>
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
const serverPending = new Map<
  number,
  {
    resolve: (value: { port: number; addresses: string[] }) => void
    reject: (error: Error) => void
  }
>()
const netHandlers = new Map<
  string,
  {
    onRequest?: (
      request: BackgroundHttpRequest
    ) => BackgroundHttpResponse | Promise<BackgroundHttpResponse>
    onWebSocket?: (socket: BackgroundSocket) => void
    sockets: Map<number, { message: Array<(data: string) => void>; close: Array<() => void> }>
  }
>()
let requestSeq = 0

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
  op: 'list' | 'stat' | 'read' | 'write' | 'remove',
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
  op: 'list' | 'get' | 'count',
  input?: unknown
): Promise<unknown> {
  const id = ++requestSeq
  return new Promise((resolve, reject) => {
    libraryPending.set(id, { resolve, reject })
    post({ type: 'library-request', id, plugin, op, input })
  })
}

function requestServer(
  plugin: string,
  port?: number
): Promise<{ port: number; addresses: string[] }> {
  const requestId = ++requestSeq
  return new Promise((resolve, reject) => {
    serverPending.set(requestId, { resolve, reject })
    post({ type: 'server-start', requestId, plugin, port })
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
        if (netHandlers.has(plugin.name)) throw new Error('该插件已经启动过监听服务')
        // 宿主确认监听成功后再登记 handler；授权失败/端口错误时不留下残留状态
        const result = await requestServer(plugin.name, options.port)
        netHandlers.set(plugin.name, {
          onRequest: options.onRequest,
          onWebSocket: options.onWebSocket,
          sockets: new Map()
        })
        return result
      }
    },
    library: {
      list: async (input) =>
        (await requestLibrary(plugin.name, 'list', input)) as BackgroundLibraryListResult,
      get: async (id) =>
        (await requestLibrary(plugin.name, 'get', { id })) as BackgroundLibraryItem | null,
      count: async () => (await requestLibrary(plugin.name, 'count')) as BackgroundLibraryCount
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
      remove: async (pathValue) => {
        await requestFiles(plugin.name, 'remove', pathValue)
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
    post({ type: 'activated', plugin: plugin.name })
    logFor(plugin.name, 'info', '后台插件已启动')
  } catch (error) {
    netHandlers.delete(plugin.name)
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
  netHandlers.delete(name)
}

async function handleHttpRequest(
  message: Extract<HostToRuntimeMessage, { type: 'http-request' }>
): Promise<void> {
  const handler = netHandlers.get(message.plugin)
  if (!handler?.onRequest) {
    post({
      type: 'http-response',
      id: message.id,
      response: { status: 404, body: 'not found' }
    })
    return
  }
  try {
    const response = await handler.onRequest(message.request)
    post({ type: 'http-response', id: message.id, response })
  } catch (error) {
    logFor(message.plugin, 'warn', `HTTP 处理失败: ${String(error)}`)
    post({
      type: 'http-response',
      id: message.id,
      response: { status: 500, body: 'internal error' }
    })
  }
}

function handleWsOpen(message: Extract<HostToRuntimeMessage, { type: 'ws-open' }>): void {
  const handler = netHandlers.get(message.plugin)
  if (!handler?.onWebSocket) {
    post({ type: 'ws-close', connectionId: message.connectionId })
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
    send: (data) => post({ type: 'ws-send', connectionId: message.connectionId, data }),
    close: () => post({ type: 'ws-close', connectionId: message.connectionId }),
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
    case 'server-result': {
      const pending = serverPending.get(message.requestId)
      if (!pending) return
      serverPending.delete(message.requestId)
      if (message.error) pending.reject(new Error(message.error))
      else if (message.port === undefined) pending.reject(new Error('监听服务未返回端口'))
      else pending.resolve({ port: message.port, addresses: message.addresses ?? [] })
      return
    }
    case 'http-request':
      void handleHttpRequest(message)
      return
    case 'ws-open':
      handleWsOpen(message)
      return
    case 'ws-message': {
      const target = [...netHandlers.values()].find((handler) =>
        handler.sockets.has(message.connectionId)
      )
      for (const listener of target?.sockets.get(message.connectionId)?.message ?? []) {
        listener(message.data)
      }
      return
    }
    case 'ws-close': {
      const target = [...netHandlers.values()].find((handler) =>
        handler.sockets.has(message.connectionId)
      )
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
