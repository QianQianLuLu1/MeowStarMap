import fs from 'node:fs'
import path from 'node:path'

export type ListenApprovalStatus = 'approved' | 'denied' | 'unknown'

interface StoredListenApproval {
  approved: boolean
  version: string
}

interface ListenApprovalFile {
  schema: 1
  plugins: Record<string, StoredListenApproval>
}

/**
 * 局域网监听授权（userData/plugins/listen-approvals.json）。
 * 记录到插件版本：插件升级后重新征求用户同意。
 */
export class ListenApprovalStore {
  private data: Record<string, StoredListenApproval>

  constructor(private readonly filePath: string) {
    this.data = this.load()
  }

  private load(): Record<string, StoredListenApproval> {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as unknown
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
      const plugins = (raw as ListenApprovalFile).plugins
      if (!plugins || typeof plugins !== 'object' || Array.isArray(plugins)) return {}
      const result: Record<string, StoredListenApproval> = {}
      for (const [name, value] of Object.entries(plugins)) {
        if (!value || typeof value !== 'object') continue
        const entry = value as Partial<StoredListenApproval>
        if (typeof entry.approved !== 'boolean' || typeof entry.version !== 'string') continue
        result[name] = { approved: entry.approved, version: entry.version }
      }
      return result
    } catch {
      return {}
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    const payload: ListenApprovalFile = { schema: 1, plugins: this.data }
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
    fs.renameSync(tmp, this.filePath)
  }

  status(name: string, version: string): ListenApprovalStatus {
    const entry = this.data[name]
    if (!entry || entry.version !== version) return 'unknown'
    return entry.approved ? 'approved' : 'denied'
  }

  set(name: string, version: string, approved: boolean): void {
    this.data[name] = { approved, version }
    this.save()
  }

  forget(name: string): void {
    if (!this.data[name]) return
    delete this.data[name]
    this.save()
  }
}
