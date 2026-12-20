import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { unzipSync } from 'fflate'
import {
  isSafeRelativePath,
  MAX_PLUGIN_ICON_BYTES,
  validateManifest,
  type PluginManifest
} from '../../shared/plugin-kernel/manifest'
import { MAX_INSTALL_PACKAGE_BYTES, MAX_PLUGIN_ENTRY_BYTES } from '../../shared/contracts/domains/plugins'
import type { ExternalPluginStore } from './external-store'
import { verifyPluginSignature, type VerifySignatureOptions } from './signature'
import { compareVersions } from '../update/update-feed'

// @core-change: 让预检和安装的解压限制与 200 MB 插件包上限一致
const MAX_ZIP_BYTES = MAX_INSTALL_PACKAGE_BYTES
const MAX_ENTRY_BYTES = MAX_INSTALL_PACKAGE_BYTES
const MAX_TOTAL_BYTES = MAX_INSTALL_PACKAGE_BYTES
const MAX_FILE_COUNT = 1000

export interface InstallOptions {
  /** 已占用的插件名（内置插件），禁止第三方复用 */
  reservedNames: ReadonlySet<string>
  /** 离线签名校验（作者密钥连续性 + 市场公钥） */
  signature: VerifySignatureOptions
  /** 覆盖升级：同名插件已安装时替换代码目录，保留状态与插件数据 */
  allowReplace?: boolean
}

/** 安装确认框用：只解析/校验清单，不做签名校验和落盘 */
export function inspectPluginZip(
  zipPath: string,
  store: ExternalPluginStore,
  reservedNames: ReadonlySet<string>
): { manifest: PluginManifest; existing: PluginManifest | undefined } {
  const stat = fs.statSync(zipPath)
  if (!stat.isFile()) throw new Error('下载内容不是文件')
  if (stat.size > MAX_ZIP_BYTES) throw new Error(`插件包超过 ${MAX_ZIP_BYTES / (1024 * 1024)}MB 上限`)
  const files = readZip(fs.readFileSync(zipPath))
  const names = Object.keys(files)
  if (names.length === 0) throw new Error('插件包为空')
  if (names.length > MAX_FILE_COUNT) throw new Error(`插件包文件数超过 ${MAX_FILE_COUNT} 上限`)
  let total = 0
  for (const name of names) {
    if (!isSafeRelativePath(name)) throw new Error(`插件包含非法路径：${name}`)
    const bytes = files[name]
    if (!bytes) throw new Error(`插件包条目无法读取：${name}`)
    if (bytes.byteLength > MAX_ENTRY_BYTES) throw new Error(`插件包内文件过大：${name}`)
    total += bytes.byteLength
  }
  if (total > MAX_TOTAL_BYTES) throw new Error(`插件包解压后超过 ${MAX_TOTAL_BYTES / (1024 * 1024)}MB 上限`)
  const manifestNames = names.filter(
    (name) => name === 'manifest.json' || /^[^/]+\/manifest\.json$/.test(name)
  )
  if (manifestNames.length !== 1) throw new Error('插件包必须包含唯一 manifest.json')
  const manifestBytes = files[manifestNames[0]!]
  if (!manifestBytes) throw new Error('无法读取 manifest.json')
  const manifest = validateManifest(JSON.parse(new TextDecoder().decode(manifestBytes)))
  if (manifest.kind === 'core-ui') throw new Error('第三方插件不可声明为 core-ui')
  if (reservedNames.has(manifest.name)) throw new Error(`插件名与内置插件冲突：${manifest.name}`)
  return { manifest, existing: store.get(manifest.name) }
}

/** 覆盖安装只允许更高版本；相同或更低版本一律按已安装拒绝 */
export function assertPluginUpgrade(
  manifest: PluginManifest,
  existing: PluginManifest | undefined
): void {
  if (existing && compareVersions(manifest.version, existing.version) <= 0) {
    throw new Error(
      `插件已安装：${manifest.name}（当前 ${existing.version}，包版本 ${manifest.version}）`
    )
  }
}

