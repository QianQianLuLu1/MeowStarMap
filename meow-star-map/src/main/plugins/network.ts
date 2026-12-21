import { lookup } from 'node:dns/promises'
import https from 'node:https'
import net from 'node:net'
import { URL } from 'node:url'
import {
  MAX_INSTALL_PACKAGE_BYTES,
  MAX_NETWORK_BODY_BYTES,
  MAX_NETWORK_RESPONSE_BYTES,
  type NetRequestInput,
  type NetResponse,
  type NetworkProbeResult,
  type NetworkState
} from '../../shared/contracts/domains/plugins'
import type {
  NetworkMethod,
  PluginManifest
} from '../../shared/plugin-kernel/manifest'
import {
  CORE_NETWORK_ALLOWLIST,
  NetworkApprovalStore,
  type StoredNetworkEndpoint
} from './network-store'
import type { PluginSecretStore } from './secrets'

// @core-change: 插件网络与密钥能力由宿主代管，禁止插件直连外网或读取原始密钥
const MAX_CONCURRENCY = 4
const DEFAULT_TIMEOUT_MS = 30_000
const PROBE_TIMEOUT_MS = 8_000
const BLOCKED_HEADERS = new Set([
  'host',
  'cookie',
  'authorization',
  'connection',
  'content-length',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer'
])

export interface NetworkPluginSource {
  getManifest(name: string): PluginManifest | undefined
  isEnabled(name: string): boolean
}

export interface PluginNetworkOptions {
  approvals: NetworkApprovalStore
  secrets: PluginSecretStore
  source: NetworkPluginSource
  log: (message: string, data?: Record<string, unknown>) => void
}

interface HttpResult {
  status: number
  headers: Record<string, string>
  body: Buffer
}

function fail(message: string): never {
  throw new Error(message)
}

function isPrivateIpv4(address: string): boolean {
  const parts = address.split('.').map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true
  }
  const [a = 0, b = 0] = parts
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51) ||
    (a === 203 && b === 0) ||
    a >= 224
  )
}

export function isPrivateAddress(address: string): boolean {
  const family = net.isIP(address)
  if (family === 4) return isPrivateIpv4(address)
  if (family !== 6) return true
  const value = address.toLowerCase()
  if (value === '::' || value === '::1') return true
  if (value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb')) {
    return true
  }
  if (value.startsWith('fc') || value.startsWith('fd')) return true
  if (value.startsWith('ff')) return true
  if (value.startsWith('2001:db8')) return true
  if (value.startsWith('::ffff:')) return isPrivateIpv4(value.slice('::ffff:'.length))
  return false
}

/** 代理软件的 fake-ip 网段（198.18.0.0/15）；仅对官方白名单域名放行 */
function isFakeIpv4(address: string): boolean {
  const parts = address.split('.').map(Number)
  return parts.length === 4 && parts[0] === 198 && (parts[1] === 18 || parts[1] === 19)
}

async function resolvePublicAddress(host: string): Promise<{ address: string; family: 4 | 6 }> {
  if (net.isIP(host)) fail('网络地址必须使用域名，不允许直接填写 IP')
  let records: Array<{ address: string; family: number }>
  try {
    records = await lookup(host, { all: true, verbatim: true })
  } catch {
    fail('域名解析失败')
  }
  if (records.length === 0) fail('域名没有可用地址')
  const allowFakeIp = CORE_NETWORK_ALLOWLIST.has(host)
  const usable = records.filter(
    (record) => !isPrivateAddress(record.address) || (allowFakeIp && isFakeIpv4(record.address))
  )
  if (usable.length === 0) fail('目标地址位于内网或保留网段，已阻止')
  const preferred = usable.find((record) => record.family === 4) ?? usable[0]
  if (!preferred) fail('域名没有可用地址')
  return { address: preferred.address, family: preferred.family === 6 ? 6 : 4 }
}

function parseHttpsUrl(value: string): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    fail('URL 格式无效')
  }
  if (url.protocol !== 'https:') fail('只允许 https 请求')
  if (url.username || url.password) fail('URL 不能包含账号密码')
  if (!url.hostname) fail('URL 缺少主机名')
  if (url.hash) fail('URL 不能包含 fragment')
  return url
}

function sanitizeHeaders(input: Record<string, string> | undefined): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const [rawName, value] of Object.entries(input ?? {})) {
    const name = rawName.toLowerCase()
    if (!/^[a-z0-9-]+$/.test(name) || BLOCKED_HEADERS.has(name) || name.startsWith('proxy-')) continue
    if (/[\r\n]/.test(value)) continue
    headers[name] = value
  }
  return headers
}

