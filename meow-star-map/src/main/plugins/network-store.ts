import fs from 'node:fs'
import path from 'node:path'
import type { NetworkMethod } from '../../shared/plugin-kernel/manifest'

/** 随客户端发布、无需插件安装授权的可信域名（官方插件市场 API） */
export const CORE_NETWORK_ALLOWLIST: ReadonlySet<string> = new Set(['api.qianqianlulu.cn'])

export interface StoredNetworkEndpoint {
  origin: string
  label: string
  methods: NetworkMethod[]
  lastProbeAt: string
  lastStatus?: number
}

export interface StoredNetworkApproval {
  approvedHosts: string[]
  endpoints: StoredNetworkEndpoint[]
}

interface ApprovalFile {
  schema: 1
  plugins: Record<string, StoredNetworkApproval>
}

function emptyApproval(): StoredNetworkApproval {
  return { approvedHosts: [], endpoints: [] }
}

/** 插件网络授权与用户端点（userData/plugins/network-approvals.json） */
export class NetworkApprovalStore {
  private data: Record<string, StoredNetworkApproval>

  constructor(private readonly filePath: string) {
    this.data = this.load()
  }

  private load(): Record<string, StoredNetworkApproval> {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as unknown
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
      const plugins = (raw as ApprovalFile).plugins
      if (!plugins || typeof plugins !== 'object' || Array.isArray(plugins)) return {}
      const result: Record<string, StoredNetworkApproval> = {}
      for (const [name, value] of Object.entries(plugins)) {
        if (!value || typeof value !== 'object') continue
        const entry = value as Partial<StoredNetworkApproval>
        const approvedHosts = Array.isArray(entry.approvedHosts)
          ? entry.approvedHosts.filter((host): host is string => typeof host === 'string')
          : []
        const endpoints = Array.isArray(entry.endpoints)
          ? entry.endpoints.filter(
              (item): item is StoredNetworkEndpoint =>
                !!item &&
                typeof item.origin === 'string' &&
                typeof item.label === 'string' &&
                Array.isArray(item.methods) &&
                typeof item.lastProbeAt === 'string'
            )
          : []
        result[name] = { approvedHosts, endpoints }
      }
      return result
    } catch {
      return {}
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    const payload: ApprovalFile = { schema: 1, plugins: this.data }
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
    fs.renameSync(tmp, this.filePath)
  }

  get(name: string): StoredNetworkApproval {
    const value = this.data[name]
    return value
      ? { approvedHosts: [...value.approvedHosts], endpoints: value.endpoints.map((item) => ({ ...item })) }
      : emptyApproval()
  }

  approveHosts(name: string, hosts: string[]): void {
    const current = this.data[name] ?? emptyApproval()
    const merged = new Set(current.approvedHosts)
    for (const host of hosts) merged.add(host.toLowerCase())
    this.data[name] = { ...current, approvedHosts: [...merged] }
    this.save()
  }

  setEndpoint(name: string, endpoint: StoredNetworkEndpoint): void {
    const current = this.data[name] ?? emptyApproval()
    const endpoints = current.endpoints.filter((item) => item.origin !== endpoint.origin)
    endpoints.unshift(endpoint)
    this.data[name] = { ...current, endpoints: endpoints.slice(0, 10) }
    this.save()
  }

  forget(name: string): void {
    if (!this.data[name]) return
    delete this.data[name]
    this.save()
  }
}
