import fs from 'node:fs'
import path from 'node:path'

const MAX_KEY_LENGTH = 128
const MAX_PLUGIN_BYTES = 512 * 1024

interface StorageFile {
  schema: 1
  plugins: Record<string, Record<string, unknown>>
}

function serializedSize(value: unknown): number {
  const text = JSON.stringify(value)
  if (text === undefined) throw new Error('存储值必须是可 JSON 序列化的数据')
  return Buffer.byteLength(text, 'utf8')
}

/** 插件命名空间存储：按插件隔离、限额，卸载时整体清理 */
export class PluginStorageStore {
  private data: Record<string, Record<string, unknown>>

  constructor(private readonly filePath: string) {
    this.data = this.load()
  }

  private load(): Record<string, Record<string, unknown>> {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as unknown
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
      const plugins = (raw as StorageFile).plugins
      if (!plugins || typeof plugins !== 'object' || Array.isArray(plugins)) return {}
      const result: Record<string, Record<string, unknown>> = {}
      for (const [name, value] of Object.entries(plugins)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue
        result[name] = value as Record<string, unknown>
      }
      return result
    } catch {
      return {}
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    const payload: StorageFile = { schema: 1, plugins: this.data }
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
    fs.renameSync(tmp, this.filePath)
  }

  private pluginData(name: string): Record<string, unknown> | null {
    const value = this.data[name]
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  }

  get(plugin: string, key: string): unknown | null {
    if (key.length === 0 || key.length > MAX_KEY_LENGTH) throw new Error('存储 key 非法')
    return this.pluginData(plugin)?.[key] ?? null
  }

  set(plugin: string, key: string, value: unknown): void {
    if (key.length === 0 || key.length > MAX_KEY_LENGTH) throw new Error('存储 key 非法')
    const size = serializedSize(value)
    if (size > MAX_PLUGIN_BYTES) throw new Error('单个存储值超过大小上限')
    const current = { ...(this.pluginData(plugin) ?? {}), [key]: value }
    const total = Object.entries(current).reduce(
      (sum, [itemKey, item]) => sum + Buffer.byteLength(itemKey, 'utf8') + serializedSize(item),
      0
    )
    if (total > MAX_PLUGIN_BYTES) throw new Error('插件存储总量超过上限')
    this.data[plugin] = current
    this.save()
  }

  remove(plugin: string, key: string): void {
    const current = this.pluginData(plugin)
    if (!current || !(key in current)) return
    delete current[key]
    if (Object.keys(current).length === 0) delete this.data[plugin]
    this.save()
  }

  forget(plugin: string): void {
    if (!this.data[plugin]) return
    delete this.data[plugin]
    this.save()
  }
}