/** 从 zip 包安装第三方插件：校验通过后落盘并写入注册表 */
export function installFromZip(
  zipPath: string,
  store: ExternalPluginStore,
  options: InstallOptions
): PluginManifest {
  const stat = fs.statSync(zipPath)
  if (!stat.isFile()) throw new Error('所选路径不是文件')
  if (stat.size > MAX_ZIP_BYTES) throw new Error(`插件包超过 ${MAX_ZIP_BYTES / (1024 * 1024)}MB 上限`)

  const files = readZip(fs.readFileSync(zipPath))
  const names = Object.keys(files)
  if (names.length === 0) throw new Error('插件包为空')
  if (names.length > MAX_FILE_COUNT) throw new Error(`插件包文件数超过 ${MAX_FILE_COUNT} 上限`)

  let total = 0
  for (const name of names) {
    if (!isSafeRelativePath(name)) throw new Error(`插件包含非法路径：${name}`)
    const bytes = files[name]
    if (!bytes) throw new Error(`插件包条目无法读取：${name}`)
    const size = bytes.byteLength
    if (size > MAX_ENTRY_BYTES) throw new Error(`插件包内文件过大：${name}`)
    total += size
  }
  if (total > MAX_TOTAL_BYTES) throw new Error(`插件包解压后超过 ${MAX_TOTAL_BYTES / (1024 * 1024)}MB 上限`)

  const manifestNames = names.filter(
    (name) => name === 'manifest.json' || /^[^/]+\/manifest\.json$/.test(name)
  )
  const manifestPath = manifestNames[0]
  if (!manifestPath) throw new Error('插件包缺少 manifest.json')
  if (manifestNames.length > 1) throw new Error('插件包内存在多个 manifest.json')
  const manifestBytes = files[manifestPath]
  if (!manifestBytes) throw new Error('无法读取 manifest.json')

  const base = manifestPath.slice(0, manifestPath.length - 'manifest.json'.length)
  let rawManifest: Record<string, unknown>
  let manifest: PluginManifest
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(manifestBytes))
    rawManifest = parsed as Record<string, unknown>
    manifest = validateManifest(parsed)
  } catch (error) {
    throw new Error(`manifest.json 无效：${errMessage(error)}`)
  }

  if (manifest.kind === 'core-ui') throw new Error('第三方插件不可声明为 core-ui')
  if (options.reservedNames.has(manifest.name)) throw new Error(`插件名与内置插件冲突：${manifest.name}`)
  const existing = store.get(manifest.name)
  if (existing && !options.allowReplace) throw new Error(`插件已安装：${manifest.name}`)
  if (existing && options.allowReplace) assertPluginUpgrade(manifest, existing)

  const hasRenderer = manifest.type === 'renderer' || manifest.type === 'hybrid'
  const hasBackground = manifest.type === 'hybrid' || manifest.type === 'main-process'
  if (hasRenderer) {
    const entryName = `${base}${manifest.entry}`
    if (!files[entryName]) throw new Error(`插件包缺少入口文件：${manifest.entry}`)
  }
  if (hasBackground) {
    const backgroundEntry = `${base}${manifest.background?.entry ?? 'background.js'}`
    if (!files[backgroundEntry]) {
      throw new Error(`插件包缺少后台入口：${manifest.background?.entry ?? 'background.js'}`)
    }
  }
  if (manifest.icon) {
    const iconFile = files[`${base}${manifest.icon}`]
    if (!iconFile) throw new Error(`插件包缺少图标文件：${manifest.icon}`)
    if (iconFile.byteLength > MAX_PLUGIN_ICON_BYTES) {
      throw new Error(`插件图标超过 ${MAX_PLUGIN_ICON_BYTES / 1024}KB 上限`)
    }
  }

  const payload = new Map<string, Uint8Array>()
  for (const name of names) {
    if (name === manifestPath) continue
    if (base && !name.startsWith(base)) throw new Error(`插件包根目录不唯一：${name}`)
    const rel = name.slice(base.length)
    if (!rel || !isSafeRelativePath(rel)) throw new Error(`插件包含非法路径：${name}`)
    const bytes = files[name]
    if (!bytes) throw new Error(`插件包条目无法读取：${name}`)
    payload.set(rel, bytes)
  }

  const signatureFiles = new Map(payload)
  signatureFiles.set('manifest.json', manifestBytes)
  const signature = verifyPluginSignature(
    signatureFiles,
    rawManifest,
    manifest,
    options.signature
  )

  fs.mkdirSync(store.rootDir, { recursive: true })
  const staging = path.join(store.rootDir, `.installing-${randomUUID()}`)
  const target = store.pluginDir(manifest.name)
  const backup = existing ? path.join(store.rootDir, `.backup-${randomUUID()}`) : undefined
  try {
    if (fs.existsSync(target)) {
      if (backup) fs.renameSync(target, backup)
      // 未注册的残留目录来自中断的安装：移开而不是删除，避免永久阻塞重装
      else fs.renameSync(target, path.join(store.rootDir, `.orphan-${randomUUID()}`))
    }
    fs.mkdirSync(staging, { recursive: true })
    for (const [rel, bytes] of payload) {
      const dest = path.join(staging, ...rel.split('/'))
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, bytes)
    }
    fs.renameSync(staging, target)
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true })
    if (backup && !fs.existsSync(target) && fs.existsSync(backup)) {
      fs.renameSync(backup, target)
    }
    throw error
  }

  try {
    store.add({ manifest, installedAt: new Date().toISOString(), signature })
  } catch (error) {
    fs.rmSync(target, { recursive: true, force: true })
    if (backup && fs.existsSync(backup)) fs.renameSync(backup, target)
    throw error
  }
  if (backup) fs.rmSync(backup, { recursive: true, force: true })
  return manifest
}

/** 卸载第三方插件：先删目录再注销，删除失败则保留注册 */
export function uninstallPlugin(store: ExternalPluginStore, name: string): void {
  if (!store.get(name)) throw new Error(`插件未注册：${name}`)
  fs.rmSync(store.pluginDir(name), { recursive: true, force: true })
  store.remove(name)
}

/** 读取已注册插件入口源码（供渲染层执行） */
export function readPluginEntry(store: ExternalPluginStore, name: string): string {
  const manifest = store.get(name)
  if (!manifest) throw new Error(`插件未注册：${name}`)
  const file = path.join(store.pluginDir(name), ...manifest.entry.split('/'))
  let stat: fs.Stats
  try {
    stat = fs.statSync(file)
  } catch {
    throw new Error(`插件入口缺失：${manifest.entry}`)
  }
  if (!stat.isFile()) throw new Error(`插件入口不是文件：${manifest.entry}`)
  if (stat.size > MAX_PLUGIN_ENTRY_BYTES) throw new Error('插件入口超过 10MB 上限')
  return fs.readFileSync(file, 'utf-8')
}

function readZip(buffer: Buffer): Record<string, Uint8Array> {
  let raw: Record<string, Uint8Array>
  try {
    raw = unzipSync(new Uint8Array(buffer))
  } catch (error) {
    throw new Error(`插件包不是合法 zip：${errMessage(error)}`)
  }
  const files: Record<string, Uint8Array> = {}
  for (const [name, bytes] of Object.entries(raw)) {
    if (name.endsWith('/')) continue
    files[name] = bytes
  }
  return files
}

function errMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
