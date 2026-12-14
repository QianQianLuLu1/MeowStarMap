import dgram from 'node:dgram'
import dns from 'node:dns/promises'
import { randomBytes } from 'node:crypto'
import os from 'node:os'
import { createBindingRequest, parseBindingResponse, type StunEndpoint, type StunMapping } from './stun'

export type NatMapping = 'eim' | 'adm' | 'apdm' | 'unknown'
export type NatFiltering = 'eif' | 'adf' | 'apdf' | 'unknown'

export interface ProbeSummary {
  version: 1
  probedAt: string
  interfaces: { kind: 'wifi' | 'ethernet' | 'cellular' | 'vpn' | 'other' }[]
  ipv4: {
    egress: 'public' | 'cgnat' | 'private' | 'unknown'
    udpAllowed: boolean
    mapping: NatMapping
    filtering: NatFiltering
  }
  ipv6: {
    available: boolean
    outbound: boolean
    inbound: 'open' | 'address-restricted' | 'port-restricted' | 'blocked' | 'unknown'
    prefixStable: boolean
  }
  quality: { rttMs?: number; jitterMs?: number; lossPct?: number }
  budget: {
    uploadedTodayBytes: number
    uploadedMonthBytes: number
    capMbps: number
    throttled: boolean
  }
  path: 'direct' | 'proxy' | 'vpn' | 'unknown'
  confidence: 'high' | 'medium' | 'low'
  reasons: string[]
}

export interface ProbeBudget {
  uploadedTodayBytes: number
  uploadedMonthBytes: number
  capMbps: number
  throttled: boolean
}

interface EndpointResult {
  endpoint: StunEndpoint
  mapping: StunMapping
  rttMs: number
}

interface Options {
  endpoints?: StunEndpoint[]
  timeoutMs?: number
  cacheTtlMs?: number
  getBudget(): ProbeBudget
}

const DEFAULT_ENDPOINTS: StunEndpoint[] = [
  { host: 'stun.miwifi.com', port: 3478 },
  { host: 'stun.chat.bilibili.com', port: 3478 },
  { host: 'stun.hitv.com', port: 3478 },
  { host: 'stun.cloudflare.com', port: 3478 }
]

const CGNAT = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./
const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/
const FAKE_IP = /^198\.1[89]\./

/** STUN 探针：只记录可观测事实；任何不确定结论都标 unknown + 低置信度。 */
export class NetworkProbeService {
  private cache: { fingerprint: string; at: number; summary: ProbeSummary } | null = null
  private lastV6Prefix: string | null = null
  private readonly endpoints: StunEndpoint[]
  private readonly timeoutMs: number
  private readonly cacheTtlMs: number

  constructor(private readonly options: Options) {
    this.endpoints = options.endpoints ?? DEFAULT_ENDPOINTS
    this.timeoutMs = options.timeoutMs ?? 1200
    this.cacheTtlMs = options.cacheTtlMs ?? 10 * 60_000
  }

  invalidate(): void {
    this.cache = null
  }

  async probe(force = false): Promise<ProbeSummary> {
    const interfaces = inspectInterfaces()
    const fingerprint = JSON.stringify({
      ifaces: interfaces.fingerprint,
      endpoints: this.endpoints
    })
    if (
      !force &&
      this.cache &&
      this.cache.fingerprint === fingerprint &&
      Date.now() - this.cache.at < this.cacheTtlMs
    ) {
      return this.cache.summary
    }

    const reasons = new Set<string>(interfaces.reasons)
    const v4Endpoints = await resolveEndpoints(this.endpoints, 4, reasons)
    const v6Endpoints = await resolveEndpoints(this.endpoints, 6, reasons)

    const [firstPort, secondPort] = await Promise.all([
      probePort(v4Endpoints, this.timeoutMs, 4),
      probePort(v4Endpoints, this.timeoutMs, 4)
    ])
    const responses = firstPort
    const udpAllowed = responses.length > 0 || secondPort.length > 0
    if (!udpAllowed) reasons.add('udp_timeout')

    const mappingResult = classifyMapping(responses)
    if (mappingResult.multiEgress) reasons.add('multi_egress')
    if (mappingResult.mapping === 'apdm') reasons.add('symmetric_likely')

    const mapped = responses[0]?.mapping
    const egress = classifyEgress(mapped?.address, interfaces.hasCgnat)
    if (egress === 'cgnat') reasons.add('cgnat')

    let outbound6 = false
    if (interfaces.globalV6.length > 0 && v6Endpoints.length > 0) {
      const v6 = await probeIpv6(v6Endpoints, interfaces.globalV6[0]!, this.timeoutMs)
      outbound6 = v6 > 0
      if (!outbound6) reasons.add('ipv6_no_response')
    } else if (interfaces.globalV6.length === 0) {
      reasons.add('no_ipv6')
    }

    const prefix = interfaces.globalV6[0] ? prefix64(interfaces.globalV6[0]) : null
    const prefixStable =
      this.lastV6Prefix === null || prefix === null ? true : prefix === this.lastV6Prefix
    if (prefix && !prefixStable) reasons.add('ipv6_prefix_changed')
    if (prefix) this.lastV6Prefix = prefix

    const sameMapping =
      responses.length >= 2 &&
      responses.every(
        (item) =>
          item.mapping.address === responses[0]!.mapping.address &&
          item.mapping.port === responses[0]!.mapping.port
      )
    const confidence = computeConfidence(
      responses.length,
      sameMapping,
      reasons.has('fake_ip') || reasons.has('tun_adapter')
    )
    if (responses.length > 0 && responses.length < 3) reasons.add('stun_quorum_low')

    const rttValues = responses.map((item) => item.rttMs)
    const summary: ProbeSummary = {
      version: 1,
      probedAt: new Date().toISOString(),
      interfaces: [...interfaces.kinds].map((kind) => ({ kind })),
      ipv4: {
        egress,
        udpAllowed,
        mapping: mappingResult.mapping,
        filtering: 'unknown'
      },
      ipv6: {
        available: interfaces.globalV6.length > 0,
        outbound: outbound6,
        inbound: 'unknown',
        prefixStable
      },
      quality: rttValues.length > 0 ? { rttMs: Math.round(median(rttValues)) } : {},
      budget: this.options.getBudget(),
      path: interfaces.path,
      confidence,
      reasons: [...reasons]
    }
    this.cache = { fingerprint, at: Date.now(), summary }
    return summary
  }
}

