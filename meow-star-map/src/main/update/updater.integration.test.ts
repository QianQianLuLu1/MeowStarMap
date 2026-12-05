import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { channels } from '../../shared/contracts/index'
import type { FetchLike } from './atomgit'
import { UpdateSourceRegistry, type SettingsStore } from './update-sources'
import { Updater } from './updater'

/**
 * 更新闭环（mock）：契约输出校验 + 更新源注册表 + 下载/校验/启动安装器。
 * 不访问外网；AtomGit 与插件源都由注入的 fetch 模拟。
 */
const PLUGIN_FEED = 'https://cdn.example.com/updates/latest.yml'
const INSTALLER_URL = 'https://cdn.example.com/updates/MeowStarMap-Installer-0.2.0.exe'
const PAYLOAD = Buffer.from('mock-installer-payload')
const APPS_API =
  'https://gitcode.com/api/v5/repos/gcw_UrA9sdDn/MeowStarMap/releases/latest'

function makeSettings(): SettingsStore & { values: Map<string, unknown> } {
  const values = new Map<string, unknown>()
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

function feed(version = '0.2.0', sha512 = createHash('sha512').update(PAYLOAD).digest('base64')) {
  return [
    `version: ${version}`,
    'files:',
    `  - url: ${INSTALLER_URL}`,
    `    sha512: ${sha512}`,
    `    size: ${PAYLOAD.length}`,
    ''
  ].join('\n')
}

function makeFetch(): FetchLike {
  return vi.fn(async (input: string) => {
    if (input === APPS_API) return new Response('{"assets":[]}', { status: 404 })
    if (input === PLUGIN_FEED) return new Response(feed())
    if (input === INSTALLER_URL) return new Response(PAYLOAD)
    return new Response('missing', { status: 404 })
  })
}

let tempDir: string

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'msm-update-integration-'))
})

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true })
})

function makeUpdater(registry: UpdateSourceRegistry) {
  const launch = vi.fn()
  const quit = vi.fn()
  const updater = new Updater({
    currentVersion: '0.1.0',
    sourceId: () => registry.currentId(),
    pluginFeedUrl: (sourceId) => registry.feedUrlOf(sourceId),
    tempDir,
    launch,
    quit,
    fetchImpl: makeFetch()
  })
  return { updater, launch, quit }
}

describe('更新闭环（mock）', () => {
  it('内置 AtomGit 无发布时返回 no-release 且符合契约', async () => {
    const registry = new UpdateSourceRegistry(makeSettings(), {
      listEnabledUpdateProviders: () => []
    })
    const { updater } = makeUpdater(registry)
    const result = await updater.check()
    expect(channels['update:check'].output.parse(result)).toMatchObject({
      sourceId: 'atomgit',
      status: 'no-release'
    })
  })

  it('选中插件源后可检查、下载校验并启动安装器', async () => {
    const settings = makeSettings()
    settings.values.set('update.source', 'github')
    const registry = new UpdateSourceRegistry(settings, {
      listEnabledUpdateProviders: () => [
        { plugin: 'acme.github-updates', id: 'github', label: 'GitHub', feedUrl: PLUGIN_FEED }
      ]
    })
    const { updater, launch, quit } = makeUpdater(registry)

    const result = await updater.check()
    const parsed = channels['update:check'].output.parse(result)
    expect(parsed).toMatchObject({
      sourceId: 'github',
      status: 'available',
      latestVersion: '0.2.0',
      size: PAYLOAD.length
    })

    const install = await updater.install()
    expect(channels['update:install'].output.parse(install)).toEqual({
      started: true,
      version: '0.2.0'
    })
    expect(launch).toHaveBeenCalledTimes(1)
    expect(quit).toHaveBeenCalledTimes(1)
    expect(await fs.readFile(launch.mock.calls[0]?.[0] as string)).toEqual(PAYLOAD)
  })

  it('可配置源填写地址后走通检查', async () => {
    const settings = makeSettings()
    settings.values.set('update.source', 'custom')
    const registry = new UpdateSourceRegistry(settings, {
      listEnabledUpdateProviders: () => [
        {
          plugin: 'meow-star-map.custom-update-source',
          id: 'custom',
          label: '自定义地址',
          configurable: true
        }
      ]
    })
    await registry.setFeedUrl('custom', PLUGIN_FEED)
    const { updater } = makeUpdater(registry)
    const result = await updater.check()
    expect(channels['update:check'].output.parse(result)).toMatchObject({
      sourceId: 'custom',
      status: 'available',
      latestVersion: '0.2.0'
    })
  })

  it('元数据 HTTP 失败时拒绝检查', async () => {    const settings = makeSettings()
    settings.values.set('update.source', 'github')
    const registry = new UpdateSourceRegistry(settings, {
      listEnabledUpdateProviders: () => [
        { plugin: 'acme.broken', id: 'github', label: 'Broken', feedUrl: PLUGIN_FEED }
      ]
    })
    const updater = new Updater({
      currentVersion: '0.1.0',
      sourceId: () => registry.currentId(),
      pluginFeedUrl: (sourceId) => registry.feedUrlOf(sourceId),
      tempDir,
      launch: vi.fn(),
      quit: vi.fn(),
      fetchImpl: async () => new Response('boom', { status: 500 })
    })
    await expect(updater.check()).rejects.toThrow(/HTTP 500/)
  })
})
