import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveAtomGitFeedUrl, type FetchLike } from './atomgit'
import { Updater } from './updater'

const API_URL =
  'https://gitcode.com/api/v5/repos/gcw_UrA9sdDn/MeowStarMap/releases/latest'
const FEED_URL = 'https://example.com/rel/latest.yml'
const APP_URL = 'https://example.com/rel/MeowStarMap-Installer-0.2.0.exe'
const PAYLOAD = Buffer.from('fake-installer-binary')

function sha512Base64(buffer: Buffer): string {
  return createHash('sha512').update(buffer).digest('base64')
}

function feedText(options: { version?: string; sha512?: string; size?: number } = {}): string {
  return [
    `version: ${options.version ?? '0.2.0'}`,
    'files:',
    `  - url: ${APP_URL}`,
    `    sha512: ${options.sha512 ?? sha512Base64(PAYLOAD)}`,
    `    size: ${options.size ?? PAYLOAD.length}`,
    ''
  ].join('\n')
}

function releaseJson(feedUrl = FEED_URL): string {
  return JSON.stringify({
    tag_name: 'v0.2.0',
    assets: [{ name: 'latest.yml', browser_download_url: feedUrl }]
  })
}

function makeFetch(routes: Record<string, () => Response>): FetchLike {
  return vi.fn(async (input: string) => {
    const handler = routes[input]
    if (!handler) return new Response('not found', { status: 404 })
    return handler()
  })
}

let tempDir: string

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'msm-update-'))
})

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true })
})

function makeUpdater(fetchImpl: FetchLike, overrides: Partial<ConstructorParameters<typeof Updater>[0]> = {}) {
  const launch = vi.fn()
  const quit = vi.fn()
  const updater = new Updater({
    currentVersion: '0.1.0',
    sourceId: () => 'atomgit',
    pluginFeedUrl: () => null,
    tempDir,
    launch,
    quit,
    fetchImpl,
    ...overrides
  })
  return { updater, launch, quit }
}

describe('resolveAtomGitFeedUrl', () => {
  it('从最新发布资产中取 latest.yml', async () => {
    const url = await resolveAtomGitFeedUrl(makeFetch({ [API_URL]: () => new Response(releaseJson()) }))
    expect(url).toBe(FEED_URL)
  })

  it('尚无发布时返回 null', async () => {
    const url = await resolveAtomGitFeedUrl(makeFetch({}))
    expect(url).toBeNull()
  })
})

describe('Updater', () => {
  it('发现新版本时返回 available', async () => {
    const fetchImpl = makeFetch({
      [API_URL]: () => new Response(releaseJson()),
      [FEED_URL]: () => new Response(feedText())
    })
    const { updater } = makeUpdater(fetchImpl)
    const result = await updater.check()
    expect(result).toMatchObject({
      sourceId: 'atomgit',
      currentVersion: '0.1.0',
      status: 'available',
      latestVersion: '0.2.0',
      size: PAYLOAD.length
    })
  })

  it('同版本返回 up-to-date', async () => {
    const fetchImpl = makeFetch({
      [API_URL]: () => new Response(releaseJson()),
      [FEED_URL]: () => new Response(feedText({ version: '0.1.0' }))
    })
    const { updater } = makeUpdater(fetchImpl)
    const result = await updater.check()
    expect(result.status).toBe('up-to-date')
  })

  it('无发布时返回 no-release', async () => {
    const { updater } = makeUpdater(makeFetch({}))
    const result = await updater.check()
    expect(result.status).toBe('no-release')
  })

  it('下载并通过 sha512 校验后启动安装器并退出', async () => {
    const fetchImpl = makeFetch({
      [API_URL]: () => new Response(releaseJson()),
      [FEED_URL]: () => new Response(feedText()),
      [APP_URL]: () => new Response(PAYLOAD)
    })
    const { updater, launch, quit } = makeUpdater(fetchImpl)
    const result = await updater.install()
    expect(result).toEqual({ started: true, version: '0.2.0' })
    expect(launch).toHaveBeenCalledTimes(1)
    const installerPath = launch.mock.calls[0]?.[0] as string
    expect(await fs.readFile(installerPath)).toEqual(PAYLOAD)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('sha512 不匹配时丢弃文件且不启动安装器', async () => {
    const fetchImpl = makeFetch({
      [API_URL]: () => new Response(releaseJson()),
      [FEED_URL]: () => new Response(feedText({ sha512: sha512Base64(Buffer.from('other')) })),
      [APP_URL]: () => new Response(PAYLOAD)
    })
    const { updater, launch } = makeUpdater(fetchImpl)
    await expect(updater.install()).rejects.toThrow(/sha512/)
    expect(launch).not.toHaveBeenCalled()
    const leftovers = await fs.readdir(tempDir)
    expect(leftovers).toEqual([])
  })

  it('插件源直接读取 feedUrl', async () => {
    const fetchImpl = makeFetch({ [FEED_URL]: () => new Response(feedText()) })
    const { updater } = makeUpdater(fetchImpl, {
      sourceId: () => 'github',
      pluginFeedUrl: (id) => (id === 'github' ? FEED_URL : null)
    })
    const result = await updater.check()
    expect(result.status).toBe('available')
    expect(result.sourceId).toBe('github')
  })

  it('可配置源未填写地址时拒绝检查', async () => {
    const { updater } = makeUpdater(makeFetch({}), {
      sourceId: () => 'custom',
      pluginFeedUrl: () => null
    })
    await expect(updater.check()).rejects.toThrow(/尚未配置地址/)
  })
})
