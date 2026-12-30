import { describe, expect, it, vi } from 'vitest'
import { PluginHost } from './host'
import type { PluginStateFile, PluginStateStore } from './registry-store'
import type { PluginManifest } from '../../shared/plugin-kernel/manifest'
import type { ExternalRegistry } from './external-store'

class MemoryStore {
  state: PluginStateFile = {}

  load(): PluginStateFile {
    return { ...this.state }
  }

  save(state: PluginStateFile): void {
    this.state = { ...state }
  }
}

const CORE = 'meow-star-map.core-ui'
const DECODER = 'nikki.decoder'
const THIRD = 'com.example.third-party'

function thirdPartyManifest(overrides: Partial<PluginManifest> = {}): PluginManifest {
  return {
    name: THIRD,
    version: '1.0.0',
    kind: 'extension',
    type: 'renderer',
    engines: { meowStarMap: '^3.0.0' },
    entry: 'index.js',
    slots: ['page'],
    permissions: [],
    listeners: [],
    ...overrides
  }
}

function createHost(appVersion = '3.0.0', external?: ExternalRegistry) {
  const store = new MemoryStore()
  const onCoreUiRollback = vi.fn()
  const host = new PluginHost(
    store as unknown as PluginStateStore,
    { appVersion, onCoreUiRollback },
    external
  )
  return { host, store, onCoreUiRollback }
}

