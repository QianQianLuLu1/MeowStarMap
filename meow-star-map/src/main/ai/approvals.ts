import fs from 'node:fs'
import path from 'node:path'
import type { AiGrant, AiTask } from '../../shared/contracts/domains/ai'

export type AiApprovalStatus = 'approved' | 'denied' | 'unknown'

interface StoredAiApproval {
  version: string
  approved: boolean
  tasks: AiTask[]
}

interface AiApprovalFile {
  schema: 1
  plugins: Record<string, StoredAiApproval>
}

/** 本机 AI 使用授权（userData/ai/approvals.json）：按插件版本记录，插件升级后重新征求同意 */
export class AiApprovalStore {
  private data: Record<string, StoredAiApproval>

  constructor(private readonly filePath: string) {
    this.data = this.load()
  }

  private load(): Record<string, StoredAiApproval> {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as unknown
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
      const plugins = (raw as AiApprovalFile).plugins
      if (!plugins || typeof plugins !== 'object' || Array.isArray(plugins)) return {}
      const result: Record<string, StoredAiApproval> = {}
      for (const [name, value] of Object.entries(plugins)) {
        if (!value || typeof value !== 'object') continue
        const entry = value as Partial<StoredAiApproval>
        if (
          typeof entry.version !== 'string' ||
          typeof entry.approved !== 'boolean' ||
          !Array.isArray(entry.tasks)
        ) {
          continue
        }
        result[name] = {
          version: entry.version,
          approved: entry.approved,
          tasks: entry.tasks.filter((task): task is AiTask => typeof task === 'string')
        }
      }
      return result
    } catch {
      return {}
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    const payload: AiApprovalFile = { schema: 1, plugins: this.data }
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
    fs.renameSync(tmp, this.filePath)
  }

  status(name: string, version: string, task?: AiTask): AiApprovalStatus {
    const entry = this.data[name]
    if (!entry || entry.version !== version) return 'unknown'
    if (task && !entry.tasks.includes(task)) return 'unknown'
    return entry.approved ? 'approved' : 'denied'
  }

  set(name: string, version: string, approved: boolean, tasks: AiTask[]): void {
    this.data[name] = { version, approved, tasks: [...new Set(tasks)] }
    this.save()
  }

  forget(name: string): void {
    if (!this.data[name]) return
    delete this.data[name]
    this.save()
  }

  list(): AiGrant[] {
    return Object.entries(this.data)
      .map(([plugin, entry]) => ({
        plugin,
        version: entry.version,
        status: (entry.approved ? 'approved' : 'denied') as 'approved' | 'denied',
        tasks: entry.tasks
      }))
      .sort((a, b) => a.plugin.localeCompare(b.plugin))
  }
}
