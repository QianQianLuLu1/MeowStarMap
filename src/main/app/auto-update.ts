import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { AppContext } from './app-context'
import { sendToRenderer } from './renderer-bridge'
import { classifyUpdateError } from './update-error-class'
import { AppError } from '../../shared/errors/app-error'
import { logger } from '../utils/logger'
import { launchExternalInstaller, validateInstallerPath } from './external-installer'
import { t } from '../i18n'
// 更新源单一真相源（shared）：两源 URL / 仓库坐标 / 默认值都在此处，主进程只做解析
import { SETTING_KEY_UPDATE_SOURCE } from '../../shared/settings-keys'
import {
  UPDATE_SOURCE_DEFAULT,
  UPDATE_SOURCE_REPOSITORY,
  UPDATE_SOURCE_RELEASES_URL,
  ATOMGIT_RELEASES_API,
  normalizeUpdateSource,
  type UpdateSource
} from '../../shared/update-sources'
import {
  channelBaseUrl,
  channelFileName,
  compareVersions,
  installerUrl,
  parseAtomGitReleases,
  pickLatestStable,
  type AtomGitRelease
} from './atomgit-release'
import { assertSafeRemoteUrl } from '../utils/remote-url-guard'
import { ATOMGIT_METADATA_TIMEOUT_MS } from '../utils/constants'

/**
 * 自动更新状态机：复用 electron-updater（不自研下载/校验）。
 *
 * 设计取舍：
 *   - autoDownload = false → 发现新版本先问用户，避免静默占用带宽/磁盘
 *   - 主进程只负责「检查 / 下载 / 安装」三件事，状态通过 webContents 推给渲染端
 *   - 渲染端弹窗决定何时下载、何时重启，主进程不主动 quitAndInstall
 */

// 更新事件契约的单一来源已上移至 shared（preload 桥接层同样引用），此处 re-export 保持既有导入路径稳定
import type { UpdatePayload, UpdateStage } from '../../shared/types/electron-api'

export type { UpdatePayload, UpdateStage }

// 模块级单例：listeners 注册后由 checkForUpdates/quitAndInstall 复用同一 autoUpdater 实例
let ctxRef: AppContext | null = null
let initialized = false
let trustedInstallerPath: string | null = null
let installInFlight: Promise<void> | null = null

// P6：feed 地址缓存，供生命周期日志携带（init 时异步回填；取不到保持 unknown）
let feedUrlForLog = 'unknown'

// 更新源（2026-12-03 自定义更新源）：init 时从 settings 读入；切换时同步落库并重配 provider
let currentSource: UpdateSource = UPDATE_SOURCE_DEFAULT

// dev 假源生效期（未打包 + MEOW_DEV_UPDATE_FEED=1）：此时任何源都不得改写 provider，
// 否则本地 generic 假源会被 GitHub / AtomGit 配置顶掉，「dev 选 AtomGit 不报错」随即失效
let devFeedActive = false

// AtomGit「手动比对」分支：该 release 没有 channel 文件 ⇒ 应用内下载不可用，
// downloadUpdate 必须前置拒绝（UI 已改走外链下载，这里兜住非法调用，不静默）
let manualDownloadPending = false

/** P6：生命周期留痕 fail-open——logger 故障不得影响更新状态机与事件分发 */
function logUpdate(message: string): void {
  try {
    logger.info(message)
  } catch {
    // 静默降级
  }
}

/**
 * 读持久化的更新源：DB 未就绪 / 读到脏值时一律收敛为默认源（AtomGit）。
 * fail-open 是刻意的——更新源读数失败不该让应用启动或整个更新器不可用。
 */
function readStoredSource(ctx: AppContext | null): UpdateSource {
  if (!ctx) return UPDATE_SOURCE_DEFAULT
  try {
    return normalizeUpdateSource(
      ctx.dbManager.getSetting<unknown>(SETTING_KEY_UPDATE_SOURCE, UPDATE_SOURCE_DEFAULT)
    )
  } catch (err) {
    logUpdate(`[Update] 读取更新源失败，回落默认源: ${String(err)}`)
    return UPDATE_SOURCE_DEFAULT
  }
}