describe('PluginHost', () => {
  it('内置插件默认全部启用，core-ui 恒启用', () => {
    const { host } = createHost()
    const list = host.list()
    expect(list.map((p) => p.name)).toEqual([CORE, DECODER])
    expect(list.every((p) => p.enabled)).toBe(true)
    expect(list.every((p) => p.builtin)).toBe(true)
  })

  it('禁用扩展插件并持久化原因，重新构造后生效', () => {
    const external: ExternalRegistry = {
      list: () => [thirdPartyManifest()],
      get: (name) => (name === THIRD ? thirdPartyManifest() : undefined)
    }
    const { host, store } = createHost('3.0.0', external)
    const info = host.setEnabled(THIRD, false)
    expect(info.enabled).toBe(false)
    expect(info.disabledReason).toBe('已被用户禁用')
    expect(store.state[THIRD]).toEqual({ enabled: false, disabledReason: '已被用户禁用' })

    const rebuilt = new PluginHost(
      store as unknown as PluginStateStore,
      {
        appVersion: '3.0.0',
        onCoreUiRollback: vi.fn()
      },
      external
    )
    expect(rebuilt.get(THIRD)?.enabled).toBe(false)
  })

  it('清单设置项：合法项进入 PluginInfo，违规项丢弃并告警', () => {
    const external: ExternalRegistry = {
      list: () => [
        thirdPartyManifest({
          settings: {
            title: '示例设置',
            items: [
              { type: 'switch', key: 'enabled', label: '启用', default: true },
              { type: 'theme', key: 'style', label: '主题材质' }
            ]
          }
        })
      ],
      get: (name) => (name === THIRD ? thirdPartyManifest() : undefined)
    }
    const store = new MemoryStore()
    const onWarn = vi.fn()
    const host = new PluginHost(
      store as unknown as PluginStateStore,
      { appVersion: '3.0.0', onCoreUiRollback: vi.fn(), onWarn },
      external
    )
    const info = host.get(THIRD)
    expect(info?.settings?.title).toBe('示例设置')
    expect(info?.settings?.items.map((item) => item.key)).toEqual(['enabled'])
    expect(host.droppedSettings(THIRD)).toHaveLength(1)
    expect(onWarn).toHaveBeenCalledWith(expect.stringContaining('设置项声明被忽略'))
    expect(onWarn).toHaveBeenCalledWith(expect.stringContaining('theme'))
  })

  it('默认 UI 插件不可禁用', () => {
    const { host } = createHost()
    expect(() => host.setEnabled(CORE, false)).toThrow('默认 UI 插件不可禁用')
    expect(host.get(CORE)?.enabled).toBe(true)
  })

  it('内置扩展插件不可禁用，旧禁用状态不生效', () => {
    const store = new MemoryStore()
    store.state[DECODER] = { enabled: false, disabledReason: '已被用户禁用' }
    const host = new PluginHost(
      store as unknown as PluginStateStore,
      { appVersion: '3.0.0', onCoreUiRollback: vi.fn() }
    )
    expect(host.get(DECODER)?.enabled).toBe(true)
    expect(() => host.setEnabled(DECODER, false)).toThrow('内置插件不可禁用')
  })

  it('引擎不兼容的扩展被禁用并标注原因；core-ui 不受影响', () => {
    const external: ExternalRegistry = {
      list: () => [thirdPartyManifest()],
      get: (name) => (name === THIRD ? thirdPartyManifest() : undefined)
    }
    const { host } = createHost('2.0.0', external)
    expect(host.get(THIRD)).toMatchObject({
      enabled: false,
      disabledReason: '与当前应用版本（2.0.0）不兼容'
    })
    expect(host.get(CORE)?.enabled).toBe(true)
    expect(host.get(DECODER)?.enabled).toBe(true)
  })

  it('markAbnormal 对扩展：禁用并持久化健康原因', () => {
    const external: ExternalRegistry = {
      list: () => [thirdPartyManifest()],
      get: (name) => (name === THIRD ? thirdPartyManifest() : undefined)
    }
    const { host, store } = createHost('3.0.0', external)
    expect(host.markAbnormal(THIRD, '启动后未响应')).toBe('disabled')
    expect(host.get(THIRD)?.enabled).toBe(false)
    expect(store.state[THIRD]).toEqual({ enabled: false, disabledReason: '健康监测：启动后未响应' })
  })

  it('markAbnormal 对 core-ui：触发回滚回调', () => {
    const { host, onCoreUiRollback } = createHost()
    expect(host.markAbnormal(CORE, '启动后未响应')).toBe('rollback')
    expect(onCoreUiRollback).toHaveBeenCalledWith('启动后未响应')
    expect(host.get(CORE)?.enabled).toBe(true)
  })

  it('未知插件 markAbnormal 返回 none', () => {
    const { host } = createHost()
    expect(host.markAbnormal('not-exist', 'x')).toBe('none')
  })

  it('合并已注册第三方插件：builtin=false，可启停并持久化', () => {
    const external: ExternalRegistry = {
      list: () => [thirdPartyManifest({ description: '示例', author: 'tester' })],
      get: (name) => (name === THIRD ? thirdPartyManifest() : undefined)
    }
    const { host, store } = createHost('3.0.0', external)
    expect(host.list().map((p) => p.name)).toContain(THIRD)
    expect(host.get(THIRD)).toMatchObject({
      builtin: false,
      enabled: true,
      description: '示例',
      author: 'tester'
    })
    host.setEnabled(THIRD, false)
    expect(store.state[THIRD]).toEqual({ enabled: false, disabledReason: '已被用户禁用' })
  })

  it('第三方插件不兼容引擎时禁用；core-ui 声明被忽略', () => {
    const external: ExternalRegistry = {
      list: () => [
        thirdPartyManifest(),
        thirdPartyManifest({ name: 'com.example.fake-core', kind: 'core-ui' })
      ],
      get: () => undefined
    }
    const { host } = createHost('2.0.0', external)
    expect(host.get(THIRD)).toMatchObject({
      enabled: false,
      disabledReason: '与当前应用版本（2.0.0）不兼容'
    })
    expect(host.get('com.example.fake-core')).toBeNull()
  })

  it('refreshExternal 感知注册变化并清理状态', () => {
    const manifests: PluginManifest[] = []
    const external: ExternalRegistry = {
      list: () => [...manifests],
      get: (name) => manifests.find((m) => m.name === name)
    }
    const { host } = createHost('3.0.0', external)
    expect(host.get(THIRD)).toBeNull()
    manifests.push(thirdPartyManifest())
    host.refreshExternal()
    expect(host.get(THIRD)).toMatchObject({ builtin: false })
    host.setEnabled(THIRD, false)
    manifests.length = 0
    host.refreshExternal()
    host.forget(THIRD)
    expect(host.get(THIRD)).toBeNull()
  })
})
