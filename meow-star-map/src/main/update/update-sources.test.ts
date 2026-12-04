import { describe, expect, it } from 'vitest'
import {
  UPDATE_SOURCE_SETTING_KEY,
  UpdateSourceRegistry,
  type PluginUpdateProvider,
  type SettingsStore
} from './update-sources'

function makeSettings(initial: Record<string, unknown> = {}): SettingsStore & {
  values: Map<string, unknown>
} {
  const values = new Map(Object.entries(initial))
  return {
    values,
    get<T>(key: string, fallback: T): T {
      return (values.has(key) ? values.get(key) : fallback) as T
    },
    async set(key, value) {
      values.set(key, value)
    }
  }
}

function hostWith(providers: PluginUpdateProvider[]): {
  listEnabledUpdateProviders(): PluginUpdateProvider[]
} {
  return { listEnabledUpdateProviders: () => providers }
}

const githubProvider: PluginUpdateProvider = {
  plugin: 'acme.github-updates',
  id: 'github',
  label: 'GitHub',
  feedUrl: 'https://github.com/example/repo/releases/latest/download/latest.yml'
}

describe('UpdateSourceRegistry', () => {
  it('默认只提供内置 AtomGit', () => {
    const registry = new UpdateSourceRegistry(makeSettings(), hostWith([]))
    expect(registry.list()).toEqual([{ id: 'atomgit', label: 'AtomGit', origin: 'builtin' }])
    expect(registry.currentId()).toBe('atomgit')
  })

  it('插件声明的源追加在内置源之后，并带来源插件名', () => {
    const registry = new UpdateSourceRegistry(makeSettings(), hostWith([githubProvider]))
    expect(registry.list()).toEqual([
      { id: 'atomgit', label: 'AtomGit', origin: 'builtin' },
      { id: 'github', label: 'GitHub', origin: 'plugin', plugin: 'acme.github-updates' }
    ])
  })

  it('重复 id 只保留先出现的源，内置 AtomGit 不会被覆盖', () => {
    const registry = new UpdateSourceRegistry(
      makeSettings(),
      hostWith([
        githubProvider,
        { ...githubProvider, plugin: 'other.plugin', label: '重复' },
        { plugin: 'shadow.plugin', id: 'atomgit', label: '冒名', feedUrl: 'https://example.com/f.yml' }
      ])
    )
    const sources = registry.list()
    expect(sources).toHaveLength(2)
    expect(sources[0]).toMatchObject({ id: 'atomgit', origin: 'builtin', label: 'AtomGit' })
    expect(sources[1]).toMatchObject({ id: 'github', plugin: 'acme.github-updates' })
  })

  it('存储的源失效时回落内置 AtomGit', () => {
    const registry = new UpdateSourceRegistry(
      makeSettings({ [UPDATE_SOURCE_SETTING_KEY]: 'uninstalled-source' }),
      hostWith([])
    )
    expect(registry.currentId()).toBe('atomgit')
  })

  it('可持久化已注册的插件源，未知源拒绝写入', async () => {
    const settings = makeSettings()
    const registry = new UpdateSourceRegistry(settings, hostWith([githubProvider]))

    await registry.setCurrent('github')
    expect(settings.values.get(UPDATE_SOURCE_SETTING_KEY)).toBe('github')
    expect(registry.currentId()).toBe('github')

    await expect(registry.setCurrent('missing')).rejects.toThrow('未知更新源')
  })
})
