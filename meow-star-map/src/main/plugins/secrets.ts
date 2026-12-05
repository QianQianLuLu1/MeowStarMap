import fs from 'node:fs'
import path from 'node:path'
import { safeStorage } from 'electron'

const MAX_SECRET_BYTES = 8192

interface SecretFile {
  schema: 1
  plugins: Record<string, Record<string, string>>
}

/** 插件密钥宿主托管：磁盘只存 safeStorage 密文，插件接口只写不读 */
export class PluginSecretStore {
  private data: Record<string, Record<string, string>>

  constructor(private readonly filePath: string) {
    this.data = this.load()
  }

  private load(): Record<string, Record<string, string>> {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as unknown
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
      const plugins = (raw as SecretFile).plugins
      if (!plugins || typeof plugins !== 'object' || Array.isArray(plugins)) return {}
      const result: Record<string, Record<string, string>> = {}
      for (const [name, value] of Object.entries(plugins)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue
        const entries: Record<string, string> = {}
        for (const [id, encrypted] of Object.entries(value)) {
          if (typeof encrypted === 'string') entries[id] = encrypted
        }
        result[name] = entries
      }
      return result
    } catch {
      return {}
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    const payload: SecretFile = { schema: 1, plugins: this.data }
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
    fs.renameSync(tmp, this.filePath)
  }

  set(plugin: string, secretId: string, value: string): void {
    if (Buffer.byteLength(value, 'utf8') > MAX_SECRET_BYTES) throw new Error('密钥超过大小上限')
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储不可用，无法保存密钥')
    const encrypted = safeStorage.encryptString(value).toString('base64')
    this.data[plugin] = { ...(this.data[plugin] ?? {}), [secretId]: encrypted }
    this.save()
  }

  has(plugin: string, secretId: string): boolean {
    return Boolean(this.data[plugin]?.[secretId])
  }

  get(plugin: string, secretId: string): string | null {
    const encrypted = this.data[plugin]?.[secretId]
    if (!encrypted) return null
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储不可用，无法读取密钥')
    try {
      return safeStorage.decryptString(Buffer.from(encrypted, 'base64'))
    } catch {
      throw new Error('密钥解密失败')
    }
  }

  remove(plugin: string, secretId: string): void {
    const entries = this.data[plugin]
    if (!entries?.[secretId]) return
    delete entries[secretId]
    if (Object.keys(entries).length === 0) delete this.data[plugin]
    this.save()
  }

  forget(plugin: string): void {
    if (!this.data[plugin]) return
    delete this.data[plugin]
    this.save()
  }
}