interface InterfaceInfo {
  kinds: Set<'wifi' | 'ethernet' | 'cellular' | 'vpn' | 'other'>
  globalV6: string[]
  reasons: string[]
  hasCgnat: boolean
  path: 'direct' | 'proxy' | 'vpn' | 'unknown'
  fingerprint: string
}

function inspectInterfaces(): InterfaceInfo {
  const kinds = new Set<'wifi' | 'ethernet' | 'cellular' | 'vpn' | 'other'>()
  const globalV6: string[] = []
  const reasons = new Set<string>()
  const fingerprintParts: string[] = []
  let hasCgnat = false
  let tun = false
  let proxyLike = false
  const all = os.networkInterfaces()
  for (const [name, entries] of Object.entries(all)) {
    for (const entry of entries ?? []) {
      if (entry.internal) continue
      fingerprintParts.push(`${name}|${entry.family}|${entry.address}|${entry.netmask}`)
      const lower = name.toLowerCase()
      if (/^(wi-?fi|wlan|wlp|wireless)/.test(lower)) kinds.add('wifi')
      else if (/^(eth|en\d|ethernet)/.test(lower)) kinds.add('ethernet')
      else if (/(wwan|rmnet|cellular|mobile)/.test(lower)) kinds.add('cellular')
      else if (/(vpn|tun|tap|wg|wireguard|meta|clash)/.test(lower)) kinds.add('vpn')
      else kinds.add('other')
      if (/(tun|tap|wg|wireguard|meta|clash|vpn)/.test(lower)) tun = true
      if (/(meta|clash|fake)/.test(lower)) proxyLike = true
      if (entry.family === 'IPv4') {
        if (CGNAT.test(entry.address)) hasCgnat = true
        if (FAKE_IP.test(entry.address)) {
          reasons.add('fake_ip')
          proxyLike = true
        }
      }
      if (entry.family === 'IPv6') {
        const normalized = entry.address.toLowerCase()
        if (
          !normalized.startsWith('fe80') &&
          !/^f[cd]/.test(normalized) &&
          !normalized.startsWith('::1')
        ) {
          globalV6.push(entry.address)
        }
      }
    }
  }
  if (tun) reasons.add('tun_adapter')
  if (hasCgnat) reasons.add('cgnat_local')
  const path = proxyLike ? 'proxy' : tun ? 'vpn' : kinds.size > 0 ? 'direct' : 'unknown'
  return {
    kinds,
    globalV6,
    reasons: [...reasons],
    hasCgnat,
    path,
    fingerprint: fingerprintParts.sort().join(';')
  }
}

async function resolveEndpoints(
  endpoints: StunEndpoint[],
  family: 4 | 6,
  reasons: Set<string>
): Promise<Array<{ host: string; port: number; address: string }>> {
  const result: Array<{ host: string; port: number; address: string }> = []
  for (const endpoint of endpoints.slice(0, 6)) {
    try {
      const entries = await dns.lookup(endpoint.host, { all: true, family, verbatim: true })
      for (const entry of entries) {
        if (entry.family !== family) continue
        if (family === 4 && FAKE_IP.test(entry.address)) {
          reasons.add('fake_ip')
          continue
        }
        result.push({ host: endpoint.host, port: endpoint.port ?? 3478, address: entry.address })
        break
      }
    } catch {
      // 单个端点解析失败不改变结论
    }
  }
  return result
}

