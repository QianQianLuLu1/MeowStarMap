import fs from 'node:fs'
import https from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer } from 'ws'
import type {
  BackgroundHttpResponse,
  HostToRuntimeMessage
} from '../plugins/background/protocol'
import type { TlsIdentity } from './tls-identity'

const DEFAULT_PORT = 27124
const PORT_RETRIES = 10
const MAX_REQUEST_BODY = 1024 * 1024
const REQUEST_TIMEOUT_MS = 30_000

interface PendingRequest {
  response: ServerResponse
  method: string
  range: string | undefined
  timer: NodeJS.Timeout
  corsOrigin?: string
}

export interface TlsIdentityProvider {
  getOrCreate(): TlsIdentity
}

interface LocalServerOptions {
  plugin: string
  /** 同一插件可运行多个监听器；缺省兼容旧单监听插件 */
  listenerId?: string
  tls: TlsIdentityProvider
  /** 默认 0.0.0.0（局域网同步）；浏览器本地服务传 127.0.0.1 */
  host?: string
  /** 非空时只允许这些 Web Origin，并由宿主统一处理 CORS 预检 */
  corsOrigins?: ReadonlySet<string>
  /** 端口被占用时直接失败，不再 +1 回退 */
  strictPort?: boolean
  isMediaPath(filePath: string): boolean
  /** 插件是否声明 library.read；未声明时禁止输出媒体/缩略图 */
  allowMedia?: boolean
  /** 由宿主解析媒体缩略图；插件只提交 mediaId + quality */
  resolveThumbnail?(
    mediaId: number,
    quality: 'low' | 'standard' | 'high'
  ): Promise<{ filePath: string; contentType: string }>
  sendToPlugin(message: HostToRuntimeMessage): void
  log(message: string): void
}

/** 宿主托管的局域网 HTTPS/WS 服务：插件只处理协议，TLS/媒体流/连接由宿主负责 */
export class LocalSyncServer {
  private server: https.Server | null = null
  private wss: WebSocketServer | null = null
  private pending = new Map<number, PendingRequest>()
  private sockets = new Map<number, WebSocket>()
  private nextRequestId = 0
  private nextConnectionId = 0
  private port = 0

  constructor(private readonly options: LocalServerOptions) {}

  get listenPort(): number {
    return this.port
  }

