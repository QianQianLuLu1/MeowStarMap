import {
  BUILTIN_UPDATE_SOURCE_ID,
  type UpdateProviderDeclaration
} from '../../shared/plugin-kernel/manifest'
import { assertHttpsUrl } from './update-feed'

export interface UpdateSourceInfo {
  id: string
  label: string
  origin: 'builtin' | 'plugin'
  plugin?: string
  /** 插件源允许用户自定义地址 */
  configurable?: boolean
  /** 当前生效的元数据地址（插件源；自定义时为用户填写值） */
  feedUrl?: string
}

export interface PluginUpdateProvider
  extends Omit<UpdateProviderDeclaration, 'configurable'> {
  plugin: string
  configurable?: boolean
}

export interface UpdateProviderHost {
  listEnabledUpdateProviders(): PluginUpdateProvider[]
}

export interface SettingsStore {
  get<T>(key: string, fallback: T): T
  set(key: string, value: unknown): Promise<void>
}

/** 用户选择的更新源持久化键；缺失/失效时回落到内置 AtomGit */
export const UPDATE_SOURCE_SETTING_KEY = 'update.source'
/** 自定义更新源地址持久化键前缀（空串表示未填写） */
export const UPDATE_FEED_SETTING_PREFIX = 'update.feed.'

const BUILTIN_SOURCES: UpdateSourceInfo[] = [
  { id: BUILTIN_UPDATE_SOURCE_ID, label: 'AtomGit', origin: 'builtin' }
]

function feedSettingKey(sourceId: string): string {
  return `${UPDATE_FEED_SETTING_PREFIX}${sourceId}`
}

/**
 * 更新源注册表：核心只内置 AtomGit，其余源来自已启用插件的 manifest 声明。
 * 插件只贡献 feed 描述符；检查更新、版本比较与安装包校验由更新器在主进程完成，
 * 插件无法直接指定安装包地址。声明 configurable 的源由用户填写地址。
 */
export class UpdateSourceRegistry {
  constructor(
    private readonly settings: SettingsStore,
    private readonly host: UpdateProviderHost
  ) {}

  list(): UpdateSourceInfo[] {
    const sources: UpdateSourceInfo[] = [...BUILTIN_SOURCES]
    const seen = new Set(sources.map((source) => source.id))
    for (const provider of this.host.listEnabledUpdateProviders()) {
      // 内置源优先；插件之间同 id 取先声明者，避免 UI 出现重复项
      if (seen.has(provider.id)) continue
      seen.add(provider.id)
      const feedUrl = this.resolvePluginFeedUrl(provider)
      sources.push({
        id: provider.id,
        label: provider.label,
        origin: 'plugin',
        plugin: provider.plugin,
        configurable: provider.configurable ? true : undefined,
        feedUrl: feedUrl ?? undefined
      })
    }
    return sources
  }

  /** 当前源：存储值失效（插件被禁用/卸载）时回落内置 AtomGit */
  currentId(): string {
    const stored = this.settings.get<unknown>(UPDATE_SOURCE_SETTING_KEY, BUILTIN_UPDATE_SOURCE_ID)
    const id = typeof stored === 'string' ? stored : BUILTIN_UPDATE_SOURCE_ID
    return this.list().some((source) => source.id === id) ? id : BUILTIN_UPDATE_SOURCE_ID
  }

  async setCurrent(sourceId: string): Promise<void> {
    if (!this.list().some((source) => source.id === sourceId)) {
      throw new Error(`未知更新源: ${sourceId}`)
    }
    await this.settings.set(UPDATE_SOURCE_SETTING_KEY, sourceId)
  }

  /** 插件源当前生效的元数据地址；内置源返回 null（由更新器走 AtomGit API） */
  feedUrlOf(sourceId: string): string | null {
    if (sourceId === BUILTIN_UPDATE_SOURCE_ID) return null
    const provider = this.findProvider(sourceId)
    return provider ? this.resolvePluginFeedUrl(provider) : null
  }

  /** 保存用户填写的自定义地址；传空串清除，回落到 manifest 初始值 */
  async setFeedUrl(sourceId: string, raw: string): Promise<void> {
    if (sourceId === BUILTIN_UPDATE_SOURCE_ID) {
      throw new Error('内置更新源的地址不可修改')
    }
    const provider = this.findProvider(sourceId)
    if (!provider) throw new Error(`未知更新源: ${sourceId}`)
    if (!provider.configurable) throw new Error('该更新源不支持自定义地址')
    const trimmed = raw.trim()
    if (trimmed.length === 0) {
      await this.settings.set(feedSettingKey(sourceId), '')
      return
    }
    const url = assertHttpsUrl(trimmed)
    await this.settings.set(feedSettingKey(sourceId), url.toString())
  }

  private findProvider(sourceId: string): PluginUpdateProvider | undefined {
    return this.host
      .listEnabledUpdateProviders()
      .find((candidate) => candidate.id === sourceId)
  }

  private resolvePluginFeedUrl(provider: PluginUpdateProvider): string | null {
    const override = this.settings.get<unknown>(feedSettingKey(provider.id), '')
    if (typeof override === 'string' && override.trim().length > 0) return override
    return provider.feedUrl ?? null
  }
}
