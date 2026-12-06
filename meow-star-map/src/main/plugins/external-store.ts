import fs from 'node:fs'
import path from 'node:path'
import type { PluginSignatureInfo } from '../../shared/contracts/domains/plugins'
import {
  validateManifest,
  type PluginManifest
} from '../../shared/plugin-kernel/manifest'

export interface ExternalPluginRecord {
  manifest: PluginManifest
  installedAt: string
  /** 安装时的签名校验结果 */
  signature?: PluginSignatureInfo
}

interface RegistryFile {
  schema: 1
  plugins: Record<string, ExternalPluginRecord>
}

export interface ExternalRegistry {
  list(): PluginManifest[]
  get(name: string): PluginManifest | undefined
  signatureOf?(name: string): PluginSignatureInfo | undefined
}

/**
 * 已注册第三方插件（userData/plugins/registry.json）。
 * 只有经客户端安装写入本注册表的插件才会被加载；目录内容不参与发现。
 */
export class ExternalPluginStore implements ExternalRegistry {
  private registry: Record<string, ExternalPluginRecord>

  constructor(readonly rootDir: string) {
    this.registry = this.load()
  }

  private get filePath(): string {
    return path.join(this.rootDir, 'registry.json')
  }

  pluginDir(name: string): string {
    return path.join(this.rootDir, name)
  }

  private load(): Record<string, ExternalPluginRecord> {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as unknown
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
      const plugins = (raw as RegistryFile).plugins
      if (!plugins || typeof plugins !== 'object' || Array.isArray(plugins)) return {}
      const result: Record<string, ExternalPluginRecord> = {}
      for (const [name, record] of Object.entries(plugins)) {
        if (!record || typeof record !== 'object') continue
        try {
          const manifest = validateManifest(
            (record as ExternalPluginRecord).manifest
          )
          if (manifest.name !== name) continue
          const signature = (record as ExternalPluginRecord).signature
          result[name] = {
            manifest,
            installedAt:
              typeof (record as ExternalPluginRecord).installedAt === 'string'
                ? (record as ExternalPluginRecord).installedAt
                : '',
            ...(signature &&
            (signature.author === 'valid' || signature.author === 'missing') &&
            (signature.marketplace === 'valid' || signature.marketplace === 'missing')
              ? { signature }
              : {})
          }
        } catch {
          // 单条损坏不影响其它插件
        }
      }
      return result
    } catch {
      return {}
    }
  }

  private save(): void {
    fs.mkdirSync(this.rootDir, { recursive: true })
    const tmp = `${this.filePath}.tmp`
    const payload: RegistryFile = { schema: 1, plugins: this.registry }
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
    fs.renameSync(tmp, this.filePath)
  }

  list(): PluginManifest[] {
    return Object.values(this.registry).map((record) => record.manifest)
  }

  get(name: string): PluginManifest | undefined {
    return this.registry[name]?.manifest
  }

  signatureOf(name: string): PluginSignatureInfo | undefined {
    return this.registry[name]?.signature
  }

  add(record: ExternalPluginRecord): void {
    this.registry[record.manifest.name] = record
    this.save()
  }

  remove(name: string): boolean {
    if (!this.registry[name]) return false
    delete this.registry[name]
    this.save()
    return true
  }
}
