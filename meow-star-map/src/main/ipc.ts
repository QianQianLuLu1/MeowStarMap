import { existsSync } from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { app, ipcMain, shell } from 'electron'
import { z } from 'zod'
import { channels, isKnownChannel, type ChannelName } from '../shared/contracts/index'
import {
  MAX_HANDLER_PAYLOAD_BYTES,
  type PluginBackgroundState,
  type PluginInstallPackageResult,
  type PluginInstallResult
} from '../shared/contracts/domains/plugins'
import type { AppDiagnostics } from '../shared/contracts/domains/app'
import {
  DEFAULT_APP_SETTINGS,
  settingsKey,
  type AppSettings
} from '../shared/contracts/domains/settings'
import { CONTRACT_CALL } from '../shared/contracts/registry'
import type { PluginManifest } from '../shared/plugin-kernel/manifest'
import type { CategoriesRepository } from './database/repositories/categories-repository'
import type { ImportRootRepository } from './database/repositories/import-root-repository'
import type { MediaRepository } from './database/repositories/media-repository'
import type { SettingsRepository } from './database/repositories/settings-repository'
import type { ProfileRepository } from './database/repositories/profile-repository'
import type { HistoryRepository } from './database/repositories/history-repository'
import type { MediaLifecycleService } from './media/media-lifecycle'
import type { MediaMetadataService } from './media/metadata-service'
import type { MediaFileService } from './media/file-operations'
import type { HealthMonitor } from './plugins/health'
import type { PluginBackgroundManager } from './plugins/background/manager'
import type { TaskCenter } from './tasks/task-center'
import type { AiService } from './ai/ai-service'
import type { PaperService } from './nuanpaper/paper-service'
import type { PaperProfile } from '../shared/contracts/domains/paper'
import type { PluginHost } from './plugins/host'
import type { PluginNetworkService } from './plugins/network'
import type { PluginStorageStore } from './plugins/plugin-storage'
import { detectSuggestedImportPath } from './scanner/roots'
import { installFonts, listFontFamilies, readFontData } from './system/fonts'
import type { FfmpegService } from './tools/ffmpeg'
import type { ScannerManager } from './scanner/scanner-manager'
import type { UpdateSourceRegistry } from './update/update-sources'
import type { Updater } from './update/updater'

export interface PluginServices {
  /** 弹文件选择框并从 zip 安装；用户取消返回 cancelled */
  install(): Promise<PluginInstallResult>
  /** 插件下载完后请求宿主安装/更新；主进程重新解析、验签并弹确认框 */
  installPackage(packageBase64: string): Promise<PluginInstallPackageResult>
  uninstall(name: string): void
  readEntry(name: string): { source: string; manifest: PluginManifest }
}

export interface DataServices {
  media: MediaRepository
  metadata: MediaMetadataService
  files: MediaFileService
  settings: SettingsRepository
  profiles: ProfileRepository
  history: HistoryRepository
  categories: CategoriesRepository
  scanner: ScannerManager
  lifecycle: MediaLifecycleService
  importRoots: ImportRootRepository
}

function readAppSettings(settings: SettingsRepository): AppSettings {
  return {
    autoScanOnLaunch: settings.get(
      settingsKey('autoScanOnLaunch'),
      DEFAULT_APP_SETTINGS.autoScanOnLaunch
    ),
    launchAtLogin: settings.get(settingsKey('launchAtLogin'), DEFAULT_APP_SETTINGS.launchAtLogin),
    incrementalScan: settings.get(
      settingsKey('incrementalScan'),
      DEFAULT_APP_SETTINGS.incrementalScan
    ),
    exportDir: settings.get(settingsKey('exportDir'), DEFAULT_APP_SETTINGS.exportDir),
    exportNamingPattern: settings.get(
      settingsKey('exportNamingPattern'),
      DEFAULT_APP_SETTINGS.exportNamingPattern
    ),
    fontSize: settings.get(settingsKey('fontSize'), DEFAULT_APP_SETTINGS.fontSize),
    homeMode: settings.get(settingsKey('homeMode'), DEFAULT_APP_SETTINGS.homeMode),
    heroSource: settings.get(settingsKey('heroSource'), DEFAULT_APP_SETTINGS.heroSource),
    heroCustomIds: settings.get(settingsKey('heroCustomIds'), DEFAULT_APP_SETTINGS.heroCustomIds),
    workspaceShortcuts: settings.get(
      settingsKey('workspaceShortcuts'),
      DEFAULT_APP_SETTINGS.workspaceShortcuts
    )
  }
}

export interface WindowControlServices {
  minimize(): void
  /** 切换最大化并返回切换后的状态 */
  toggleMaximize(): boolean
  close(): void
  isMaximized(): boolean
  setFullscreen(fullscreen: boolean): boolean
  /** 将本窗口打开的子窗口置顶并聚焦，返回处理的窗口数 */
  raisePopups(): number
}