/** 当前更新源（每次从 DB 复核：settings 若被外部改写，下一次检查应立刻跟随） */
export function getUpdateSource(): UpdateSource {
  currentSource = readStoredSource(ctxRef)
  return currentSource
}

/**
 * 切换更新源：先落库（失败即抛错，绝不谎报成功），再按源重配 provider。
 *
 * GitHub 立即 setFeedURL 是因为 owner/repo 是常量；AtomGit 的 feed base 依赖「本次 release 的
 * channel 资产父 URL」，tag 未知时无从设定，只能延后到 checkForUpdates 解析元数据后再配。
 *
 * 更新器未装配（dev 未打包且未开假源）时 ctxRef 为空：既无 DB 句柄也无 provider 可重配。
 * 这种情况必须如实拒绝——静默返回成功会让渲染层收到「已保存」，而实际上重启即回退，
 * 表现为用户「切了源却没生效」。
 */
export function setUpdateSource(source: UpdateSource): void {
  const next = normalizeUpdateSource(source)
  if (!ctxRef) throw AppError.preconditionFailed(t('main.error.updaterNotInit'))
  try {
    ctxRef.dbManager.setSetting(SETTING_KEY_UPDATE_SOURCE, next)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw AppError.internal(`[Update] 持久化更新源失败: ${message}`)
  }
  currentSource = next
  manualDownloadPending = false
  if (initialized) applyProviderForSource(next)
  logUpdate(`[Update] 更新源切换为 ${next} (feed=${feedUrlForLog})`)
}

/**
 * 按源配置 electron-updater 的 provider。
 * - github：owner/repo 常量 → 立即 setFeedURL（生产包 app-update.yml 原生也是 github，这里只是显式化）
 * - atomgit：延后到检查期（见 runAtomGitCheck），此处不动 provider
 * - dev 假源：完全不动，保持 dev-app-update.yml 的本地 generic feed
 */
function applyProviderForSource(source: UpdateSource): void {
  if (devFeedActive) {
    logUpdate(`[Update] dev 假源生效，忽略更新源 provider 切换 (source=${source})`)
    return
  }
  if (source !== 'github') return
  const { owner, repo } = UPDATE_SOURCE_REPOSITORY.github
  try {
    autoUpdater.setFeedURL({ provider: 'github', owner, repo })
    feedUrlForLog = `https://github.com/${owner}/${repo}`
  } catch (err) {
    // 配置失败不能阻断启动：真正的失败会在下一次 checkForUpdates 以 error 事件呈现
    logUpdate(`[Update] 应用 GitHub provider 失败: ${String(err)}`)
  }
}

function rememberTrustedInstaller(raw: unknown): string | null {
  if (typeof raw !== 'string') return 'missing installer path'
  try {
    trustedInstallerPath = validateInstallerPath(raw)
    return null
  } catch (err) {
    trustedInstallerPath = null
    const message = err instanceof Error ? err.message : String(err)
    logUpdate(`[Update] 拒绝不可信安装器路径: ${message}`)
    return message
  }
}

// F8：按「调用代」归属 error 事件，替代旧的模块级共享布尔。checkForUpdates / downloadUpdate
// 并发交错时（download 在途又发起 check，反向同理），共享布尔会把 A 调用的 error 事件错记
// 到 B 头上——B 失败时误判「已推过」而跳过兜底（渲染端停在 checking/downloading 无声收场），
// 反向交错则可能双推弹回模态。现行口径：每次调用登记一代；error 事件归属到「当时最旧的一条
// 在途调用」（单一在途时即命中正确归属）；失败 catch 只在**自己这一代**没收到事件时兜底补推
// ——保证每次失败至少 1 条 error、且同一失败不双推（上游先 dispatchError 再 rethrow 的形状）。
let callSeq = 0
const inFlightUpdateCalls = new Map<number, { eventPushed: boolean }>()

