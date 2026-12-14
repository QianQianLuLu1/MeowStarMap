import fs from 'node:fs'
import path from 'node:path'

const MAX_READ_BYTES = 16 * 1024 * 1024
const MAX_WRITE_BYTES = 8 * 1024 * 1024
/** 分块上传的最终文件上限；超过直接失败，不做无上限增长 */
const MAX_STAGED_BYTES = 2 * 1024 * 1024 * 1024

export interface PluginFileEntry {
  name: string
  path: string
  type: 'file' | 'directory'
  size: number
}

export interface PluginFileStat {
  type: 'file' | 'directory'
  size: number
  modifiedAt: string
}

function validateRelative(rel: string): string {
  if (rel.includes('\0')) throw new Error('文件路径非法')
  const normalized = rel.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    throw new Error('文件路径必须是插件目录内的相对路径')
  }
  const segments = normalized.split('/').filter((segment) => segment !== '' && segment !== '.')
  if (segments.some((segment) => segment === '..')) throw new Error('文件路径不能越出插件目录')
  return segments.join('/')
}

/**
 * 插件私有文件目录（{userData}/plugin-files/<plugin>）。
 * 提供受控读写，避免插件各自约定落盘位置；不构成安全沙箱（后台插件仍有 Node 能力）。
 */
export class PluginFilesService {
  constructor(private readonly rootDir: string) {}

  private pluginRoot(plugin: string): string {
    const safeName = plugin.replace(/[^a-z0-9.-]/gi, '_')
    if (safeName === '' || safeName === '.' || safeName === '..') {
      throw new Error('非法插件名')
    }
    return path.join(this.rootDir, safeName)
  }

  private resolve(plugin: string, rel: string): string {
    const root = this.pluginRoot(plugin)
    const normalized = validateRelative(rel)
    const target = path.resolve(root, ...normalized.split('/').filter(Boolean))
    if (target !== root && !target.startsWith(root + path.sep)) {
      throw new Error('文件路径不能越出插件目录')
    }
    return target
  }

  list(plugin: string, rel = ''): PluginFileEntry[] {
    const root = this.pluginRoot(plugin)
    const dir = this.resolve(plugin, rel)
    if (!fs.existsSync(dir)) return []
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .map((entry) => {
        const absolute = path.join(dir, entry.name)
        let size = 0
        try {
          size = fs.statSync(absolute).size
        } catch {
          size = 0
        }
        return {
          name: entry.name,
          path: path.relative(root, absolute).replace(/\\/g, '/'),
          type: entry.isDirectory() ? 'directory' : 'file',
          size
        } satisfies PluginFileEntry
      })
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  stat(plugin: string, rel: string): PluginFileStat | null {
    const target = this.resolve(plugin, rel)
    try {
      const stats = fs.statSync(target)
      return {
        type: stats.isDirectory() ? 'directory' : 'file',
        size: stats.size,
        modifiedAt: stats.mtime.toISOString()
      }
    } catch {
      return null
    }
  }

  /** 供宿主内部服务（入库、plugin:// 文件协议）解析绝对路径；越界直接抛错 */
  resolvePath(plugin: string, rel: string): string {
    return this.resolve(plugin, rel)
  }

  readBase64(plugin: string, rel: string): string {
    const target = this.resolve(plugin, rel)
    const stats = fs.statSync(target)
    if (!stats.isFile()) throw new Error('目标不是文件')
    if (stats.size > MAX_READ_BYTES) throw new Error('文件超过读取上限')
    return fs.readFileSync(target).toString('base64')
  }

  writeBase64(plugin: string, rel: string, dataBase64: string): void {
    const buffer = Buffer.from(dataBase64, 'base64')
    if (buffer.length > MAX_WRITE_BYTES) throw new Error('文件超过写入上限')
    const target = this.resolve(plugin, rel)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(tmp, buffer)
    fs.renameSync(tmp, target)
  }

  appendBase64(plugin: string, rel: string, dataBase64: string): void {
    const buffer = Buffer.from(dataBase64, 'base64')
    if (buffer.length > MAX_WRITE_BYTES) throw new Error('单次追加超过 8MB 上限')
    const target = this.resolve(plugin, rel)
    let current = 0
    try {
      const stats = fs.statSync(target)
      if (!stats.isFile()) throw new Error('目标不是文件')
      current = stats.size
    } catch (error) {
      if (error instanceof Error && error.message === '目标不是文件') throw error
    }
    if (current + buffer.length > MAX_STAGED_BYTES) {
      throw new Error('暂存文件超过 2GB 上限：请拆小文件或清理未完成上传')
    }
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.appendFileSync(target, buffer)
  }

  forget(plugin: string): void {
    fs.rmSync(this.pluginRoot(plugin), { recursive: true, force: true })
  }

  remove(plugin: string, rel: string): void {
    if (validateRelative(rel) === '') throw new Error('不能删除插件根目录')
    const target = this.resolve(plugin, rel)
    fs.rmSync(target, { recursive: true, force: true })
  }
}