export interface IpcDeps {
  host: PluginHost
  monitor: HealthMonitor
  plugins: PluginServices
  network: PluginNetworkService
  pluginStorage: PluginStorageStore
  background: PluginBackgroundManager
  tasks: TaskCenter
  ai: AiService
  paper: PaperService
  data: DataServices
  /** 主进程日志（冒烟模式据此观察 ui-ready） */
  log: (message: string) => void
  /** 向所有渲染窗口广播契约事件（图库/回收站据此刷新） */
  notify: (event: string, payload: unknown) => void
  /** 系统目录选择框；用户取消返回 null */
  pickDirectory: () => Promise<string | null>
  /** 系统保存文件框；用户取消返回 null */
  pickSavePath: (suggestedName: string, mimeType: string) => Promise<string | null>
  /** 字体文件选择框（多选）；用户取消返回 null */
  pickFontFiles: () => Promise<string[] | null>
  /** 应用信息（关于页展示） */
  appInfo: { version: string; platform: string; arch: string }
  /** 故障诊断：系统版本、Windows 激活与宿主完整性 */
  appDiagnostics: () => Promise<AppDiagnostics>
  /** 更新源注册表：内置 AtomGit + 已启用插件声明 */
  updateSources: UpdateSourceRegistry
  /** 检查/下载/安装更新（元数据拉取与校验都在主进程） */
  updater: Updater
  /** 自绘标题栏的窗口控制 */
  windowControl: WindowControlServices
  /** 视频模板导出用的 FFmpeg（按需下载到用户目录） */
  ffmpeg: FfmpegService
  /** 插件启用状态变化后刷新宿主侧联动（如托盘驻留） */
  onPluginsChanged: () => void
  /** hybrid 后台进程与局域网监听状态（插件管理页展示） */
  backgroundState: (name: string) => PluginBackgroundState
  /** 清除监听授权并重启后台插件，使下次监听重新征求同意 */
  resetListenApproval: (name: string) => void
  /** 渲染层 → 后台 handler RPC（宿主校验启用状态与跨插件权限） */
  callHandler(input: {
    target: string
    caller?: string
    name: string
    payload?: unknown
  }): Promise<unknown>
  /** P2P 首次使用授权 + STUN 配置 + 预算状态 */
  p2pConfig: (name: string) => Promise<{
    approved: boolean
    iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }>
    uploadedTodayBytes: number
    uploadedMonthBytes: number
    capMbps: number
    throttled: boolean
  }>
  /** 传输前预算检查（越确认线时弹窗） */
  p2pAuthorize: (name: string, bytes: number) => Promise<{
    approved: boolean
    needsConfirm: boolean
    softLimit: boolean
    message?: string
    uploadedTodayBytes: number
    uploadedMonthBytes: number
    capMbps: number
    throttled: boolean
    iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }>
  }>
  /** 发送记账；越过确认线返回 paused */
  p2pReport: (name: string, bytes: number) => {
    uploadedTodayBytes: number
    uploadedMonthBytes: number
    capMbps: number
    throttled: boolean
    paused: boolean
    message?: string
  }
}

function normalizeRootPath(value: string): string {
  return path.resolve(value.trim())
}

type ParsedInput<K extends ChannelName> = z.output<(typeof channels)[K]['input']>

