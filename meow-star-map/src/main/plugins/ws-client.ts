import { WebSocket } from 'ws'

export type ManagedWsEvent =
  | { type: 'open'; plugin: string; id: number; reconnected: boolean }
  | { type: 'message'; plugin: string; id: number; data: string }
  | { type: 'close'; plugin: string; id: number; code: number; reason: string; willRetry: boolean }
  | { type: 'error'; plugin: string; id: number; message: string }

interface Connection {
  id: number
  plugin: string
  url: URL
  hosts: string[]
  socket: WebSocket | null
  closed: boolean
  attempt: number
  retryTimer: NodeJS.Timeout | null
  openedOnce: boolean
}

interface Options {
  allowInsecureLocalhost?: boolean
  connectTimeoutMs?: number
  maxPerPlugin?: number
  maxMessageBytes?: number
  /** 与 net.request 共用域名授权；未提供时仅校验 manifest 声明 */
  isApprovedHost?(plugin: string, host: string): boolean
  onEvent(event: ManagedWsEvent): void
  log?(message: string): void
}

const MAX_RETRIES = 10
const RETRY_BASE_MS = 1000
const RETRY_MAX_MS = 30_000

/**
 * 受管 WebSocket 客户端：只允许 manifest 声明的主机，WSS-only；
 * 重连由宿主统一退避，插件只收到 open/message/close 事件。
 */
export class PluginWsClientService {
  private readonly connections = new Map<number, Connection>()
  private seq = 0
  private readonly connectTimeoutMs: number
  private readonly maxPerPlugin: number
  private readonly maxMessageBytes: number

  constructor(private readonly options: Options) {
    this.connectTimeoutMs = options.connectTimeoutMs ?? 10_000
    this.maxPerPlugin = options.maxPerPlugin ?? 8
    this.maxMessageBytes = options.maxMessageBytes ?? 1024 * 1024
  }

  async open(plugin: string, rawUrl: string, hosts: string[]): Promise<number> {
    const url = new URL(rawUrl)
    this.validateUrl(plugin, url, hosts)
    const active = [...this.connections.values()].filter(
      (item) => item.plugin === plugin && !item.closed
    )
    if (active.length >= this.maxPerPlugin) {
      throw new Error(`每个插件最多同时保持 ${this.maxPerPlugin} 条 WebSocket 连接`)
    }
    const id = ++this.seq
    const connection: Connection = {
      id,
      plugin,
      url,
      hosts,
      socket: null,
      closed: false,
      attempt: 0,
      retryTimer: null,
      openedOnce: false
    }
    this.connections.set(id, connection)
    this.connect(connection)
    return id
  }

  send(plugin: string, id: number, data: string): void {
    const connection = this.connectionFor(plugin, id)
    if (Buffer.byteLength(data, 'utf8') > this.maxMessageBytes) {
      throw new Error(`WebSocket 消息超过 ${Math.floor(this.maxMessageBytes / 1024)}KB`)
    }
    const socket = connection.socket
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket 尚未连接')
    }
    socket.send(data)
  }

  close(plugin: string, id: number): void {
    const connection = this.connections.get(id)
    if (!connection || connection.plugin !== plugin) return
    connection.closed = true
    if (connection.retryTimer) clearTimeout(connection.retryTimer)
    connection.retryTimer = null
    try {
      connection.socket?.close(1000, 'client close')
    } catch {
      // 已断开
    }
    this.connections.delete(id)
  }

  forget(plugin: string): void {
    for (const id of [...this.connections.keys()]) {
      const connection = this.connections.get(id)
      if (connection?.plugin === plugin) this.close(plugin, id)
    }
  }

  dispose(): void {
    for (const id of [...this.connections.keys()]) {
      const connection = this.connections.get(id)
      if (connection) this.close(connection.plugin, id)
    }
  }

  private validateUrl(plugin: string, url: URL, hosts: string[]): void {
    const host = url.hostname.toLowerCase()
    const loopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]'
    // 开发态本地信令：回环地址不要求 manifest 声明（hosts 只接受纯域名）与用户授权
    if (this.options.allowInsecureLocalhost === true && loopback) return
    if (url.protocol !== 'wss:') throw new Error('WebSocket 仅允许 wss://')
    if (!hosts.includes(host)) {
      throw new Error(`域名 ${host} 未在 manifest.network.hosts 声明`)
    }
    if (this.options.isApprovedHost && !this.options.isApprovedHost(plugin, host)) {
      throw new Error(`域名 ${host} 未授权，请在插件管理中授权后重试`)
    }
  }

  private connectionFor(plugin: string, id: number): Connection {
    const connection = this.connections.get(id)
    if (!connection || connection.plugin !== plugin) {
      throw new Error('WebSocket 连接不存在或不属于该插件')
    }
    return connection
  }

  private connect(connection: Connection): void {
    if (connection.closed) return
    const socket = new WebSocket(connection.url.toString())
    connection.socket = socket
    const timer = setTimeout(() => {
      if (socket.readyState === WebSocket.CONNECTING) {
        socket.terminate()
        this.options.log?.(`ws connect timeout: ${connection.plugin}#${connection.id}`)
      }
    }, this.connectTimeoutMs)
    timer.unref()

    socket.on('open', () => {
      clearTimeout(timer)
      connection.attempt = 0
      const reconnected = connection.openedOnce
      connection.openedOnce = true
      this.options.onEvent({
        type: 'open',
        plugin: connection.plugin,
        id: connection.id,
        reconnected
      })
    })
    socket.on('message', (data, isBinary) => {
      if (isBinary) return
      const text = data.toString()
      if (Buffer.byteLength(text, 'utf8') > this.maxMessageBytes) {
        socket.close(1009, 'message too large')
        return
      }
      this.options.onEvent({
        type: 'message',
        plugin: connection.plugin,
        id: connection.id,
        data: text
      })
    })
    socket.on('error', (error) => {
      this.options.onEvent({
        type: 'error',
        plugin: connection.plugin,
        id: connection.id,
        message: error instanceof Error ? error.message : String(error)
      })
    })
    socket.on('close', (code, reason) => {
      clearTimeout(timer)
      connection.socket = null
      if (connection.closed) return
      const willRetry = connection.attempt < MAX_RETRIES
      this.options.onEvent({
        type: 'close',
        plugin: connection.plugin,
        id: connection.id,
        code,
        reason: reason.toString(),
        willRetry
      })
      if (!willRetry) {
        connection.closed = true
        this.connections.delete(connection.id)
        return
      }
      connection.attempt += 1
      const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (connection.attempt - 1))
      const jitter = Math.floor(delay * 0.2 * Math.random())
      connection.retryTimer = setTimeout(() => {
        connection.retryTimer = null
        this.connect(connection)
      }, delay + jitter)
      connection.retryTimer.unref()
    })
  }
}