function sendHttps(
  url: URL,
  method: NetworkMethod,
  headers: Record<string, string>,
  body: Buffer | null,
  timeoutMs: number,
  maxResponseBytes = MAX_NETWORK_RESPONSE_BYTES
): Promise<HttpResult> {
  return (async () => {
    const target = await resolvePublicAddress(url.hostname)
    return new Promise<HttpResult>((resolve, reject) => {
      const request = https.request(
        {
          protocol: 'https:',
          host: target.address,
          family: target.family,
          port: url.port ? Number(url.port) : 443,
          path: `${url.pathname}${url.search}`,
          method,
          headers: { ...headers, host: url.host },
          servername: url.hostname,
          rejectUnauthorized: true,
          agent: false,
          timeout: timeoutMs
        },
        (response) => {
          const chunks: Buffer[] = []
          let size = 0
          response.on('data', (chunk: Buffer) => {
            size += chunk.length
            if (size > maxResponseBytes) {
              request.destroy(
                new Error(
                  `响应超过 ${maxResponseBytes / (1024 * 1024)}MB 上限：请减少分页大小或批量条数后重试`
                )
              )
              return
            }
            chunks.push(chunk)
          })
          response.on('error', (error) => reject(error))
          response.on('end', () => {
            const responseHeaders: Record<string, string> = {}
            for (const [name, value] of Object.entries(response.headers)) {
              if (name === 'set-cookie' || value === undefined) continue
              responseHeaders[name] = Array.isArray(value) ? value.join(', ') : value
            }
            resolve({
              status: response.statusCode ?? 0,
              headers: responseHeaders,
              body: Buffer.concat(chunks)
            })
          })
        }
      )
      request.on('timeout', () => request.destroy(new Error('请求超时')))
      request.on('error', (error) => reject(error))
      if (body) request.write(body)
      request.end()
    })
  })()
}

/**
 * 插件网络能力：只允许已授权域名/端点，DNS 固定到公网地址，
 * 不跟随重定向，不读取 cookie/系统代理。
 */
export class PluginNetworkService {
  private readonly active = new Map<string, number>()

  constructor(private readonly options: PluginNetworkOptions) {}

  private manifest(name: string): PluginManifest {
    const manifest = this.options.source.getManifest(name)
    if (!manifest) fail(`插件未注册：${name}`)
    return manifest
  }

  private networkManifest(name: string): PluginManifest {
    const manifest = this.manifest(name)
    if (!manifest.permissions.includes('net.request') || !manifest.network) {
      fail('插件未声明 net.request 网络权限')
    }
    return manifest
  }

  /** 域名授权对 net.request 与 net.ws 共用，不要求插件声明 HTTP 权限 */
  private declaredNetwork(name: string): PluginManifest {
    const manifest = this.manifest(name)
    if (!manifest.network) fail('插件未声明网络配置')
    return manifest
  }

  private approval(name: string): ReturnType<NetworkApprovalStore['get']> {
    return this.options.approvals.get(name)
  }

  pendingHosts(manifest: PluginManifest): string[] {
    if (!manifest.network) return []
    const approved = new Set(this.options.approvals.get(manifest.name).approvedHosts)
    return manifest.network.hosts.filter(
      (host) => !CORE_NETWORK_ALLOWLIST.has(host) && !approved.has(host)
    )
  }

  approveHosts(name: string, hosts: string[]): void {
    const manifest = this.declaredNetwork(name)
    const declared = new Set(manifest.network?.hosts ?? [])
    const safe = hosts.filter((host) => declared.has(host))
    if (safe.length > 0) this.options.approvals.approveHosts(name, safe)
  }

  approvePending(name: string): NetworkState {
    const manifest = this.declaredNetwork(name)
    this.approveHosts(name, this.pendingHosts(manifest))
    return this.state(name)
  }

  state(name: string): NetworkState {
    const manifest = this.manifest(name)
    const approval = this.approval(name)
    const network = manifest.network
    const declaredHosts = network?.hosts ?? []
    // 核心可信域名本身不需要插件授权，状态里也要显示为已授权，否则 UI 会一直提示未授权且无法批准
    const approvedHosts = [
      ...new Set([
        ...approval.approvedHosts.filter(
          (host) => CORE_NETWORK_ALLOWLIST.has(host) || declaredHosts.includes(host)
        ),
        ...declaredHosts.filter((host) => CORE_NETWORK_ALLOWLIST.has(host))
      ])
    ]
    return {
      name,
      hosts: declaredHosts,
      methods: network?.methods ?? [],
      ...(network?.userEndpoint ? { userEndpoint: network.userEndpoint } : {}),
      approvedHosts,
      endpoints: approval.endpoints
    }
  }

  private assertProbeAllowed(manifest: PluginManifest, url: URL): void {
    if (!manifest.network) fail('插件未声明网络配置')
    const host = url.hostname.toLowerCase()
    if (manifest.network.userEndpoint) return
    if (!manifest.network.hosts.includes(host)) fail('探测地址不在插件声明的域名内')
    if (url.port && url.port !== '443') fail('固定域名只允许 443 端口')
  }