function probePort(
  endpoints: Array<{ host: string; port: number; address: string }>,
  timeoutMs: number,
  family: 4 | 6
): Promise<EndpointResult[]> {
  return new Promise((resolve) => {
    if (endpoints.length === 0) {
      resolve([])
      return
    }
    const socket = dgram.createSocket(family === 6 ? 'udp6' : 'udp4')
    const pending = new Map<
      string,
      { endpoint: StunEndpoint; started: number; timer: NodeJS.Timeout; transaction: Buffer }
    >()
    const results: EndpointResult[] = []
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      for (const item of pending.values()) clearTimeout(item.timer)
      pending.clear()
      try {
        socket.close()
      } catch {
        // 已关闭
      }
      resolve(results)
    }
    socket.on('error', finish)
    socket.on('message', (packet, _remote) => {
      for (const [key, item] of pending) {
        const mapping = parseBindingResponse(packet, item.transaction)
        if (!mapping) continue
        pending.delete(key)
        clearTimeout(item.timer)
        results.push({
          endpoint: item.endpoint,
          mapping,
          rttMs: Date.now() - item.started
        })
        break
      }
      if (pending.size === 0) finish()
    })
    socket.bind({ address: family === 6 ? '::' : '0.0.0.0', port: 0 }, () => {
      for (const endpoint of endpoints) {
        const transaction = randomBytes(12)
        const key = `${endpoint.address}:${endpoint.port}`
        const timer = setTimeout(() => {
          pending.delete(key)
          if (pending.size === 0) finish()
        }, timeoutMs)
        pending.set(key, {
          endpoint: { host: endpoint.host, port: endpoint.port },
          started: Date.now(),
          timer,
          transaction
        })
        void (async () => {
          try {
            const target = await dns.lookup(endpoint.address, { family })
            socket.send(
              createBindingRequest(transaction),
              endpoint.port,
              target.address,
              () => {}
            )
          } catch {
            clearTimeout(timer)
            pending.delete(key)
            if (pending.size === 0) finish()
          }
        })()
      }
      if (pending.size === 0) finish()
    })
    const guard = setTimeout(finish, timeoutMs + 200)
    guard.unref()
  })
}

async function probeIpv6(
  endpoints: Array<{ host: string; port: number; address: string }>,
  bindAddress: string,
  timeoutMs: number
): Promise<number> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp6')
    const pending = new Map<string, { transaction: Buffer; timer: NodeJS.Timeout }>()
    let success = 0
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      for (const item of pending.values()) clearTimeout(item.timer)
      pending.clear()
      try {
        socket.close()
      } catch {
        // 已关闭
      }
      resolve(success)
    }
    socket.on('error', finish)
    socket.on('message', (packet) => {
      for (const [key, item] of pending) {
        if (!parseBindingResponse(packet, item.transaction)) continue
        pending.delete(key)
        clearTimeout(item.timer)
        success += 1
        break
      }
      if (pending.size === 0) finish()
    })
    socket.bind({ address: bindAddress, port: 0 }, () => {
      for (const endpoint of endpoints.slice(0, 3)) {
        const transaction = randomBytes(12)
        const key = `${endpoint.address}:${endpoint.port}`
        const timer = setTimeout(() => {
          pending.delete(key)
          if (pending.size === 0) finish()
        }, timeoutMs)
        pending.set(key, { transaction, timer })
        socket.send(createBindingRequest(transaction), endpoint.port, endpoint.address, () => {})
      }
      if (pending.size === 0) finish()
    })
    const guard = setTimeout(finish, timeoutMs + 200)
    guard.unref()
  })
}

function classifyMapping(results: EndpointResult[]): {
  mapping: NatMapping
  multiEgress: boolean
} {
  const uniqueEndpoints = new Set(results.map((item) => `${item.endpoint.host}:${item.endpoint.port}`))
  if (uniqueEndpoints.size < 2) return { mapping: 'unknown', multiEgress: false }
  const ips = new Set(results.map((item) => item.mapping.address))
  if (ips.size > 1) return { mapping: 'unknown', multiEgress: true }
  const ports = new Set(results.map((item) => item.mapping.port))
  return { mapping: ports.size === 1 ? 'eim' : 'apdm', multiEgress: false }
}

function classifyEgress(
  address: string | undefined,
  localCgnat: boolean
): 'public' | 'cgnat' | 'private' | 'unknown' {
  if (localCgnat) return 'cgnat'
  if (!address) return 'unknown'
  if (CGNAT.test(address)) return 'cgnat'
  if (PRIVATE.test(address)) return 'private'
  return 'public'
}

export function computeConfidence(
  responses: number,
  sameMapping: boolean,
  viaTunnel: boolean
): 'high' | 'medium' | 'low' {
  if (responses >= 3 && sameMapping && !viaTunnel) return 'high'
  if (responses >= 2 && sameMapping) return 'medium'
  return 'low'
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!
}

function prefix64(address: string): string {
  const expanded = address.toLowerCase()
  const groups = expanded.split(':')
  if (groups.length < 4) return expanded
  return groups.slice(0, 4).join(':')
}
