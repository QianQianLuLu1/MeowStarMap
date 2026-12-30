import type { PluginInfo } from '../../shared/contracts/domains/plugins'
import {
  parsePluginSettings,
  satisfiesEngine,
  type PluginManifest,
  type PluginSettingsDeclaration,
  type PluginSettingsIssue
} from '../../shared/plugin-kernel/manifest'
import { BUILTIN_PLUGINS } from './builtin'
import type { ExternalRegistry } from './external-store'
import type { PluginStateFile, PluginStateStore } from './registry-store'

export interface PluginHostOptions {
  appVersion: string
  /** core-ui 判定异常后的回滚动作（第一批：重载窗口并以默认 UI 启动） */
  onCoreUiRollback: (reason: string) => void
  /** 清单声明告警（如设置项违规被忽略）；缺省静默 */
  onWarn?: (message: string) => void
}

export type AbnormalAction = 'disabled' | 'rollback' | 'none'

/**
 * 主进程插件宿主：内置清单 + 已注册第三方插件 + 启停状态 + 异常处置。
 * - core-ui：恒启用、不可禁用；异常走回滚回调。
 * - extension：可启停；异常自动禁用并持久化 disabledReason。
 * 第三方插件仅来自受管注册表，不做目录发现。
 */
export class PluginHost {
  private readonly manifests = new Map<string, PluginManifest>()
  private readonly builtinNames = new Set<string>()
  private readonly settingsDeclarations = new Map<string, PluginSettingsDeclaration | null>()
  private readonly settingsIssues = new Map<string, PluginSettingsIssue[]>()
  private state: PluginStateFile

  constructor(
    private readonly store: PluginStateStore,
    private readonly options: PluginHostOptions,
    private readonly external?: ExternalRegistry
  ) {
    this.state = store.load()
    this.rebuild()
  }

  /** 安装/卸载第三方插件后重建清单 */
  refreshExternal(): void {
    this.rebuild()
  }

  private rebuild(): void {
    this.manifests.clear()
    this.builtinNames.clear()
    this.settingsDeclarations.clear()
    this.settingsIssues.clear()
    for (const manifest of BUILTIN_PLUGINS) {
      this.manifests.set(manifest.name, manifest)
      this.builtinNames.add(manifest.name)
    }
    for (const manifest of this.external?.list() ?? []) {
      if (this.builtinNames.has(manifest.name) || manifest.kind === 'core-ui') continue
      this.manifests.set(manifest.name, manifest)
    }
    for (const manifest of this.manifests.values()) {
      const parsed = parsePluginSettings(manifest.settings)
      this.settingsDeclarations.set(manifest.name, parsed.declaration)
      if (parsed.issues.length > 0) {
        this.settingsIssues.set(manifest.name, parsed.issues)
        this.options.onWarn?.(
          `插件 ${manifest.name} 的 ${parsed.issues.length} 个设置项声明被忽略：${parsed.issues.map((issue) => issue.message).join('；')}`
        )
      }
    }
  }

  /** 插件声明中因违规被丢弃的设置项（供测试与诊断查询） */
  droppedSettings(name: string): PluginSettingsIssue[] {
    return this.settingsIssues.get(name) ?? []
  }

  private engineOk(manifest: PluginManifest): boolean {
    return satisfiesEngine(manifest.engines.meowStarMap, this.options.appVersion)
  }

  private buildInfo(manifest: PluginManifest): PluginInfo {
    const entry = this.state[manifest.name]
    const builtin = this.builtinNames.has(manifest.name)
    const compatible = this.engineOk(manifest)
    const enabled = builtin ? true : (entry?.enabled ?? true) && compatible
    const disabledReason = builtin
      ? undefined
      : !compatible
        ? `与当前应用版本（${this.options.appVersion}）不兼容`
        : enabled
          ? undefined
          : (entry?.disabledReason ?? '已被用户禁用')
    const signature = this.builtinNames.has(manifest.name)
      ? undefined
      : this.external?.signatureOf?.(manifest.name)
    const icon = this.builtinNames.has(manifest.name)
      ? undefined
      : this.external?.iconOf?.(manifest.name)
    const settings = this.settingsDeclarations.get(manifest.name)
    return {
      name: manifest.name,
      version: manifest.version,
      kind: manifest.kind,
      type: manifest.type,
      enabled,
      builtin: this.builtinNames.has(manifest.name),
      slots: manifest.slots,
      ...(manifest.description ? { description: manifest.description } : {}),
      ...(manifest.author ? { author: manifest.author } : {}),
      ...(icon ? { icon } : {}),
      ...(settings ? { settings } : {}),
      ...(manifest.ai ? { ai: manifest.ai } : {}),
      ...(disabledReason ? { disabledReason } : {}),
      ...(signature ? { signature } : {})
    }
  }

  /** 插件是否在清单中声明了某项权限（跨插件 handler 调用等宿主侧校验） */
  hasPermission(name: string, permission: string): boolean {
    return this.manifests.get(name)?.permissions.includes(permission) ?? false
  }

  list(): PluginInfo[] {
    return [...this.manifests.values()].map((m) => this.buildInfo(m))
  }

  get(name: string): PluginInfo | null {
    const manifest = this.manifests.get(name)
    return manifest ? this.buildInfo(manifest) : null
  }

  /** 已启用插件声明的更新源（附带来源插件名），供更新源注册表合并 */
  listEnabledUpdateProviders(): Array<{
    plugin: string
    id: string
    label: string
    feedUrl?: string
    configurable: boolean
  }> {
    const providers: Array<{
      plugin: string
      id: string
      label: string
      feedUrl?: string
      configurable: boolean
    }> = []
    for (const [name, manifest] of this.manifests) {
      if (!this.buildInfo(manifest).enabled) continue
      for (const provider of manifest.updateProviders ?? []) {
        providers.push({ plugin: name, ...provider })
      }
    }
    return providers
  }

  setEnabled(name: string, enabled: boolean): PluginInfo {
    const manifest = this.manifests.get(name)
    if (!manifest) throw new Error(`插件不存在: ${name}`)
    if (!enabled && this.builtinNames.has(name)) {
      throw new Error(manifest.kind === 'core-ui' ? '默认 UI 插件不可禁用' : '内置插件不可禁用')
    }
    this.state[name] = enabled ? { enabled: true } : { enabled: false, disabledReason: '已被用户禁用' }
    this.store.save(this.state)
    return this.buildInfo(manifest)
  }

  /** 插件卸载后清理启停状态 */
  forget(name: string): void {
    if (!this.state[name]) return
    delete this.state[name]
    this.store.save(this.state)
  }

  /** 插件异常处置：core-ui 回滚默认 UI；内置扩展不处置（记录已在后台日志）；第三方禁用并持久化原因 */
  markAbnormal(name: string, reason: string): AbnormalAction {
    const manifest = this.manifests.get(name)
    if (!manifest) return 'none'
    if (manifest.kind === 'core-ui') {
      this.state[name] = { enabled: true, disabledReason: reason }
      this.store.save(this.state)
      this.options.onCoreUiRollback(reason)
      return 'rollback'
    }
    if (this.builtinNames.has(name)) return 'none'
    this.state[name] = { enabled: false, disabledReason: `健康监测：${reason}` }
    this.store.save(this.state)
    return 'disabled'
  }
}