/** 把归一化后的发布说明统一成字符串（electron-updater 两种形态兼容） */
function normalizeReleaseNotes(
  notes: string | Array<{ version?: string; note?: string | null }> | null | undefined
): string | undefined {
  if (!notes) return undefined
  if (typeof notes === 'string') return notes
  // ReleaseNoteInfo[]：逐条拼成 "vX.X.X: 说明" 形式
  return notes.map((n) => (n.version ? `v${n.version}: ` : '') + (n.note ?? '')).join('\n')
}

/** 向渲染端推送更新事件；主窗口不存在时静默丢弃（如更新先于窗口创建到达） */
function pushUpdate(payload: UpdatePayload): void {
  if (!ctxRef) return
  sendToRenderer(ctxRef, 'app:update', payload)
}

/** 带错误码的 Error：classifyUpdateError 按 code / statusCode 归类，这里不另造一套分类 */
function updateErrorWith(
  message: string,
  extra: { code?: string; statusCode?: number }
): Error & { code?: string; statusCode?: number } {
  const err = new Error(message) as Error & { code?: string; statusCode?: number }
  if (extra.code !== undefined) err.code = extra.code
  if (extra.statusCode !== undefined) err.statusCode = extra.statusCode
  return err
}

/**
 * 拉取 AtomGit releases 元数据（只用来发现「哪个 tag / 有没有 channel 文件」，不做版本裁决）。
 *
 * 失败语义交给 classifyUpdateError：超时 → ETIMEDOUT（network）、HTTP 状态挂在 statusCode
 * （5xx/403/429 → network，其余 4xx → source）、网络栈失败保留原 cause 供其链路识别。
 */
