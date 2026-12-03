import fs from 'node:fs'
import path from 'node:path'

export interface PluginStateEntry {
  enabled: boolean
  disabledReason?: string
}

export type PluginStateFile = Record<string, PluginStateEntry>

/**
 * 插件启停状态持久化（userData/plugins-state.json）。
 * 原子写（tmp + rename）；损坏文件按空状态处理（fail-open，不阻塞启动）。
 */
export class PluginStateStore {
  constructor(private readonly filePath: string) {}

  load(): PluginStateFile {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as unknown
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
      const result: PluginStateFile = {}
      for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!value || typeof value !== 'object') continue
        const entry = value as Record<string, unknown>
        if (typeof entry.enabled !== 'boolean') continue
        result[name] = {
          enabled: entry.enabled,
          ...(typeof entry.disabledReason === 'string'
            ? { disabledReason: entry.disabledReason }
            : {})
        }
      }
      return result
    } catch {
      return {}
    }
  }

  save(state: PluginStateFile): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf-8')
    fs.renameSync(tmp, this.filePath)
  }
}
