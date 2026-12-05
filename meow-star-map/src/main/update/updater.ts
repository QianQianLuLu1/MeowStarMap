import { createHash, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { UpdateCheckResult } from '../../shared/contracts/domains/update'
import { BUILTIN_UPDATE_SOURCE_ID } from '../../shared/plugin-kernel/manifest'
import { resolveAtomGitFeedUrl, type FetchLike } from './atomgit'
import {
  compareVersions,
  parseUpdateFeed,
  type UpdateFeed,
  type UpdateFile
} from './update-feed'

const FEED_MAX_BYTES = 512 * 1024
const FEED_TIMEOUT_MS = 20_000
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000

export interface UpdaterDeps {
  currentVersion: string
  /** 当前更新源 id（内置 atomgit 或插件声明的 id） */
  sourceId: () => string
  /** 插件源元数据地址；内置源返回 null */
  pluginFeedUrl: (sourceId: string) => string | null
  /** 安装包临时落盘目录 */
  tempDir: string
  /** 启动安装器（应 detached，不阻塞退出） */
  launch: (installerPath: string) => void
  /** 启动安装器后退出应用 */
  quit: () => void
  fetchImpl?: FetchLike
  log?: (message: string) => void
}

interface PendingUpdate {
  feedUrl: string
  feed: UpdateFeed
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const body = response.body
  if (!body) return ''
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new Error('更新元数据超过大小上限')
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8')
}

/**
 * 检查并安装应用更新。
 * 边界：只在主进程发起网络与落盘；安装包必须通过 https 下载并匹配元数据里的 sha512，
 * 校验失败绝不执行（签名证书接入后可在此叠加 Authenticode 校验）。
 */
export class Updater {
  private pending: PendingUpdate | null = null
  private installing = false
  private readonly fetchImpl: FetchLike

  constructor(private readonly deps: UpdaterDeps) {
    this.fetchImpl =
      deps.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  }

  async check(): Promise<UpdateCheckResult> {
    const sourceId = this.deps.sourceId()
    const currentVersion = this.deps.currentVersion

    let feedUrl: string | null
    if (sourceId === BUILTIN_UPDATE_SOURCE_ID) {
      feedUrl = await resolveAtomGitFeedUrl(this.fetchImpl)
      if (!feedUrl) {
        this.pending = null
        return { sourceId, currentVersion, status: 'no-release' }
      }
    } else {
      feedUrl = this.deps.pluginFeedUrl(sourceId)
      if (!feedUrl) {
        this.pending = null
        throw new Error('该更新源尚未配置地址，请先在「关于」中填写')
      }
    }

    const response = await this.fetchImpl(feedUrl, {
      headers: { accept: 'application/json, text/yaml, text/plain' },
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS)
    })
    if (!response.ok) {
      throw new Error(`更新元数据拉取失败（HTTP ${response.status}）`)
    }
    const feed = parseUpdateFeed(await readBoundedText(response, FEED_MAX_BYTES), feedUrl)

    if (compareVersions(feed.version, currentVersion) <= 0) {
      this.pending = null
      return {
        sourceId,
        currentVersion,
        status: 'up-to-date',
        latestVersion: feed.version
      }
    }

    this.pending = { feedUrl, feed }
    return {
      sourceId,
      currentVersion,
      status: 'available',
      latestVersion: feed.version,
      releaseDate: feed.releaseDate,
      notes: feed.notes,
      size: feed.file.size
    }
  }

  async install(): Promise<{ started: true; version: string }> {
    if (this.installing) throw new Error('更新正在进行中')
    if (!this.pending) {
      const result = await this.check()
      if (result.status !== 'available') {
        throw new Error('当前没有可安装的更新')
      }
    }
    const pending = this.pending
    if (!pending) throw new Error('当前没有可安装的更新')

    this.installing = true
    try {
      const installerPath = path.join(
        this.deps.tempDir,
        `MeowStarMap-Installer-${pending.feed.version}.exe`
      )
      await this.downloadVerified(pending.feed.file, installerPath)
      this.deps.log?.(`[update] 安装包已校验通过: ${installerPath}`)
      this.deps.launch(installerPath)
      this.deps.quit()
      return { started: true, version: pending.feed.version }
    } finally {
      this.installing = false
    }
  }

  private async downloadVerified(file: UpdateFile, target: string): Promise<void> {
    await fs.mkdir(path.dirname(target), { recursive: true })
    const response = await this.fetchImpl(file.url, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
    })
    if (!response.ok) {
      throw new Error(`安装包下载失败（HTTP ${response.status}）`)
    }
    const finalUrl = new URL(response.url || file.url)
    if (finalUrl.protocol !== 'https:') {
      throw new Error('安装包下载地址不是 https')
    }
    const body = response.body
    if (!body) throw new Error('安装包响应为空')

    const declared = Number(response.headers.get('content-length') ?? '0')
    if (declared > 0 && declared !== file.size) {
      throw new Error('安装包大小与元数据不一致')
    }

    const hash = createHash('sha512')
    const handle = await fs.open(target, 'w')
    let written = 0
    let failed = false
    try {
      const reader = body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        written += value.byteLength
        if (written > file.size) {
          await reader.cancel()
          throw new Error('安装包超出元数据声明的大小')
        }
        hash.update(value)
        await handle.write(value)
      }
    } catch (err) {
      failed = true
      throw err
    } finally {
      await handle.close()
      if (failed) await fs.rm(target, { force: true })
    }

    if (written !== file.size) {
      await fs.rm(target, { force: true })
      throw new Error('安装包下载不完整')
    }
    const actual = Buffer.from(hash.digest('base64'), 'base64')
    const expected = Buffer.from(file.sha512, 'base64')
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      await fs.rm(target, { force: true })
      throw new Error('安装包 sha512 校验失败，已丢弃下载文件')
    }
  }
}
