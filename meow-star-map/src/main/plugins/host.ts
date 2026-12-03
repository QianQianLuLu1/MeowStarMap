import type { PluginInfo } from '../../shared/contracts/domains/plugins'
import { satisfiesEngine, type PluginManifest } from '../../shared/plugin-kernel/manifest'
import { BUILTIN_PLUGINS } from './builtin'
import type { PluginStateFile, PluginStateStore } from './registry-store'

export interface PluginHostOptions {
  appVersion: string
  /** core-ui 判定异常后的回滚动作（第一批：重载窗口并以保底 UI 启动） */
  onCoreUiRollback: (reason: string) => void
}

export type AbnormalAction = 'disabled' | 'rollback' | 'none'

/**
 * 主进程插件宿主：内置清单 + 启停状态 + 异常处置。
 * - core-ui：恒启用、不可禁用；异常走回滚回调。
 * - extension：可启停；异常自动禁用并持久化 disabledReason。
 */
export class PluginHost {
  private readonly manifests = new Map<string, PluginManifest>()
  private state: PluginStateFile

  constructor(
    private readonly store: PluginStateStore,
    private readonly options: PluginHostOptions
  ) {
    this.state = store.load()
    for (const manifest of BUILTIN_PLUGINS) {
      this.manifests.set(manifest.name, manifest)
    }
  }

  private engineOk(manifest: PluginManifest): boolean {
    return satisfiesEngine(manifest.engines.meowStarMap, this.options.appVersion)
  }

  private buildInfo(manifest: PluginManifest): PluginInfo {
    const entry = this.state[manifest.name]
    const compatible = this.engineOk(manifest)
    const enabled =
      manifest.kind === 'core-ui' ? true : (entry?.enabled ?? true) && compatible
    const disabledReason =
      manifest.kind === 'core-ui'
        ? undefined
        : !compatible
          ? `与当前应用版本（${this.options.appVersion}）不兼容`
          : enabled
            ? undefined
            : (entry?.disabledReason ?? '已被用户禁用')
    return {
      name: manifest.name,
      version: manifest.version,
      kind: manifest.kind,
      type: manifest.type,
      enabled,
      builtin: true,
      slots: manifest.slots,
      ...(disabledReason ? { disabledReason } : {})
    }
  }

  list(): PluginInfo[] {
    return [...this.manifests.values()].map((m) => this.buildInfo(m))
  }

  get(name: string): PluginInfo | null {
    const manifest = this.manifests.get(name)
    return manifest ? this.buildInfo(manifest) : null
  }

  setEnabled(name: string, enabled: boolean): PluginInfo {
    const manifest = this.manifests.get(name)
    if (!manifest) throw new Error(`插件不存在: ${name}`)
    if (manifest.kind === 'core-ui' && !enabled) {
      throw new Error('核心 UI 插件不可禁用')
    }
    this.state[name] = enabled ? { enabled: true } : { enabled: false, disabledReason: '已被用户禁用' }
    this.store.save(this.state)
    return this.buildInfo(manifest)
  }

  /** 插件异常处置：core-ui 回滚保底；扩展插件禁用并持久化原因 */
  markAbnormal(name: string, reason: string): AbnormalAction {
    const manifest = this.manifests.get(name)
    if (!manifest) return 'none'
    if (manifest.kind === 'core-ui') {
      this.state[name] = { enabled: true, disabledReason: reason }
      this.store.save(this.state)
      this.options.onCoreUiRollback(reason)
      return 'rollback'
    }
    this.state[name] = { enabled: false, disabledReason: `健康监测：${reason}` }
    this.store.save(this.state)
    return 'disabled'
  }
}
