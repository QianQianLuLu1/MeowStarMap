import https from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { BrowserServiceRegistry } from './browser-services'
import type { TlsIdentityProvider } from '../sync/local-server'

const DEFAULT_DISCOVERY_PORT = 27126
const DISCOVERY_PATH = '/.well-known/meowstarmap/services'

interface DiscoveryOptions {
  registry: BrowserServiceRegistry
  tls: TlsIdentityProvider
  port?: number
  log?: (message: string) => void
}

/**
 * 固定的本机服务发现端点。网页不知道插件实际端口时，先请求这里。
 * 发现响应只包含 endpoint 元数据；用户鉴权/配对 token 由插件负责。
 */
export class BrowserDiscoveryServer {
  private server: https.Server | null = null
  private port = 0

  constructor(private readonly options: DiscoveryOptions) {}

  get listenPort(): number {
    return this.port
  }

  async sync(): Promise<void> {
    if (this.options.registry.list().length === 0) {
      await this.stop()
      return
    }
    if (this.server) return
    try {
      await this.start()
    } catch (error) {
      this.options.log?.(
        `浏览器服务发现启动失败：${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    this.port = 0
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  private async start(): Promise<void> {
    const identity = this.options.tls.getOrCreate()
    const server = https.createServer(
      { key: identity.keyPem, cert: identity.certificatePem },
      (req, res) => this.handle(req, res)
    )
    this.server = server
    const requested = this.options.port ?? DEFAULT_DISCOVERY_PORT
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
        server.listen(requested, '127.0.0.1')
      })
    } catch (error) {
      this.server = null
      server.close()
      throw error
    }
    const address = server.address()
    this.port = typeof address === 'object' && address ? address.port : requested
    this.options.log?.(`浏览器服务发现监听 127.0.0.1:${this.port}`)
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined
    const allowedOrigins = this.options.registry.origins()
    const allowed = allowedOrigins.length === 0 || Boolean(origin && allowedOrigins.includes(origin))
    if (origin && !allowed) {
      res.statusCode = 403
      res.end('origin not allowed')
      return
    }
    if (allowed && origin) {
      res.setHeader('access-control-allow-origin', origin)
      res.setHeader('vary', 'Origin')
    } else if (allowedOrigins.length === 0) {
      res.setHeader('access-control-allow-origin', '*')
    }
    res.setHeader('cache-control', 'no-store')

    if (req.method === 'OPTIONS') {
      res.setHeader('access-control-allow-methods', 'GET, OPTIONS')
      res.setHeader('access-control-allow-headers', 'authorization, content-type')
      res.setHeader('access-control-max-age', '600')
      const privateNetwork = req.headers['access-control-request-private-network']
      if (privateNetwork === 'true' || (Array.isArray(privateNetwork) && privateNetwork.includes('true'))) {
        res.setHeader('access-control-allow-private-network', 'true')
      }
      res.statusCode = 204
      res.end()
      return
    }
    if (req.method !== 'GET' || (req.url ?? '').split('?')[0] !== DISCOVERY_PATH) {
      res.statusCode = 404
      res.end('not found')
      return
    }
    const body = JSON.stringify({
      version: 1,
      services: this.options.registry.list()
    })
    res.statusCode = 200
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('content-length', String(Buffer.byteLength(body)))
    res.end(body)
  }
}