  async probe(name: string, rawUrl: string): Promise<NetworkProbeResult> {
    const manifest = this.networkManifest(name)
    let url: URL
    try {
      url = parseHttpsUrl(rawUrl)
      this.assertProbeAllowed(manifest, url)
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
    const probe = manifest.network?.probe
    if (probe) {
      url.pathname = probe.path
      url.search = ''
    }
    const method = probe?.method ?? 'HEAD'
    const started = Date.now()
    try {
      const result = await sendHttps(url, method, { accept: '*/*' }, null, PROBE_TIMEOUT_MS)
      return {
        ok: true,
        message: result.status > 0 ? `网络可达（HTTP ${result.status}）` : '网络可达',
        status: result.status,
        latencyMs: Date.now() - started
      }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
        latencyMs: Date.now() - started
      }
    }
  }

  async saveEndpoint(name: string, rawUrl: string): Promise<NetworkState> {
    const manifest = this.networkManifest(name)
    const config = manifest.network?.userEndpoint
    if (!config) fail('插件未声明 userEndpoint')
    const url = parseHttpsUrl(rawUrl)
    const result = await this.probe(name, url.href)
    if (!result.ok) fail(`探测失败：${result.message}`)
    const endpoint: StoredNetworkEndpoint = {
      origin: url.origin,
      label: config.label,
      methods: config.methods,
      lastProbeAt: new Date().toISOString(),
      ...(result.status !== undefined ? { lastStatus: result.status } : {})
    }
    this.options.approvals.setEndpoint(name, endpoint)
    this.options.log('插件网络端点已保存', { plugin: name, origin: endpoint.origin })
    return this.state(name)
  }

  private assertAllowed(manifest: PluginManifest, url: URL, method: NetworkMethod): void {
    const host = url.hostname.toLowerCase()
    const approval = this.approval(manifest.name)
    const core = CORE_NETWORK_ALLOWLIST.has(host)
    const approvedHost = approval.approvedHosts.includes(host) && (manifest.network?.hosts ?? []).includes(host)
    const endpoint = approval.endpoints.find((item) => item.origin === url.origin)
    if (!core && !approvedHost && !endpoint) fail(`域名未授权：${host}`)
    if (!endpoint && url.port && url.port !== '443') fail('固定域名只允许 443 端口')
    const methods = endpoint ? endpoint.methods : (manifest.network?.methods ?? [])
    if (!methods.includes(method)) fail(`方法未授权：${method}`)
  }

  async request(input: NetRequestInput): Promise<NetResponse> {
    const manifest = this.networkManifest(input.plugin)
    if (!this.options.source.isEnabled(input.plugin)) fail(`插件未启用：${input.plugin}`)
    const url = parseHttpsUrl(input.url)
    this.assertAllowed(manifest, url, input.method)
    const current = this.active.get(input.plugin) ?? 0
    if (current >= MAX_CONCURRENCY) fail('并发请求过多，请稍后重试')
    const body = input.body
      ? Buffer.from(input.body, input.bodyEncoding === 'base64' ? 'base64' : 'utf8')
      : null
    if (body && body.length > MAX_NETWORK_BODY_BYTES) {
      fail(
        `请求体超过 ${MAX_NETWORK_BODY_BYTES / (1024 * 1024)}MB 上限：请减少分页大小或批量条数后重试`
      )
    }
    const headers = sanitizeHeaders(input.headers)
    if (input.auth) {
      const secret = this.options.secrets.get(input.plugin, input.auth.secretId)
      if (!secret) fail(`密钥不存在：${input.auth.secretId}`)
      headers.authorization =
        input.auth.type === 'bearer' ? `Bearer ${secret}` : `Basic ${Buffer.from(secret, 'utf8').toString('base64')}`
    }
    this.active.set(input.plugin, current + 1)
    try {
      // @core-change: 仅为官方市场下载插件包放宽响应上限，其他请求仍限 20 MB
      const isMarketDownload =
        manifest.name === 'meow-star-map.plugin-market' &&
        url.origin === 'https://api.qianqianlulu.cn' &&
        input.method === 'GET' &&
        input.responseType === 'base64'
      const result = await sendHttps(
        url,
        input.method,
        headers,
        body,
        input.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        isMarketDownload ? MAX_INSTALL_PACKAGE_BYTES : MAX_NETWORK_RESPONSE_BYTES
      )
      const bodyText =
        input.responseType === 'base64'
          ? result.body.toString('base64')
          : result.body.toString('utf8')
      this.options.log('插件网络请求', {
        plugin: input.plugin,
        host: url.hostname,
        method: input.method,
        status: result.status,
        bytes: result.body.length
      })
      return { status: result.status, headers: result.headers, body: bodyText, truncated: false }
    } finally {
      const next = (this.active.get(input.plugin) ?? 1) - 1
      if (next <= 0) this.active.delete(input.plugin)
      else this.active.set(input.plugin, next)
    }
  }

  secretSet(name: string, secretId: string, value: string): void {
    this.networkManifest(name)
    this.options.secrets.set(name, secretId, value)
  }

  secretHas(name: string, secretId: string): boolean {
    this.manifest(name)
    return this.options.secrets.has(name, secretId)
  }

  secretRemove(name: string, secretId: string): void {
    this.manifest(name)
    this.options.secrets.remove(name, secretId)
  }

  forget(name: string): void {
    this.options.approvals.forget(name)
    this.options.secrets.forget(name)
    this.active.delete(name)
  }
}