async function fetchAtomGitReleases(): Promise<AtomGitRelease[]> {
  // 常量地址本身固定，仍过一遍守卫：将来若改成可配置项，这里不会成为 SSRF 入口
  assertSafeRemoteUrl(ATOMGIT_RELEASES_API)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ATOMGIT_METADATA_TIMEOUT_MS)
  try {
    const res = await fetch(ATOMGIT_RELEASES_API, {
      signal: controller.signal,
      headers: { accept: 'application/json' }
    })
    if (!res.ok) {
      throw updateErrorWith(`AtomGit releases 元数据请求失败：HTTP ${res.status}`, {
        statusCode: res.status
      })
    }
    return parseAtomGitReleases(await res.json())
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw updateErrorWith(`AtomGit 元数据请求超时（${ATOMGIT_METADATA_TIMEOUT_MS}ms）`, {
        code: 'ETIMEDOUT'
      })
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

/** 元数据存在但不足以构成一次可执行更新：按「源未就绪」呈现，而不是「已是最新」 */
function atomGitSourceNotReady(message: string): Error {
  return updateErrorWith(message, { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' })
}

/**
 * AtomGit 源的检查流程：元数据 → 稳定版候选 → channel 资产（generic）或手动比对。
 *
 * 三级出口：
 *   1) 无可用候选（0 release / 只有预发布）→ 抛「源未就绪」（errorKind=source）
 *   2) 候选 ≤ 当前版本 → not-available
 *   3) 候选 > 当前版本：有 latest.yml 资产 → 配 GenericProvider 交回 electron-updater（下载/校验/安装全复用）；
 *      没有该资产 → 手动比对可用，但下载只能外链（payload.downloadUrl）
 */
async function runAtomGitCheck(): Promise<void> {
  const channelFile = channelFileName(process.platform)
  const releases = await fetchAtomGitReleases()
  const latest = pickLatestStable(releases)
  if (latest === null) {
    // 两种「无候选」原因的区分留在日志里：用户面文案只需说清「源上暂时没有稳定版本」
    logUpdate(
      `[Update] atomgit 无可用稳定版本 reason=${releases.length === 0 ? 'no-release' : 'prerelease-only'}`
    )
    throw atomGitSourceNotReady(t('main.error.updateSourceNoRelease'))
  }

  const current = app.getVersion()
  if (compareVersions(latest.version, current) <= 0) {
    logUpdate(`[Update] atomgit 已是最新 latest=${latest.version} current=${current}`)
    pushUpdate({ stage: 'not-available', version: current })
    return
  }

  const baseUrl = channelBaseUrl(latest, channelFile)
  if (baseUrl !== null) {
    logUpdate(`[Update] atomgit 使用 generic 目录 version=${latest.version} base=${baseUrl}`)
    feedUrlForLog = baseUrl
    autoUpdater.setFeedURL({ provider: 'generic', url: baseUrl })
    await autoUpdater.checkForUpdates()
    return
  }

  // 无 channel 文件：这张 release 不被 electron-updater 认可，只能手动比对 + 外链下载
  const downloadUrl = installerUrl(latest) ?? UPDATE_SOURCE_RELEASES_URL.atomgit
  manualDownloadPending = true
  logUpdate(
    `[Update] atomgit 无 channel 文件，手动比对 version=${latest.version} download=${downloadUrl}`
  )
  pushUpdate({
    stage: 'available',
    version: latest.version,
    releaseNotes: latest.notes,
    releaseName: latest.name,
    downloadUrl
  })
}

/**
 * 初始化自动更新（生产环境生效；开发环境仅在显式打开假更新源时生效）。
 * dev 默认跳过，避免开发版误连线上更新源；需要验更新流程时用 dev-app-update.yml +
 * MEOW_DEV_UPDATE_FEED=1 双条件显式打开。
 */
export function initAutoUpdater(ctx: AppContext): void {
  const devFeedForced = !app.isPackaged && process.env.MEOW_DEV_UPDATE_FEED === '1'
  if (!app.isPackaged && !devFeedForced) {
    logger.info(t('main.autoUpdate.log.devSkip'))
    return
  }
  ctxRef = ctx
  // 源与 dev 假源状态先就位：后续所有 applyProviderForSource / checkForUpdates 都以它们为准
  devFeedActive = devFeedForced
  currentSource = readStoredSource(ctx)
  manualDownloadPending = false
  autoUpdater.autoDownload = false
  // 下载完成不自动安装，交还给用户「安装并重启」确认
  autoUpdater.autoInstallOnAppQuit = false
  // electron-updater 构造期按当前版本推断 allowPrerelease（AppUpdater.js:218），`2.5.7-beta` 这类
  // 版本号会把检查带进 prerelease 分支：GitHubProvider 在 releases.atom 里逐条 semver.valid 筛 tag，
  // 而本项目历史 tag（MeowStarMap-Setup-2.5.6 等）全不是合法 semver ⇒ 跳过全部新版、命中远古 tag，
  // 最终仍取不到 latest.yml。显式钉回 false 让它走 /releases/latest。不靠设 channel 解决：
  // channel 的 setter 会连带把 allowDowngrade 置 true（AppUpdater.js:33-45）。
  autoUpdater.allowPrerelease = false
  autoUpdater.forceDevUpdateConfig = devFeedForced

  // P6：缓存 feed 地址供生命周期日志（fail-open；取不到保持 unknown）。
  // 真实 AppUpdater.getFeedURL() 为同步返回（string|null|undefined）；
  // 同时容忍 Promise 形态返回（测试替身），统一收敛为字符串。
  try {
    const feed: unknown = autoUpdater.getFeedURL()
    if (typeof feed === 'string') {
      feedUrlForLog = feed
    } else if (feed && typeof (feed as { then?: unknown }).then === 'function') {
      void (feed as Promise<string | null | undefined>)
        .then((url) => {
          feedUrlForLog = url ?? 'default'
        })
        .catch(() => {})
    }
  } catch {
    // fail-open：feed 信息只服务诊断，绝不影响初始化
  }

  // provider 必须在 feed 缓存之后应用：GitHub 的 setFeedURL 会顺手改写 feedUrlForLog，
  // 让日志从第一条 checking-for-update 起就带着真实源信息
  applyProviderForSource(currentSource)
  logUpdate(`[Update] 更新源初始化 source=${currentSource} devFeed=${String(devFeedActive)}`)

  autoUpdater.on('checking-for-update', () => {
    logUpdate(`[Update] checking-for-update feed=${feedUrlForLog}`)
  })

  autoUpdater.on('update-available', (info) => {
    logUpdate(`[Update] update-available version=${info.version} feed=${feedUrlForLog}`)
    pushUpdate({
      stage: 'available',
      version: info.version,
      releaseNotes: normalizeReleaseNotes(info.releaseNotes),
      releaseName: info.releaseName ?? undefined
    })
  })

  autoUpdater.on('update-not-available', (info) => {
    logUpdate(`[Update] update-not-available version=${info.version} feed=${feedUrlForLog}`)
    pushUpdate({ stage: 'not-available', version: info.version })
  })

  autoUpdater.on('download-progress', (progress) => {
    // progress.percent 可能为 NaN（无 Content-Length），用 0 兜底
    const percent = Number.isFinite(progress.percent) ? progress.percent : 0
    pushUpdate({ stage: 'downloading', percent })
  })

  autoUpdater.on('update-downloaded', (info) => {
    const installerError = rememberTrustedInstaller(info.downloadedFile)
    logUpdate(`[Update] update-downloaded version=${info.version} feed=${feedUrlForLog}`)
    if (installerError !== null) {
      pushUpdate({ stage: 'error', errorKind: 'install', errorMessage: installerError })
      return
    }
    pushUpdate({
      stage: 'downloaded',
      version: info.version,
      releaseNotes: normalizeReleaseNotes(info.releaseNotes),
      releaseName: info.releaseName ?? undefined,
      readyToInstall: true
    })
  })

  autoUpdater.on('error', (err) => {
    // F8：事件归属到当时最旧的一条在途调用（Map 保持插入序，首个键即最旧）；
    // 无在途调用（自发性错误）则只推送不登记。
    const oldest = inFlightUpdateCalls.keys().next()
    if (!oldest.done) {
      const state = inFlightUpdateCalls.get(oldest.value)
      if (state) state.eventPushed = true
    }
    const message = err instanceof Error ? err.message : String(err)
    // 归类决定渲染端文案：只有真的连不上更新源才配得上「当前网络繁忙」
    const errorKind = classifyUpdateError(err)
    logger.error(`${t('main.autoUpdate.log.updateError')} errorKind=${errorKind}`, message)
    pushUpdate({ stage: 'error', errorKind, errorMessage: message })
  })

  initialized = true
  logger.info(t('main.autoUpdate.log.initialized'))
}

/** 是否已初始化（生产环境且已注册监听器） */
export function isAutoUpdaterEnabled(): boolean {
  return initialized
}

/**
 * 触发一次更新检查。
 * 结果通过事件异步推送给渲染端；检查本身失败（如离线）由 error 事件兜底。
 * 未初始化（典型为开发版未开假源）必须让调用方拿到失败：此前静默 return，而 handler 仍返回
 * `{checking:true}`，渲染层 about-sections 里那条「接口不可用时兜底打开仓库」的 catch 永远走不到，
 * 用户点「检查更新」毫无反应。抛 AppError 经 wrapHandler 转 IpcError，渲染层 catch 随即生效。
 */
export async function checkForUpdates(): Promise<void> {
  if (!initialized) throw AppError.preconditionFailed(t('main.error.updaterNotInit'))
  const myToken = ++callSeq
  const callState = { eventPushed: false }
  inFlightUpdateCalls.set(myToken, callState)
  // 每次检查重置手动下载标记：上一张 release 的「只能外链下载」结论不该跨检查残留
  manualDownloadPending = false
  pushUpdate({ stage: 'checking' })
  try {
    const source = getUpdateSource()
    if (source === 'atomgit' && !devFeedActive) {
      await runAtomGitCheck()
    } else {
      // github 显式重配一次（吃住「DB 被外部改写」这种源漂移）；dev 假源下 apply 内部会拒绝改写
      applyProviderForSource(source)
      await autoUpdater.checkForUpdates()
    }
  } catch (err) {
    logger.warn(t('main.autoUpdate.log.checkFailed'), err)
    // 本次未收到归属到自己这一代的 error 事件 ⇒ 兜底推 1 条（否则调用方只看到 checking 便
    // 无声收场）。已由事件推过就绝不再推，否则刚被关闭的模态会被 setDismissed(false) 弹回。
    if (!callState.eventPushed) {
      const message = err instanceof Error ? err.message : String(err)
      pushUpdate({ stage: 'error', errorKind: classifyUpdateError(err), errorMessage: message })
    }
  } finally {
    inFlightUpdateCalls.delete(myToken)
  }
}

/** 用户确认下载后调用：开始下载（autoDownload=false 时需显式触发） */
export async function downloadUpdate(): Promise<void> {
  // 与 checkForUpdates 同口径：未初始化必须让调用方拿到失败，否则 handler 仍返回
  // {downloading:true}，渲染层 catch 永远走不到，用户点「下载更新」毫无反应。
  if (!initialized) throw AppError.preconditionFailed(t('main.error.updaterNotInit'))
  // AtomGit 手动比对分支没有 channel 文件，应用内下载无从下手：必须给出有业务含义的失败，
  // 而不是让 electron-updater 在无 updateInfo 状态下抛一个用户看不懂的内部错误
  if (manualDownloadPending) {
    throw AppError.preconditionFailed(t('main.error.updateManualDownloadRequired'))
  }
  const myToken = ++callSeq
  const callState = { eventPushed: false }
  inFlightUpdateCalls.set(myToken, callState)
  trustedInstallerPath = null
  try {
    const downloadedFiles = await autoUpdater.downloadUpdate()
    for (const file of downloadedFiles) {
      rememberTrustedInstaller(file)
      if (trustedInstallerPath !== null) break
    }
  } catch (err) {
    // 下载期的失败同样要归类（断网导致的 ECONNRESET 不能兜底成「源未就绪」），但**不重复推**：
    // 上游 downloadUpdate 的 errorHandler 先 dispatchError 再 rethrow（AppUpdater.js:650-672），
    // on('error') 已经带 errorKind 推过一条；这里再推一条会让刚被关闭的模态被 setDismissed(false) 弹回。
    // 因此只有自己这一代未收到事件时才兜底推 1 条，已由事件推过则只补日志。
    const errorKind = classifyUpdateError(err)
    logger.error(`${t('main.autoUpdate.log.downloadFailed')} errorKind=${errorKind}`, err)
    if (!callState.eventPushed) {
      const message = err instanceof Error ? err.message : String(err)
      pushUpdate({ stage: 'error', errorKind, errorMessage: message })
    }
  } finally {
    inFlightUpdateCalls.delete(myToken)
  }
}

/** 用户确认安装并重启后调用 */
export async function quitAndInstall(): Promise<void> {
  if (installInFlight !== null) return installInFlight
  if (trustedInstallerPath === null) {
    const err = AppError.preconditionFailed(t('main.error.updateInstallerNotReady'))
    pushUpdate({
      stage: 'error',
      errorKind: 'install',
      errorMessage: err.message
    })
    throw err
  }
  const installerPath = trustedInstallerPath
  const pending = (async (): Promise<void> => {
    // P6：生命周期终点留痕（此后进程即退出，这条日志是「用户确认安装」的唯一证据）
    logUpdate(`[Update] quitAndInstall (isSilent=false, forceRunAfter=true) feed=${feedUrlForLog}`)
    try {
      await installWithExternalInstaller(installerPath)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      logger.error('[Update] installWithExternalInstaller failed', err)
      pushUpdate({
        stage: 'error',
        errorKind: classifyUpdateError(err, 'install'),
        errorMessage: message
      })
      throw err
    }
  })()
  installInFlight = pending
  try {
    await pending
  } catch (err) {
    if (installInFlight === pending) installInFlight = null
    throw err
  }
}

/**
 * 兼容版本：改用自定义安装器完成安装/覆盖升级。
 *
 * 与 electron-updater 旧路径的区别仅在于"由谁执行安装"：这里启动外部安装器并退出应用，
 * 安装器按 `--updated --force-run` 契约完成覆盖安装后重启应用。校验失败会抛 AppError，
 * 由调用方（app:update:install handler）转成 IpcError 返回渲染层。
 */
async function installWithExternalInstaller(installerPath: string): Promise<void> {
  logUpdate(`[Update] installWithExternalInstaller path=${installerPath} feed=${feedUrlForLog}`)
  // 先启动安装器，再退出应用：安装器内部会等待旧进程退出后覆盖文件
  await launchExternalInstaller(installerPath)
  app.quit()
}