  async start(requestedPort?: number): Promise<number> {
    if (this.server) return this.port
    const identity = this.options.tls.getOrCreate()
    const server = https.createServer(
      { key: identity.keyPem, cert: identity.certificatePem },
      (req, res) => this.onRequest(req, res)
    )
    const wss = new WebSocketServer({ noServer: true })
    server.on('upgrade', (req, socket, head) => this.onUpgrade(req, socket, head))
    this.server = server
    this.wss = wss

    const first = requestedPort ?? DEFAULT_PORT
    for (let offset = 0; offset < PORT_RETRIES; offset++) {
      const port = first + offset
      try {
        await new Promise<void>((resolve, reject) => {
          const onError = (error: NodeJS.ErrnoException): void => {
            server.off('listening', onListening)
            reject(error)
          }
          const onListening = (): void => {
            server.off('error', onError)
            resolve()
          }
          server.once('error', onError)
          server.once('listening', onListening)
          server.listen(port, this.options.host ?? '0.0.0.0')
        })
        const address = server.address()
        this.port = typeof address === 'object' && address ? address.port : port
        this.options.log(`[sync-server] listening ${this.port}`)
        return this.port
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') {
          await this.close()
          throw error
        }
        if (this.options.strictPort) {
          await this.close()
          throw new Error(`监听端口 ${port} 已被占用`)
        }
      }
    }
    await this.close()
    throw new Error('没有可用端口')
  }

  handleResponse(id: number, response: BackgroundHttpResponse): void {
    const pending = this.pending.get(id)
    if (!pending) return
    clearTimeout(pending.timer)
    this.pending.delete(id)
    const res = pending.response
    const headers = sanitizeHeaders(response.headers)
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value)
    if (pending.corsOrigin) this.applyCorsHeaders(res, pending.corsOrigin)

    if ((response.thumbnail || response.file) && this.options.allowMedia === false) {
      res.statusCode = 403
      res.end('library.read permission required')
      return
    }
    if (response.thumbnail) {
      void this.sendThumbnail(res, response, pending)
      return
    }
    if (response.file) {
      if (!this.options.isMediaPath(response.file)) {
        res.statusCode = 403
        res.end('forbidden')
        return
      }
      this.sendFile(res, response, pending)
      return
    }

    const body = response.body
      ? Buffer.from(response.body, response.bodyEncoding === 'base64' ? 'base64' : 'utf8')
      : Buffer.alloc(0)
    res.statusCode = response.status ?? 200
    res.setHeader('content-length', String(body.length))
    if (pending.method === 'HEAD') res.end()
    else res.end(body)
  }

  wsSend(connectionId: number, data: string): void {
    const socket = this.sockets.get(connectionId)
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(data)
  }

  wsClose(connectionId: number): void {
    this.sockets.get(connectionId)?.close()
    this.sockets.delete(connectionId)
  }

  async close(): Promise<void> {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.response.destroy()
    }
    this.pending.clear()
    for (const socket of this.sockets.values()) socket.terminate()
    this.sockets.clear()
    this.wss?.close()
    this.wss = null
    const server = this.server
    this.server = null
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  private onRequest(req: IncomingMessage, res: ServerResponse): void {
    const origin = headerValue(req.headers.origin)
    const allowedOrigin = origin && this.allowsOrigin(origin) ? origin : undefined
    if (this.options.corsOrigins?.size && origin && !allowedOrigin) {
      res.statusCode = 403
      res.end('origin not allowed')
      return
    }
    if (req.method === 'OPTIONS' && allowedOrigin) {
      this.sendPreflight(req, res, allowedOrigin)
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    let aborted = false
    req.on('data', (chunk: Buffer) => {
      if (aborted) return
      size += chunk.length
      if (size > MAX_REQUEST_BODY) {
        aborted = true
        res.statusCode = 413
        res.setHeader('content-type', 'text/plain; charset=utf-8')
        res.setHeader('connection', 'close')
        res.end(
          `请求体超过 ${MAX_REQUEST_BODY / (1024 * 1024)}MB 上限：请减少分页大小或批量条数后重试`
        )
        // 等 413 写完再断开，避免客户端只看到 socket hang up
        res.once('finish', () => req.destroy())
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (aborted) return
      const id = ++this.nextRequestId
      const timer = setTimeout(() => {
        const pending = this.pending.get(id)
        if (!pending) return
        this.pending.delete(id)
        pending.response.statusCode = 504
        pending.response.end('gateway timeout')
      }, REQUEST_TIMEOUT_MS)
      this.pending.set(id, {
        response: res,
        method: req.method ?? 'GET',
        range: headerValue(req.headers.range),
        timer,
        ...(allowedOrigin ? { corsOrigin: allowedOrigin } : {})
      })
      this.options.sendToPlugin({
        type: 'http-request',
        id,
        plugin: this.options.plugin,
        listenerId: this.options.listenerId ?? 'default',
        request: {
          method: req.method ?? 'GET',
          url: req.url ?? '/',
          headers: normalizeHeaders(req.headers),
          bodyBase64: Buffer.concat(chunks).toString('base64'),
          remoteAddress: req.socket.remoteAddress ?? null
        }
      })
    })
    req.on('error', () => res.destroy())
  }

  private async sendThumbnail(
    res: ServerResponse,
    response: BackgroundHttpResponse,
    pending: PendingRequest
  ): Promise<void> {
    const descriptor = response.thumbnail
    if (
      !descriptor ||
      !Number.isSafeInteger(descriptor.mediaId) ||
      descriptor.mediaId <= 0
    ) {
      res.statusCode = 400
      res.end('invalid thumbnail id')
      return
    }
    try {
      const resolved = await this.options.resolveThumbnail?.(
        descriptor.mediaId,
        descriptor.quality ?? 'standard'
      )
      if (!resolved) {
        res.statusCode = 404
        res.end('thumbnail not found')
        return
      }
      this.sendFile(
        res,
        {
          ...response,
          file: resolved.filePath,
          headers: { ...response.headers, 'content-type': resolved.contentType }
        },
        pending
      )
    } catch (error) {
      if (!res.headersSent) {
        res.statusCode = 500
        res.end(error instanceof Error ? error.message : 'thumbnail failed')
      }
    }
  }

  private sendFile(res: ServerResponse, response: BackgroundHttpResponse, pending: PendingRequest): void {
    let stat: fs.Stats
    try {
      stat = fs.statSync(response.file!)
    } catch {
      res.statusCode = 404
      res.end('not found')
      return
    }
    if (!stat.isFile()) {
      res.statusCode = 404
      res.end('not found')
      return
    }
    const range = parseRange(pending.range, stat.size)
    if (range === 'invalid') {
      res.statusCode = 416
      res.setHeader('content-range', `bytes */${stat.size}`)
      res.end()
      return
    }
    res.setHeader('accept-ranges', 'bytes')
    res.setHeader('content-type', response.headers?.['content-type'] ?? 'application/octet-stream')
    if (range) {
      const { start, end } = range
      res.statusCode = 206
      res.setHeader('content-range', `bytes ${start}-${end}/${stat.size}`)
      res.setHeader('content-length', String(end - start + 1))
      if (pending.method === 'HEAD') {
        res.end()
        return
      }
      fs.createReadStream(response.file!, { start, end }).pipe(res)
      return
    }
    res.statusCode = response.status ?? 200
    res.setHeader('content-length', String(stat.size))
    if (pending.method === 'HEAD') res.end()
    else fs.createReadStream(response.file!).pipe(res)
  }

  private allowsOrigin(origin: string): boolean {
    return this.options.corsOrigins?.has(origin) === true
  }

  private applyCorsHeaders(res: ServerResponse, origin: string): void {
    res.setHeader('access-control-allow-origin', origin)
    res.setHeader('vary', 'Origin')
    res.setHeader(
      'access-control-expose-headers',
      'content-length, content-range, content-type, accept-ranges'
    )
  }

  private sendPreflight(req: IncomingMessage, res: ServerResponse, origin: string): void {
    this.applyCorsHeaders(res, origin)
    res.setHeader('access-control-allow-methods', 'GET, HEAD, POST, OPTIONS')
    res.setHeader(
      'access-control-allow-headers',
      'authorization, content-type, range, if-none-match'
    )
    res.setHeader('access-control-max-age', '600')
    if (headerValue(req.headers['access-control-request-private-network']) === 'true') {
      res.setHeader('access-control-allow-private-network', 'true')
    }
    res.statusCode = 204
    res.end()
  }

  private onUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const origin = headerValue(req.headers.origin)
    if (this.options.corsOrigins?.size && origin && !this.allowsOrigin(origin)) {
      socket.destroy()
      return
    }
    this.wss?.handleUpgrade(req, socket, head, (ws) => {
      const connectionId = ++this.nextConnectionId
      this.sockets.set(connectionId, ws)
      this.options.sendToPlugin({
        type: 'ws-open',
        connectionId,
        plugin: this.options.plugin,
        listenerId: this.options.listenerId ?? 'default',
        url: req.url ?? '/',
        headers: normalizeHeaders(req.headers)
      })
      ws.on('message', (data) => {
        this.options.sendToPlugin({
          type: 'ws-message',
          connectionId,
          plugin: this.options.plugin,
          listenerId: this.options.listenerId ?? 'default',
          data: data.toString()
        })
      })
      ws.on('close', () => {
        this.sockets.delete(connectionId)
        this.options.sendToPlugin({
          type: 'ws-close',
          connectionId,
          plugin: this.options.plugin,
          listenerId: this.options.listenerId ?? 'default'
        })
      })
    })
  }
}

function normalizeHeaders(headers: IncomingMessage['headers']): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined) result[name] = Array.isArray(value) ? value.join(', ') : value
  }
  return result
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function sanitizeHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers ?? {})) {
    const lower = name.toLowerCase()
    if (lower === 'content-length' || lower === 'transfer-encoding' || lower === 'connection') continue
    result[name] = value
  }
  return result
}

function parseRange(
  header: string | undefined,
  size: number
): { start: number; end: number } | null | 'invalid' {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return 'invalid'
  const [, rawStart, rawEnd] = match
  let start: number
  let end: number
  if (rawStart === '') {
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid'
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(rawStart)
    end = rawEnd === '' ? size - 1 : Number(rawEnd)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
      return 'invalid'
    }
    end = Math.min(end, size - 1)
  }
  return { start, end }
}