async function run(deps: IpcDeps, channel: ChannelName, input: unknown): Promise<unknown> {
  switch (channel) {
    case 'window:get-state':
      return { maximized: deps.windowControl.isMaximized() }
    case 'window:minimize':
      deps.windowControl.minimize()
      return { ok: true as const }
    case 'window:toggle-maximize':
      return { maximized: deps.windowControl.toggleMaximize() }
    case 'window:close':
      deps.windowControl.close()
      return { ok: true as const }
    case 'window:set-fullscreen': {
      const { fullscreen } = input as ParsedInput<'window:set-fullscreen'>
      return { fullscreen: deps.windowControl.setFullscreen(fullscreen) }
    }
    case 'window:raise-popups':
      return { raised: deps.windowControl.raisePopups() }
    case 'plugins:list':
      return deps.host.list()
    case 'plugins:set-enabled': {
      const { name, enabled } = input as ParsedInput<'plugins:set-enabled'>
      const info = deps.host.setEnabled(name, enabled)
      deps.background.setEnabled(name, info.enabled)
      deps.onPluginsChanged()
      return info
    }
    case 'plugins:background-state': {
      const { name } = input as ParsedInput<'plugins:background-state'>
      return deps.backgroundState(name)
    }
    case 'plugins:listen-reset': {
      const { name } = input as ParsedInput<'plugins:listen-reset'>
      deps.resetListenApproval(name)
      return { ok: true as const }
    }
    case 'plugins:install':
      return deps.plugins.install()
    case 'plugins:install-package': {
      const { package: packageBase64 } = input as ParsedInput<'plugins:install-package'>
      return deps.plugins.installPackage(packageBase64)
    }
    case 'plugins:uninstall': {
      const { name } = input as ParsedInput<'plugins:uninstall'>
      deps.plugins.uninstall(name)
      return { ok: true as const }
    }
    case 'plugins:read-entry': {
      const { name } = input as ParsedInput<'plugins:read-entry'>
      return deps.plugins.readEntry(name)
    }
    case 'plugins:network-state': {
      const { name } = input as ParsedInput<'plugins:network-state'>
      return deps.network.state(name)
    }
    case 'plugins:network-approve': {
      const { name } = input as ParsedInput<'plugins:network-approve'>
      return deps.network.approvePending(name)
    }
    case 'plugins:network-probe': {
      const { name, url } = input as ParsedInput<'plugins:network-probe'>
      return deps.network.probe(name, url)
    }
    case 'plugins:network-save-endpoint': {
      const { name, url } = input as ParsedInput<'plugins:network-save-endpoint'>
      return deps.network.saveEndpoint(name, url)
    }
    case 'plugins:storage-get': {
      const { plugin, key } = input as ParsedInput<'plugins:storage-get'>
      return { value: deps.pluginStorage.get(plugin, key) }
    }
    case 'plugins:storage-set': {
      const { plugin, key, value } = input as ParsedInput<'plugins:storage-set'>
      deps.pluginStorage.set(plugin, key, value)
      return { ok: true as const }
    }
    case 'plugins:storage-remove': {
      const { plugin, key } = input as ParsedInput<'plugins:storage-remove'>
      deps.pluginStorage.remove(plugin, key)
      return { ok: true as const }
    }
    case 'plugins:secret-set': {
      const { plugin, secretId, value } = input as ParsedInput<'plugins:secret-set'>
      deps.network.secretSet(plugin, secretId, value)
      return { ok: true as const }
    }
    case 'plugins:secret-remove': {
      const { plugin, secretId } = input as ParsedInput<'plugins:secret-remove'>
      deps.network.secretRemove(plugin, secretId)
      return { ok: true as const }
    }
    case 'plugins:secret-has': {
      const { plugin, secretId } = input as ParsedInput<'plugins:secret-has'>
      return { exists: deps.network.secretHas(plugin, secretId) }
    }
    case 'plugins:handler-call': {
      const { plugin, caller, name, payload } = input as ParsedInput<'plugins:handler-call'>
      if (payload !== undefined) {
        const size = Buffer.byteLength(JSON.stringify(payload) ?? '', 'utf8')
        if (size > MAX_HANDLER_PAYLOAD_BYTES) {
          throw new Error('handler 入参超过 1MB，请改用 storage/files 传递大对象')
        }
      }
      return { value: await deps.callHandler({ target: plugin, caller, name, payload }) }
    }
    case 'ai:models':
      return deps.ai.state()
    case 'ai:model-select': {
      const { task, modelId } = input as ParsedInput<'ai:model-select'>
      return deps.ai.select(task, modelId)
    }
    case 'ai:model-download': {
      const { modelId } = input as ParsedInput<'ai:model-download'>
      return deps.ai.download(modelId)
    }
    case 'ai:model-remove': {
      const { modelId } = input as ParsedInput<'ai:model-remove'>
      return deps.ai.remove(modelId)
    }
    case 'ai:grants':
      return deps.ai.grants()
    case 'ai:grant-revoke': {
      const { plugin } = input as ParsedInput<'ai:grant-revoke'>
      deps.ai.revoke(plugin)
      return { ok: true as const }
    }
    case 'ai:run': {
      const { plugin, task, image, mask, scale } = input as ParsedInput<'ai:run'>
      return deps.ai.run(plugin, {
        task,
        image,
        ...(mask ? { mask } : {}),
        ...(scale ? { scale } : {})
      })
    }
    case 'tasks:list':
      return deps.tasks.list()
    case 'tasks:cancel': {
      const { plugin } = input as ParsedInput<'tasks:cancel'>
      deps.tasks.cancel(plugin)
      return { ok: true as const }
    }
    case 'tasks:dismiss': {
      const { plugin } = input as ParsedInput<'tasks:dismiss'>
      deps.tasks.dismiss(plugin)
      return { ok: true as const }
    }
    case 'net:request':
      return deps.network.request(input as ParsedInput<'net:request'>)
    case 'net:p2p-config': {
      const { plugin } = input as ParsedInput<'net:p2p-config'>
      return deps.p2pConfig(plugin)
    }
    case 'net:p2p-authorize': {
      const { plugin, bytes } = input as ParsedInput<'net:p2p-authorize'>
      return deps.p2pAuthorize(plugin, bytes)
    }
    case 'net:p2p-report': {
      const { plugin, bytes } = input as ParsedInput<'net:p2p-report'>
      return deps.p2pReport(plugin, bytes)
    }
    case 'health:ui-ready': {      const { plugin } = input as ParsedInput<'health:ui-ready'>
      deps.monitor.markReady(plugin)
      deps.log(`[health] ui-ready received plugin=${plugin}`)
      return { ok: true }
    }
    case 'health:plugin-error': {
      const { plugin, message } = input as ParsedInput<'health:plugin-error'>
      // 异常已确定，无需再等心跳
      deps.monitor.markReady(plugin)
      const action = deps.host.markAbnormal(plugin, message)
      deps.log(`[health] plugin-error plugin=${plugin} action=${action}`)
      return { action }
    }
    case 'system:fonts:list':
      return { fonts: await listFontFamilies() }
    case 'system:fonts:install': {
      const picked = await deps.pickFontFiles()
      if (!picked || picked.length === 0) return { cancelled: true, installed: [], failed: [] }
      const result = await installFonts(picked)
      deps.log(
        `[fonts] 导入字体 ${result.installed.length} 个，失败 ${result.failed.length} 个`
      )
      return { cancelled: false, ...result }
    }
    case 'system:fonts:read': {
      const { path: fontPath } = input as ParsedInput<'system:fonts:read'>
      return readFontData(fontPath)
    }
    case 'tools:ffmpeg:status':
      return deps.ffmpeg.getStatus()
    case 'tools:ffmpeg:install': {
      const result = deps.ffmpeg.install()
      deps.log(result.started ? '[ffmpeg] 开始下载' : '[ffmpeg] 无需下载')
      return result
    }
    case 'media:list':
      return deps.data.media.list(input as ParsedInput<'media:list'>)
    case 'media:get': {
      const { id } = input as ParsedInput<'media:get'>
      const file = deps.data.media.get(id)
      if (!file) throw new Error('媒体不存在')
      return file
    }
    case 'media:get-metadata': {
      const { id } = input as ParsedInput<'media:get-metadata'>
      const file = deps.data.media.get(id)
      if (!file) throw new Error('媒体不存在')
      return deps.data.metadata.read(file.filePath, file.fileType)
    }
    case 'media:set-tags': {
      const { id, tags } = input as ParsedInput<'media:set-tags'>
      await deps.data.media.setTags(id, [...new Set(tags)])
      return { updated: true as const }
    }
    case 'media:set-notes': {
      const { id, notes } = input as ParsedInput<'media:set-notes'>
      await deps.data.media.setNotes(id, notes)
      return { updated: true as const }
    }
    case 'media:reveal': {
      const { id } = input as ParsedInput<'media:reveal'>
      return deps.data.files.reveal(id)
    }
    case 'media:rename': {
      const { id, fileName } = input as ParsedInput<'media:rename'>
      const result = await deps.data.files.rename(id, fileName)
      deps.notify('media:updated', { reason: 'rename' })
      return result
    }
    case 'media:facets': {
      return deps.data.media.facets()
    }
    case 'media:export': {
      const { ids, targetDir, namingPattern } = input as ParsedInput<'media:export'>
      let dir = targetDir?.trim() || deps.data.settings.get<string>('export.defaultDir', '').trim()
      if (!dir) {
        const picked = await deps.pickDirectory()
        if (!picked) return { exported: 0, failed: [], cancelled: true }
        dir = picked
      }
      const pattern =
        namingPattern?.trim() ||
        deps.data.settings.get<string>('export.namingPattern', '{name}{ext}')
      return deps.data.files.export(ids, dir, pattern)
    }
    case 'media:save-image': {
      const { suggestedName, mimeType, dataBase64, targetDir } = input as ParsedInput<'media:save-image'>
      const raw = Buffer.from(dataBase64, 'base64')
      if (raw.byteLength === 0) throw new Error('图片数据为空')
      if (raw.byteLength > 48 * 1024 * 1024) throw new Error('图片超过 48MB 上限')
      let target: string | null
      if (targetDir) {
        const dir = path.resolve(targetDir)
        const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : mimeType === 'image/gif' ? 'gif' : 'png'
        const baseName = path.basename(suggestedName).replace(/\.[^.]+$/, '') || '喵星图导出'
        let candidate = path.join(dir, `${baseName}.${ext}`)
        for (let index = 2; existsSync(candidate); index += 1) {
          candidate = path.join(dir, `${baseName} (${index}).${ext}`)
        }
        target = candidate
      } else {
        target = await deps.pickSavePath(path.basename(suggestedName), mimeType)
      }
      if (!target) return { cancelled: true }
      await fsp.mkdir(path.dirname(target), { recursive: true })
      await fsp.writeFile(target, raw)
      return { cancelled: false, path: target }
    }
    case 'media:render-video': {
      const {
        id,
        overlayBase64,
        width,
        height,
        suggestedName,
        startMs = 0,
        endMs,
        outputHeight = 0,
        crf = 20,
        audio = true
      } = input as ParsedInput<'media:render-video'>
      const file = deps.data.media.get(id)
      if (!file || file.fileType !== 'video') throw new Error('目标不是视频')
      if (deps.ffmpeg.getStatus().state !== 'ready') {
        return { cancelled: false, message: 'FFmpeg 尚未就绪，请先在工坊中下载' }
      }
      const overlay = Buffer.from(overlayBase64, 'base64')
      if (overlay.byteLength === 0) throw new Error('叠加图数据为空')
      if (overlay.byteLength > 48 * 1024 * 1024) throw new Error('叠加图超过 48MB 上限')
      const picked = await deps.pickSavePath(path.basename(suggestedName), 'video/mp4')
      if (!picked) return { cancelled: true }
      const target = picked.toLowerCase().endsWith('.mp4') ? picked : `${picked}.mp4`
      if (endMs !== undefined && endMs <= startMs) throw new Error('视频结束时间必须晚于开始时间')
      const tempDir = await fsp.mkdtemp(path.join(app.getPath('temp'), 'msm-video-'))
      try {
        const overlayPath = path.join(tempDir, 'overlay.png')
        await fsp.writeFile(overlayPath, overlay)
        const scaleTail = outputHeight
          ? `,scale=-2:trunc(min(ih\\,${outputHeight})/2)*2:flags=lanczos`
          : ''
        const filter = `[1:v]scale=${width}:${height}[ov];[0:v][ov]overlay=0:0:format=auto${scaleTail}[v]`
        const trimArgs: string[] = []
        if (startMs > 0) trimArgs.push('-ss', (startMs / 1000).toFixed(3))
        if (endMs !== undefined) trimArgs.push('-t', ((endMs - startMs) / 1000).toFixed(3))
        const result = await deps.ffmpeg.run([
          '-y',
          '-hide_banner',
          ...trimArgs,
          '-i',
          file.filePath,
          '-i',
          overlayPath,
          '-filter_complex',
          filter,
          '-map',
          '[v]',
          ...(audio
            ? ['-map', '0:a?', '-c:a', 'aac', '-b:a', '192k']
            : ['-an']),
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          String(crf),
          '-pix_fmt',
          'yuv420p',
          '-shortest',
          '-movflags',
          '+faststart',
          target
        ])
        if (result.code !== 0) {
          const tail = result.stderr.trim().split(/\r?\n/).slice(-3).join(' ')
          deps.log(`[ffmpeg] 合成失败 code=${result.code} ${tail}`)
          return { cancelled: false, message: `视频合成失败：${tail || `退出码 ${result.code}`}` }
        }
        return { cancelled: false, path: target }
      } finally {
        await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {})
      }
    }
    case 'media:render-timeline': {
      const { width, height, fit, crf, audio, clips, layers = [], music, suggestedName } =
        input as ParsedInput<'media:render-timeline'>
      if (deps.ffmpeg.getStatus().state !== 'ready') {
        return { cancelled: false, message: 'FFmpeg 尚未就绪，请先在工坊中下载' }
      }
      const tempDir = await fsp.mkdtemp(path.join(app.getPath('temp'), 'msm-timeline-'))
      try {
        type TimelineClip = (typeof clips)[number] & {
          filePath: string
          video: boolean
          outputStartMs: number
          transitionDurationMs: number
        }
        const resolved: TimelineClip[] = []
        for (const clip of clips) {
          const file = deps.data.media.get(clip.mediaId)
          if (!file) throw new Error('时间线引用的素材已不存在')
          resolved.push({
            ...clip,
            filePath: file.filePath,
            video: file.fileType === 'video',
            outputStartMs: 0,
            transitionDurationMs: 0
          })
        }
        const firstClip = resolved[0]
        if (!firstClip) throw new Error('时间线至少需要一个片段')
        let totalMs = firstClip.durationMs
        for (let i = 1; i < resolved.length; i++) {
          const prev = resolved[i - 1]!
          const clip = resolved[i]!
          const transitionDur =
            prev.transition === 'cut'
              ? 0
              : Math.min(prev.overlapMs, prev.durationMs / 2, clip.durationMs / 2)
          prev.transitionDurationMs = transitionDur
          clip.outputStartMs = totalMs - transitionDur
          totalMs = clip.outputStartMs + clip.durationMs
        }
        if (totalMs > 86400000) throw new Error('时间线总时长超过限制')
        const totalSec = totalMs / 1000
        const args: string[] = ['-y', '-hide_banner']
        for (const clip of resolved) {
          if (clip.video) {
            if (clip.startMs > 0) args.push('-ss', (clip.startMs / 1000).toFixed(3))
            args.push('-t', ((clip.durationMs * clip.rate) / 1000).toFixed(3), '-i', clip.filePath)
          } else {
            args.push('-loop', '1', '-framerate', '30', '-t', (clip.durationMs / 1000).toFixed(3), '-i', clip.filePath)
          }
        }
        const layerInputs: Array<{ index: number; startMs: number; endMs: number }> = []
        for (const [i, layer] of layers.entries()) {
          const bytes = Buffer.from(layer.dataBase64, 'base64')
          if (bytes.byteLength === 0 || bytes.byteLength > 16 * 1024 * 1024) throw new Error('定时图层大小无效')
          const layerPath = path.join(tempDir, `layer-${i}.png`)
          await fsp.writeFile(layerPath, bytes)
          const index = resolved.length + layerInputs.length
          args.push('-loop', '1', '-framerate', '30', '-t', totalSec.toFixed(3), '-i', layerPath)
          layerInputs.push({ index, startMs: layer.startMs, endMs: Math.min(layer.endMs, totalMs) })
        }
        const musicIndex = resolved.length + layerInputs.length
        if (music) {
          const bytes = Buffer.from(music.dataBase64, 'base64')
          if (bytes.byteLength === 0) throw new Error('配乐数据为空')
          const musicPath = path.join(tempDir, `music.${music.ext}`)
          await fsp.writeFile(musicPath, bytes)
          if (music.loop) args.push('-stream_loop', '-1')
          args.push('-i', musicPath)
        }
        const filters: string[] = []
        const scaleFit =
          fit === 'cover'
            ? `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`
            : `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black`
        resolved.forEach((clip, i) => {
          const dur = (clip.durationMs / 1000).toFixed(3)
          const speed = clip.video && clip.rate !== 1 ? `setpts=(PTS-STARTPTS)/${clip.rate},` : ''
          filters.push(
            `[${i}:v]${speed}fps=30,trim=duration=${dur},setpts=PTS-STARTPTS,${scaleFit},setsar=1,format=yuv420p,settb=AVTB[v${i}]`
          )
        })
        const xfadeMap: Record<string, string> = {
          fade: 'fade',
          black: 'fadeblack',
          dip: 'fadewhite',
          slide: 'slideleft',
          push: 'smoothleft',
          wipe: 'wipeleft',
          zoom: 'zoomin'
        }
        let currentLabel = 'v0'
        let currentDurationMs = firstClip.durationMs
        for (let i = 1; i < resolved.length; i++) {
          const prev = resolved[i - 1]!
          const clip = resolved[i]!
          const out = `vc${i}`
          const transitionMs = prev.transitionDurationMs
          if (prev.transition === 'cut' || transitionMs <= 0) {
            filters.push(`[${currentLabel}][v${i}]concat=n=2:v=1:a=0[${out}]`)
          } else {
            const offset = Math.max(0, (currentDurationMs - transitionMs) / 1000)
            filters.push(
              `[${currentLabel}][v${i}]xfade=transition=${xfadeMap[prev.transition] ?? 'fade'}:duration=${(transitionMs / 1000).toFixed(3)}:offset=${offset.toFixed(3)}[${out}]`
            )
          }
          currentLabel = out
          currentDurationMs = clip.outputStartMs + clip.durationMs
        }
        layerInputs.forEach((layer, i) => {
          const out = `vl${i}`
          const startSec = (layer.startMs / 1000).toFixed(3)
          const endSec = (layer.endMs / 1000).toFixed(3)
          filters.push(
            `[${currentLabel}][${layer.index}:v]overlay=0:0:enable='between(t,${startSec},${endSec})'[${out}]`
          )
          currentLabel = out
        })
        filters.push(`[${currentLabel}]null[vout]`)
        const audioLabels: string[] = []
        resolved.forEach((clip, i) => {
          if (!clip.video || !audio) return
          const sourceDur = ((clip.durationMs * clip.rate) / 1000).toFixed(3)
          const outputDur = (clip.durationMs / 1000).toFixed(3)
          let rate = clip.rate
          const tempo: string[] = []
          while (rate > 2) {
            tempo.push('atempo=2')
            rate /= 2
          }
          while (rate < 0.5) {
            tempo.push('atempo=0.5')
            rate /= 0.5
          }
          if (Math.abs(rate - 1) > 0.001) tempo.push(`atempo=${rate.toFixed(3)}`)
          const delay = Math.max(0, Math.round(clip.outputStartMs))
          filters.push(
            `[${i}:a]atrim=duration=${sourceDur},asetpts=PTS-STARTPTS${tempo.length ? ',' + tempo.join(',') : ''},atrim=duration=${outputDur},adelay=${delay}|${delay}[a${i}]`
          )
          audioLabels.push(`a${i}`)
        })
        if (music) {
          const fadeIn = Math.min(music.fadeInMs / 1000, totalSec)
          const fadeOut = Math.min(music.fadeOutMs / 1000, totalSec)
          const musicFilters = [
            `[${musicIndex}:a]volume=${(music.volume / 100).toFixed(3)}`,
            ...(fadeIn > 0 ? [`afade=t=in:st=0:d=${fadeIn.toFixed(3)}`] : []),
            ...(fadeOut > 0 ? [`afade=t=out:st=${Math.max(0, totalSec - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`] : []),
            `atrim=duration=${totalSec.toFixed(3)}`
          ]
          filters.push(`${musicFilters.join(',')}[am]`)
          audioLabels.push('am')
        }
        if (audioLabels.length === 1) {
          filters.push(`[${audioLabels[0]}]anull[aout]`)
        } else if (audioLabels.length > 1) {
          filters.push(
            `[${audioLabels.map((label) => `[${label}]`).join('')}]amix=inputs=${audioLabels.length}:duration=longest:normalize=0,atrim=duration=${totalSec.toFixed(3)}[aout]`
          )
        }
        const picked = await deps.pickSavePath(path.basename(suggestedName), 'video/mp4')
        if (!picked) return { cancelled: true }
        const target = picked.toLowerCase().endsWith('.mp4') ? picked : `${picked}.mp4`
        args.push(
          '-filter_complex',
          filters.join(';'),
          '-map',
          '[vout]',
          ...(audioLabels.length ? ['-map', '[aout]', '-c:a', 'aac', '-b:a', '192k'] : ['-an']),
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          String(crf),
          '-pix_fmt',
          'yuv420p',
          '-t',
          totalSec.toFixed(3),
          '-movflags',
          '+faststart',
          target
        )
        const result = await deps.ffmpeg.run(args)
        if (result.code !== 0) {
          const tail = result.stderr.trim().split(/\r?\n/).slice(-3).join(' ')
          deps.log(`[ffmpeg] 时间线合成失败 code=${result.code} ${tail}`)
          return { cancelled: false, message: `视频合成失败：${tail || `退出码 ${result.code}`}` }
        }
        return { cancelled: false, path: target }
      } finally {
        await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {})
      }
    }
    case 'media:transfer': {
      const { ids, mode, targetDir } = input as ParsedInput<'media:transfer'>
      let dir = targetDir?.trim()
      if (!dir) {
        const picked = await deps.pickDirectory()
        if (!picked) return { affected: 0, files: [], failed: [], cancelled: true }
        dir = picked
      }
      const result = await deps.data.files.transfer(ids, mode, dir)
      deps.notify('media:updated', { reason: mode })
      return result
    }
    case 'media:set-favorite': {
      const { id, favorite } = input as ParsedInput<'media:set-favorite'>
      await deps.data.media.setFavorite(id, favorite)
      return { updated: true as const }
    }
    case 'media:set-rating': {
      const { id, rating } = input as ParsedInput<'media:set-rating'>
      await deps.data.media.setRating(id, rating)
      return { updated: true as const }
    }
    case 'media:set-category': {
      const { id, categoryId } = input as ParsedInput<'media:set-category'>
      await deps.data.media.setCategory(id, categoryId)
      return { updated: true as const }
    }
    case 'media:set-account': {
      const { ids, accountUid } = input as ParsedInput<'media:set-account'>
      const affected = await deps.data.media.setAccount(ids, accountUid)
      deps.notify('media:updated', { reason: 'account' })
      return { affected }
    }
    case 'profiles:list':
      return { profiles: deps.data.profiles.list() }
    case 'profiles:upsert': {
      const { uid, nickname, level } = input as ParsedInput<'profiles:upsert'>
      await deps.data.profiles.upsert(uid, nickname, level)
      return { updated: true as const }
    }
    case 'profiles:remove': {
      const { uid } = input as ParsedInput<'profiles:remove'>
      await deps.data.profiles.remove(uid)
      return { removed: true as const }
    }
    case 'diagnostics:get':
      return {
        logsDir: path.join(app.getPath('userData'), 'logs'),
        crashDir: app.getPath('crashDumps'),
        userDataDir: app.getPath('userData')
      }
    case 'diagnostics:open': {
      const { target } = input as ParsedInput<'diagnostics:open'>
      const dir =
        target === 'logs'
          ? path.join(app.getPath('userData'), 'logs')
          : target === 'crashes'
            ? app.getPath('crashDumps')
            : app.getPath('userData')
      await shell.openPath(dir)
      return { opened: true as const }
    }
    case 'diagnostics:clear-crashes': {
      const dir = app.getPath('crashDumps')
      let cleared = 0
      try {
        const entries = await fsp.readdir(dir)
        for (const entry of entries) {
          await fsp.rm(path.join(dir, entry), { recursive: true, force: true })
          cleared += 1
        }
        await fsp.mkdir(dir, { recursive: true })
      } catch {
        // 目录不存在视为已清空
      }
      return { cleared }
    }
    case 'history:list': {
      const { limit } = input as ParsedInput<'history:list'>
      return { items: deps.data.history.list(limit) }
    }
    case 'history:undo': {
      const { id } = input as ParsedInput<'history:undo'>
      await deps.data.files.undo(id)
      deps.notify('media:updated', { reason: 'undo' })
      return { undone: true as const }
    }
    case 'media:trash': {
      const { ids } = input as ParsedInput<'media:trash'>
      const affected = await deps.data.media.trash(ids)
      deps.notify('media:updated', { reason: 'trash' })
      return { affected }
    }
    case 'media:restore': {
      const { ids } = input as ParsedInput<'media:restore'>
      const affected = await deps.data.media.restore(ids)
      deps.notify('media:updated', { reason: 'restore' })
      return { affected }
    }
    case 'media:permanent-delete': {
      const { ids, skipSystemTrash } = input as ParsedInput<'media:permanent-delete'>
      const result = await deps.data.lifecycle.permanentDelete(ids, { skipSystemTrash })
      deps.notify('media:updated', { reason: 'permanent-delete' })
      return result
    }
    case 'media:empty-trash': {
      const { skipSystemTrash } = input as ParsedInput<'media:empty-trash'>
      const result = await deps.data.lifecycle.emptyTrash({ skipSystemTrash })
      deps.notify('media:updated', { reason: 'permanent-delete' })
      return result
    }
    case 'import:list-roots':
      return {
        roots: deps.data.importRoots.list().map((root) => ({
          rootPath: root.rootPath,
          enabled: !root.disabled
        })),
        suggestedPath: await detectSuggestedImportPath()
      }
    case 'import:pick-directory':
      return { path: await deps.pickDirectory() }
    case 'import:add-root': {
      const { rootPath } = input as ParsedInput<'import:add-root'>
      const normalized = normalizeRootPath(rootPath)
      const added = await deps.data.importRoots.add(normalized)
      // 同一目录此前被移除过：按前缀把「因移除导入源而隐藏」的记录带回图库
      const restored = await deps.data.media.restoreByRootPath(normalized)
      deps.notify('media:updated', { reason: 'import-root' })
      return { added, restored }
    }
    case 'import:remove-root': {
      const { rootPath, purgeRecords } = input as ParsedInput<'import:remove-root'>
      const normalized = normalizeRootPath(rootPath)
      const softDeleted = purgeRecords ? await deps.data.media.softDeleteByRootPath(normalized) : 0
      const removed = await deps.data.importRoots.remove(normalized)
      deps.notify('media:updated', { reason: 'import-root' })
      return { removed, softDeleted }
    }
    case 'import:set-root-enabled': {
      const { rootPath, enabled } = input as ParsedInput<'import:set-root-enabled'>
      await deps.data.importRoots.setDisabled(normalizeRootPath(rootPath), !enabled)
      return { updated: true as const }
    }
    case 'paper:status': {
      const result = await deps.paper.status()
      await rememberPaperProfile(deps, result.profile)
      return result
    }
    case 'paper:login': {
      const result = await deps.paper.login()
      if (result.ok) await rememberPaperProfile(deps, result.profile)
      return result
    }
    case 'paper:logout':
      return deps.paper.logout()
    case 'map:overview': {
      const result = await deps.paper.overview((input as ParsedInput<'map:overview'>) ?? {})
      await rememberPaperProfile(deps, result.profile)
      return result
    }
    case 'map:sync':
      return deps.paper.sync()
    case 'app:get-info':
      return deps.appInfo
    case 'app:diagnostics':
      return deps.appDiagnostics()
    case 'settings:get':
      return readAppSettings(deps.data.settings)
    case 'settings:update': {
      const patch = input as ParsedInput<'settings:update'>
      for (const key of Object.keys(patch) as Array<keyof AppSettings>) {
        const value = patch[key]
        if (value !== undefined) {
          await deps.data.settings.set(settingsKey(key), value)
        }
      }
      if (patch.launchAtLogin !== undefined && app.isPackaged) {
        app.setLoginItemSettings({ openAtLogin: patch.launchAtLogin })
      }
      const updated = readAppSettings(deps.data.settings)
      deps.notify('settings:changed', updated)
      return updated
    }
    case 'update:get-config':
      return {
        sources: deps.updateSources.list(),
        currentId: deps.updateSources.currentId()
      }
    case 'update:set-source': {
      const { sourceId } = input as ParsedInput<'update:set-source'>
      await deps.updateSources.setCurrent(sourceId)
      return { updated: true as const }
    }
    case 'update:set-feed-url': {
      const { sourceId, feedUrl } = input as ParsedInput<'update:set-feed-url'>
      await deps.updateSources.setFeedUrl(sourceId, feedUrl)
      return { updated: true as const }
    }
    case 'update:check':
      return deps.updater.check()
    case 'update:install':
      return deps.updater.install()
    case 'categories:list':
      return deps.data.categories.list()
    case 'categories:create': {
      const category = input as ParsedInput<'categories:create'>
      return runCategoryAction(async () => ({
        id: await deps.data.categories.create(category)
      }))
    }
    case 'categories:update': {
      const { id, ...patch } = input as ParsedInput<'categories:update'>
      await runCategoryAction(() => deps.data.categories.update(id, patch))
      return { updated: true as const }
    }
    case 'categories:delete': {
      const { id } = input as ParsedInput<'categories:delete'>
      await deps.data.categories.delete(id)
      return { deleted: true as const }
    }
    case 'categories:reorder': {
      const { items } = input as ParsedInput<'categories:reorder'>
      await deps.data.categories.reorder(items)
      return { reordered: true as const }
    }
    case 'scanner:status':
      return deps.data.scanner.getStatus()
    case 'scanner:start': {
      const { incremental, roots } = input as ParsedInput<'scanner:start'>
      return deps.data.scanner.start({ incremental, roots })
    }
    case 'scanner:stop':
      return deps.data.scanner.stop()
    case 'scanner:detect-roots':
      return deps.data.scanner.detectRoots()
  }
}

