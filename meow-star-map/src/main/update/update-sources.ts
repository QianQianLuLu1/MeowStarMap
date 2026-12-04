import {
  BUILTIN_UPDATE_SOURCE_ID,
  type UpdateProviderDeclaration
} from '../../shared/plugin-kernel/manifest'

export interface UpdateSourceInfo {
  id: string
  label: string
  origin: 'builtin' | 'plugin'
  plugin?: string
}

export interface PluginUpdateProvider extends UpdateProviderDeclaration {
  plugin: string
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

const BUILTIN_SOURCES: UpdateSourceInfo[] = [
  { id: BUILTIN_UPDATE_SOURCE_ID, label: 'AtomGit', origin: 'builtin' }
]

/**
 * 更新源注册表：核心只内置 AtomGit，其余源来自已启用插件的 manifest 声明。
 * 插件只贡献 feed 描述符；检查更新、版本比较与安装包校验由后续更新器在主进程完成，
 * 插件无法直接指定安装包地址。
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
      sources.push({
        id: provider.id,
        label: provider.label,
        origin: 'plugin',
        plugin: provider.plugin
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

  /** 插件源声明的元数据地址；内置源返回 null（由更新器走 AtomGit API） */
  feedUrlOf(sourceId: string): string | null {
    if (sourceId === BUILTIN_UPDATE_SOURCE_ID) return null
    const provider = this.host
      .listEnabledUpdateProviders()
      .find((candidate) => candidate.id === sourceId)
    return provider?.feedUrl ?? null
  }
}