async function runCategoryAction<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } catch (error) {
    if (error instanceof Error && /UNIQUE constraint failed: categories\.name/.test(error.message)) {
      throw new Error('分类名称已存在')
    }
    throw error
  }
}

/**
 * 统一契约通道：入参/出参均按契约表校验后才送达实现。
 * 校验失败或实现抛错时 invoke 端收到 rejected Promise。
 */
/** 叠纸账号登录后把 UID 与昵称补进游戏档案，弥补照片解析拿不到昵称的问题 */
async function rememberPaperProfile(deps: IpcDeps, profile: PaperProfile | null | undefined): Promise<void> {
  const uid = profile?.uid.trim()
  const nickname = profile?.nickname.trim()
  if (!uid || !nickname) return
  await deps.data.profiles.upsert(uid, nickname.slice(0, 32), profile?.level ?? null)
}

export function registerContractHandlers(deps: IpcDeps): void {
  ipcMain.handle(CONTRACT_CALL, async (_event, channel: unknown, input: unknown) => {
    if (typeof channel !== 'string' || !isKnownChannel(channel)) {
      throw new Error(`未知通道: ${String(channel)}`)
    }
    const contract = channels[channel]
    const parsedInput = contract.input.safeParse(input)
    if (!parsedInput.success) {
      throw new Error(`通道 ${channel} 入参非法: ${z.prettifyError(parsedInput.error)}`)
    }
    const result = await run(deps, channel, parsedInput.data)
    const parsedOutput = contract.output.safeParse(result)
    if (!parsedOutput.success) {
      deps.log(
        `[ipc] 通道 ${channel} 出参不符合契约: ${z.prettifyError(parsedOutput.error)}`
      )
      throw new Error(`通道 ${channel} 出参不符合契约`)
    }
    return parsedOutput.data
  })
}
