// @core-change: 后台插件管理器接入叠纸账号查询代理，供暖暖档案插件使用宿主令牌。
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { app, BrowserWindow, crashReporter, dialog, Menu, nativeImage, net, safeStorage, shell, Tray, type NativeImage } from 'electron'
import { CONTRACT_EVENT } from '../shared/contracts/events'
import type { PluginManifest } from '../shared/plugin-kernel/manifest'
import type { ScanComplete } from '../shared/contracts/domains/scanner'
import { MAX_INSTALL_PACKAGE_BYTES } from '../shared/contracts/domains/plugins'
import { AI_TASK_LABELS } from '../shared/contracts/domains/ai'
import { DatabaseManager, resolveDatabasePath } from './database/connection'
import { runLegacyImportOnStartup } from './database/legacy-import-runner'
import { CategoriesRepository } from './database/repositories/categories-repository'
import { MediaRepository } from './database/repositories/media-repository'
import { DatabaseWorkerBridge } from './database/worker/database-worker-bridge'
import { ImportRootRepository } from './database/repositories/import-root-repository'
import { SettingsRepository } from './database/repositories/settings-repository'
import { ProfileRepository } from './database/repositories/profile-repository'
import { HistoryRepository } from './database/repositories/history-repository'
import { registerContractHandlers, type DataServices, type PluginServices } from './ipc'
import { TaskCenter } from './tasks/task-center'
import { AiApprovalStore } from './ai/approvals'
import { AiModelManager } from './ai/model-manager'
import { AiService, UtilityAiWorkerRunner } from './ai/ai-service'
import { MediaLifecycleService } from './media/media-lifecycle'
import { MediaMetadataService } from './media/metadata-service'
import { MediaFileService } from './media/file-operations'
import { registerMediaProtocol, registerMediaSchemePrivileges } from './media/protocol'
import { registerPluginProtocol, registerPluginSchemePrivileges } from './plugins/asset-protocol'
import { MediaDimensionBackfill } from './media/dimension-backfill'
import { ThumbnailService } from './media/thumbnail-service'
import { BUILTIN_BACKGROUND_SOURCES, BUILTIN_PLUGINS } from './plugins/builtin'
import { createDialogTimeoutResolver } from './plugins/dialogs'
import { ExternalPluginStore } from './plugins/external-store'
import { seedDevPlugins } from './plugins/dev-seed'
import { HealthMonitor, type HealthDecision, type HealthTarget } from './plugins/health'
import { PluginFilesService } from './plugins/background/files-service'
import { PluginLibraryImportService } from './plugins/background/library-import-service'
import { PluginLibraryService } from './plugins/background/library-service'
import { PluginMediaService } from './plugins/background/media-service'
import { PluginBackgroundManager } from './plugins/background/manager'
import { effectiveBackgroundMode } from './plugins/background/protocol'
import { PluginHost } from './plugins/host'
import { assertPluginUpgrade, inspectPluginZip, installFromZip, readPluginEntry, uninstallPlugin } from './plugins/installer'
import { BrowserDiscoveryServer } from './plugins/browser-discovery-server'
import { BrowserServiceRegistry } from './plugins/browser-services'
import { SystemDiagnosticsService } from './diagnostics/system-diagnostics'
import { runWithForegroundWindow } from './system/window-focus'
import { FfmpegService } from './tools/ffmpeg'
import { PaperService } from './nuanpaper/paper-service'
import { configuredMarketplaceKeys, PluginAuthorKeyStore } from './plugins/signature'
import { PluginNetworkService } from './plugins/network'
import { NetworkApprovalStore, CORE_NETWORK_ALLOWLIST } from './plugins/network-store'
import { ListenApprovalStore } from './plugins/listen-store'
import { PluginStorageStore } from './plugins/plugin-storage'
import { PluginStateStore } from './plugins/registry-store'
import { PluginSecretStore } from './plugins/secrets'
import { PluginIdentityService } from './plugins/identity'
import { PluginWsClientService } from './plugins/ws-client'
import { NetworkProbeService } from './plugins/probe/probe-service'
import { P2pBudgetService } from './plugins/p2p-budget'
import { ScannerManager } from './scanner/scanner-manager'
import { TelemetryReporter } from './telemetry/reporter'
import { APP_LAUNCH_EVENT, observeTelemetry, startDailyActiveRollover } from './telemetry/observer'
import { resolveTelemetryEndpoint } from './telemetry/endpoint'
import { createAppLogger } from './logging/logger'
import { UpdateSourceRegistry } from './update/update-sources'
import { addFirewallRule, getFirewallStatus } from './sync/firewall'
import { listLanAddresses } from './sync/lan-addresses'
import { BrowserTlsIdentityService } from './sync/browser-tls-identity'
import { TlsIdentityService } from './sync/tls-identity'
import { Updater } from './update/updater'
import { loadAppIcon, resolveAppIconCandidates } from './app-icon'

const SMOKE = process.env.MSM_SMOKE === '1'
const UI_READY_TIMEOUT_MS = 20_000
const DIALOG_TIMEOUT_MS = 30_000
const BUILTIN_NAMES = new Set(BUILTIN_PLUGINS.map((manifest) => manifest.name))
const STUN_ENDPOINTS = (process.env.MSM_STUN_SERVERS ?? 'stun.miwifi.com:3478,stun.chat.bilibili.com:3478,stun.hitv.com:3478,stun.cloudflare.com:3478')
  .split(',')
  .map((item) => item.trim())
  .filter(Boolean)
  .map((item) => {
    const [host, port] = item.split(':')
    return { host: host!, port: Number(port ?? 3478) }
  })

registerMediaSchemePrivileges()
registerPluginSchemePrivileges()

// 任务栏分组/图标身份：与安装器快捷方式使用同一 AppUserModelID
if (process.platform === 'win32') {
  app.setAppUserModelId('com.qianlu.meow-star-map')
}

// Chromium 平滑滚轮只对 Chrome 品牌构建默认开启，Electron 需要显式打开；
// 否则滚轮一格就是一次瞬移，滚动观感像低帧率
app.commandLine.appendSwitch('enable-smooth-scrolling')

// 未打包运行（dev/冒烟）与正式安装版隔离 userData：
// 已安装旧版的 userData 同名（%APPDATA%/meow-star-map），调试不得写入其目录
if (!app.isPackaged) {
  app.setPath('userData', path.join(app.getPath('appData'), 'meow-star-map-dev'))
}
// 自动化冒烟/测试隔离：仅未打包实例生效，显式指定独立 userData，避免碰真实 dev 数据
if (!app.isPackaged && process.env.MSM_USER_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.MSM_USER_DATA_DIR))
}

// 标准日志：控制台 + {userData}/logs/main.log（JSON Lines），字段固定便于检索
const logger = createAppLogger(app.getPath('userData'), {
  minLevel: SMOKE ? 'debug' : 'info'
})

// 崩溃转储只留在本机，诊断页提供打开/清空；不上传
crashReporter.start({ productName: '喵星图', companyName: 'QianLu', uploadToServer: false, compress: true })

let mainWindow: BrowserWindow | null = null
let telemetryReporter: TelemetryReporter | null = null
let stopTelemetryRollover: (() => void) | null = null
let quitting = false
let serviceTray: Tray | null = null
let backgroundServiceActive: () => boolean = () => false

function log(message: string): void {
  logger.info('ipc', message)
  if (SMOKE && message.includes('ui-ready received')) {
    logger.info('app', '冒烟收到 ui-ready，准备退出')
    setTimeout(() => app.exit(0), 500)
  }
}

let cachedWindowIcon: { image: NativeImage } | null | undefined

function resolveWindowIcon(): NativeImage | null {
  if (cachedWindowIcon !== undefined) return cachedWindowIcon?.image ?? null
  const runtime = {
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    mainDir: __dirname
  }
  const loaded = loadAppIcon(runtime, (candidate) => nativeImage.createFromPath(candidate))
  if (!loaded) {
    cachedWindowIcon = null
    logger.warn('app', '未找到可用的窗口图标，将使用默认图标', {
      candidates: resolveAppIconCandidates(runtime)
    })
    return null
  }
  cachedWindowIcon = { image: loaded.image }
  return loaded.image
}

function applyWindowIcon(win: BrowserWindow, icon: NativeImage, label: string): void {
  if (process.platform === 'darwin') return
  try {
    win.setIcon(icon)
  } catch (error) {
    logger.warn('app', `${label}设置窗口图标失败`, { error: String(error) })
  }
}

/** 主窗口通过 window.open 打开的插件独立窗口；用于再次点击入口时置顶 */
const mainWindowPopups = new Set<BrowserWindow>()

function createWindow(): BrowserWindow {
  const windowIcon = resolveWindowIcon()
  const win = new BrowserWindow({
    ...(windowIcon ? { icon: windowIcon } : {}),
    width: 1200,
    height: 800,
    minWidth: 1200,
    minHeight: 800,
    // 顶部完全自绘：去掉系统边框与系统标题栏，窗控走 window:* 契约
    frame: false,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#f5f5f5',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  if (windowIcon) applyWindowIcon(win, windowIcon, '主窗口')
  // 托盘驻留时渲染层仍承载插件 P2P 与协议定时器；仅在存在 service 后台插件时关闭隐藏节流。
  if (backgroundServiceActive()) win.webContents.setBackgroundThrottling(false)

  win.on('ready-to-show', () => win.show())
  const notifyResized = (): void => {
    const [width, height] = win.getContentSize()
    win.webContents.send(CONTRACT_EVENT, 'window:resized', { width, height })
  }
  win.on('resized', notifyResized)
  // 无边框窗口拖动缩放时 resized 不一定触发；WM_EXITSIZEMOVE 在松开鼠标结束缩放时必发
  if (process.platform === 'win32') win.hookWindowMessage(0x0232, notifyResized)
  win.on('maximize', () => {
    win.webContents.send(CONTRACT_EVENT, 'window:state', { maximized: true })
  })
  win.on('unmaximize', () => {
    win.webContents.send(CONTRACT_EVENT, 'window:state', { maximized: false })
  })
  win.on('enter-full-screen', () => {
    win.webContents.send(CONTRACT_EVENT, 'window:fullscreen', { fullscreen: true })
  })
  win.on('leave-full-screen', () => {
    win.webContents.send(CONTRACT_EVENT, 'window:fullscreen', { fullscreen: false })
  })
  // 全屏下的 ESC 由主进程退出，渲染层据广播结束幻灯片，避免浏览器吞掉首次 ESC
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape' && win.isFullScreen()) {
      event.preventDefault()
      win.setFullScreen(false)
    }
  })
  win.on('close', (event) => {
    if (quitting || !backgroundServiceActive()) return
    event.preventDefault()
    win.hide()
  })
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  win.webContents.on('console-message', (event) => {
    if (SMOKE) logger.debug('renderer', String(event.message))
  })
  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    logger.warn('renderer', '页面加载失败', { code, description, url })
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    logger.error('renderer', '渲染进程退出', { reason: details.reason })
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    // 插件把工具 UI 渲染到独立窗口（about:blank + opener 侧 React portal）：
    // 只允许空白页，其余链接仍交给系统浏览器。
    if (url === 'about:blank') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1440,
          height: 900,
          minWidth: 960,
          minHeight: 640,
          autoHideMenuBar: true,
          backgroundColor: '#17121f',
          ...(windowIcon ? { icon: windowIcon } : {})
        }
      }
    }
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('did-create-window', (child) => {
    if (windowIcon) applyWindowIcon(child, windowIcon, '插件窗口')
    mainWindowPopups.add(child)
    child.on('closed', () => mainWindowPopups.delete(child))
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  return win
}

// 打包态单实例：重复启动只聚焦已有窗口；开发态可用 MSM_ALLOW_MULTI_INSTANCE=1 多开调试
const primaryInstance =
  (!app.isPackaged && process.env.MSM_ALLOW_MULTI_INSTANCE === '1') ||
  app.requestSingleInstanceLock()
if (!primaryInstance) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = mainWindow
    if (!win) return
    if (win.isMinimized()) win.restore()
    if (!win.isVisible()) win.show()
    win.focus()
  })
}

if (primaryInstance) app.whenReady().then(async () => {
  const database = new DatabaseManager(resolveDatabasePath(app.getPath('userData')), (message) =>
    logger.info('database', message)
  )
  try {
    await database.open()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logger.error('database', '数据库初始化失败', { error: message })
    dialog.showErrorBox('数据库初始化失败', message)
    app.quit()
    return
  }

  // 旧版 A 代（wxnn-photo-manager）数据自动合并：只在打包态或显式开启时执行，
  // 失败只记日志不阻塞启动；源库快照、目标库备份与幂等标记都在 runner 内处理
  runLegacyImportOnStartup({
    appDataPath: app.getPath('appData'),
    userDataPath: app.getPath('userData'),
    db: database.db,
    enabled: app.isPackaged || process.env.MSM_LEGACY_IMPORT === '1',
    log: (message) => logger.info('legacy', message)
  })

  const writeBridge = new DatabaseWorkerBridge(
    path.join(__dirname, 'database-worker.js'),
    database.dbPath,
    (message) => logger.debug('database', message)
  )
  const thumbnails = new ThumbnailService(path.join(app.getPath('userData'), 'thumbnails'), (message) =>
    logger.debug('media', message)
  )
  registerMediaProtocol({
    db: database.db,
    thumbnails,
    log: (message) => logger.warn('media', message)
  })

  const importRoots = new ImportRootRepository(database.db, writeBridge)
  const scanner = new ScannerManager(
    database.db,
    writeBridge,
    path.join(__dirname, 'scan-worker.js'),
    (message) => logger.info('scanner', message),
    () => importRoots.listActivePaths()
  )
  const broadcast = (event: string, payload: unknown): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(CONTRACT_EVENT, event, payload)
    }
  }
  let runAfterScanTasks: ((result: ScanComplete) => void) | null = null
  scanner.on('progress', (status) => broadcast('scanner:progress', status))
  scanner.on('complete', (result) => {
    broadcast('scanner:complete', result)
    broadcast('media:updated', { reason: 'scan' })
    if (result.success) runAfterScanTasks?.(result)
  })

  const media = new MediaRepository(database.db, writeBridge)
  const lifecycle = new MediaLifecycleService({
    media,
    trashToSystem: (filePath) => shell.trashItem(filePath),
    purgeThumbnail: (filePath) => thumbnails.purge(filePath),
    log: (message) => logger.info('media', message)
  })
  const settings = new SettingsRepository(database.db, writeBridge)
  const history = new HistoryRepository(database.db, writeBridge)
  if (app.isPackaged) {
    app.setLoginItemSettings({
      openAtLogin: settings.get<boolean>('startup.launchAtLogin', false)
    })
  }
  const data: DataServices = {
    media,
    metadata: new MediaMetadataService(),
    files: new MediaFileService({
      media,
      history,
      showInFolder: (filePath) => shell.showItemInFolder(filePath),
      log
    }),
    settings,
    profiles: new ProfileRepository(database.db, writeBridge),
    history,
    categories: new CategoriesRepository(database.db, writeBridge),
    scanner,
    lifecycle,
    importRoots
  }

  const dimensionBackfill = new MediaDimensionBackfill(database.db, writeBridge, {
    log: (message) => logger.info('media', message)
  })
  if (!SMOKE) {
    setTimeout(() => {
      void dimensionBackfill
        .run()
        .then((result) => logger.info('media', '图片宽高回填完成', result))
        .catch((error: unknown) =>
          logger.warn('media', '图片宽高回填失败', { error: String(error) })
        )
    }, 6000)
  }

  let shuttingDown = false
  app.on('before-quit', (event) => {
    quitting = true
    if (shuttingDown) return
    shuttingDown = true
    event.preventDefault()
    void (async () => {
      serviceTray?.destroy()
      serviceTray = null
      // 退出前给上报队列一个排空窗口（best-effort，失败也继续退出）
      stopTelemetryRollover?.()
      stopTelemetryRollover = null
      dimensionBackfill.dispose()
      await telemetryReporter?.whenIdle().catch(() => {})
      background.dispose()
      pluginWs.dispose()
      aiServiceRef?.dispose()
      paperServiceRef?.dispose()
      await scanner.dispose().catch(() => {})
      await writeBridge.dispose().catch(() => {})
      database.close()
      app.exit(0)
    })()
  })

  const stateStore = new PluginStateStore(
    path.join(app.getPath('userData'), 'plugins-state.json')
  )
  const externalStore = new ExternalPluginStore(path.join(app.getPath('userData'), 'plugins'))
  const pluginFiles = new PluginFilesService(path.join(app.getPath('userData'), 'plugin-files'))
  if (!app.isPackaged) {
    seedDevPlugins(
      path.join(app.getAppPath(), 'plugins'),
      externalStore,
      (message) => logger.info('plugins', message),
      BUILTIN_NAMES
    )
  }
  registerPluginProtocol({
    rootDir: externalStore.rootDir,
    hasPlugin: (name) => Boolean(externalStore.get(name)),
    resolvePluginFile: (name, relative) => pluginFiles.resolvePath(name, relative),
    log: (message) => logger.warn('plugins', message)
  })
  const authorKeys = new PluginAuthorKeyStore(
    path.join(app.getPath('userData'), 'plugins', 'author-keys.json')
  )
  const marketplaceKeys = configuredMarketplaceKeys()
  const host = new PluginHost(
    stateStore,
    {
      appVersion: app.getVersion(),
      onCoreUiRollback: (reason) => {
        logger.warn('plugins', '默认 UI 已回滚', { reason })
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.reload()
      },
      onWarn: (message) => logger.warn('plugins', message)
    },
    externalStore
  )

  /** 内置插件清单优先：同名的第三方注册记录（旧版安装的解码器）被忽略 */
  const resolveManifest = (name: string): PluginManifest | undefined =>
    BUILTIN_PLUGINS.find((manifest) => manifest.name === name) ?? externalStore.get(name)
  const builtinRuntimeDir = (name: string): string | null => {
    const source = BUILTIN_BACKGROUND_SOURCES[name]
    if (!source) return null
    return app.isPackaged
      ? path.join(process.resourcesPath, 'builtin-plugins', name)
      : path.join(app.getAppPath(), source)
  }
  const resolveEntry = (name: string, entry: string): string => {
    if (!BUILTIN_NAMES.has(name)) {
      return path.join(externalStore.pluginDir(name), ...entry.split('/'))
    }
    const dir = builtinRuntimeDir(name) ?? ''
    const direct = path.join(dir, ...entry.split('/'))
    // dev 源工程入口在 dist/ 下，打包副本由 build-builtin.mjs 平铺到插件根目录
    return fs.existsSync(direct) ? direct : path.join(dir, 'dist', path.basename(entry))
  }

  const pluginStorage = new PluginStorageStore(
    path.join(app.getPath('userData'), 'plugins', 'storage.json')
  )
  const tlsIdentity = new TlsIdentityService(path.join(app.getPath('userData'), 'sync'), (message) =>
    logger.info('sync', message)
  )
  const canEncryptSecrets = safeStorage.isEncryptionAvailable()
  if (!canEncryptSecrets) logger.warn('browser-tls', 'safeStorage 不可用，本地 CA 私钥将按文件权限保存')
  const browserTls = new BrowserTlsIdentityService(
    path.join(app.getPath('userData'), 'browser-tls'),
    {
      log: (message) => logger.info('browser-tls', message),
      ...(canEncryptSecrets
        ? {
            encrypt: (value: string) => safeStorage.encryptString(value).toString('base64'),
            decrypt: (value: string) =>
              safeStorage.decryptString(Buffer.from(value, 'base64'))
          }
        : {})
    }
  )
  const systemDiagnostics = new SystemDiagnosticsService()
  const ffmpeg = new FfmpegService(path.join(app.getPath('userData'), 'tools', 'ffmpeg'), (message) =>
    logger.info('ffmpeg', message)
  )
  const browserServices = new BrowserServiceRegistry()
  const browserDiscovery = new BrowserDiscoveryServer({
    registry: browserServices,
    tls: browserTls,
    log: (message) => logger.info('browser-discovery', message)
  })
  browserServices.onChange(() => {
    void browserDiscovery.sync()
  })
  const listenApprovals = new ListenApprovalStore(
    path.join(app.getPath('userData'), 'plugins', 'listen-approvals.json')
  )
  const aiApprovals = new AiApprovalStore(path.join(app.getPath('userData'), 'ai', 'approvals.json'))
  const browserListenApprovals = new ListenApprovalStore(
    path.join(app.getPath('userData'), 'plugins', 'browser-listen-approvals.json')
  )
  const p2pApprovals = new ListenApprovalStore(
    path.join(app.getPath('userData'), 'plugins', 'p2p-approvals.json')
  )
  const p2pBudget = new P2pBudgetService(
    path.join(app.getPath('userData'), 'plugins', 'p2p-budget.json')
  )
  const pluginIdentity = new PluginIdentityService(
    path.join(app.getPath('userData'), 'plugins', 'identities')
  )
  const iceServers = STUN_ENDPOINTS.map((endpoint) => ({
    urls: `stun:${endpoint.host}:${endpoint.port}`
  }))
  const pluginProbe = new NetworkProbeService({
    endpoints: STUN_ENDPOINTS,
    getBudget: () => p2pBudget.state()
  })
  const networkApprovals = new NetworkApprovalStore(
    path.join(app.getPath('userData'), 'plugins', 'network-approvals.json')
  )
  let backgroundRef: PluginBackgroundManager | null = null
  let aiServiceRef: AiService | null = null
  let paperServiceRef: PaperService | null = null
  const pluginWs = new PluginWsClientService({
    allowInsecureLocalhost: !app.isPackaged,
    isApprovedHost: (plugin, host) =>
      CORE_NETWORK_ALLOWLIST.has(host) || networkApprovals.get(plugin).approvedHosts.includes(host),
    onEvent: (event) => {
      const plugin = event.plugin
      if (event.type === 'open') {
        backgroundRef?.sendToPlugin(plugin, {
          type: 'ws-event',
          plugin,
          event: { connectionId: event.id, event: 'open', reconnected: event.reconnected }
        })
      } else if (event.type === 'message') {
        backgroundRef?.sendToPlugin(plugin, {
          type: 'ws-event',
          plugin,
          event: { connectionId: event.id, event: 'message', data: event.data }
        })
      } else if (event.type === 'close') {
        backgroundRef?.sendToPlugin(plugin, {
          type: 'ws-event',
          plugin,
          event: {
            connectionId: event.id,
            event: 'close',
            code: event.code,
            reason: event.reason,
            willRetry: event.willRetry
          }
        })
      } else {
        backgroundRef?.sendToPlugin(plugin, {
          type: 'ws-event',
          plugin,
          event: { connectionId: event.id, event: 'error', message: event.message }
        })
      }
    },
    log: (message) => logger.info('plugins', message)
  })
  const isMediaPathStmt = database.db.prepare<{ ok: number }>(
    'SELECT 1 AS ok FROM media_files WHERE file_path = ? LIMIT 1'
  )
  const pluginLibrary = new PluginLibraryService(database.db)
  const pluginLibraryImport = new PluginLibraryImportService({
    db: database.db,
    writer: writeBridge,
    files: pluginFiles,
    library: pluginLibrary,
    importDir: path.join(app.getPath('userData'), 'library-import'),
    onChanged: (reason) => broadcast('media:updated', { reason }),
    log: (message) => logger.info('plugins', message)
  })
  const pluginMedia = new PluginMediaService({
    library: pluginLibrary,
    media,
    files: data.files,
    lifecycle,
    thumbnails,
    onChanged: (reason) => broadcast('media:updated', { reason })
  })
  const background = new PluginBackgroundManager({
    workerPath: path.join(__dirname, 'plugin-runtime-host.js'),
    storage: pluginStorage,
    tls: tlsIdentity,
    browserTls,
    browserServices,
    mediaService: pluginMedia,
    libraryImport: pluginLibraryImport,
    files: pluginFiles,
    identity: pluginIdentity,
    ws: pluginWs,
    probe: pluginProbe,
    paper: {
      notebook: async () => {
        if (!paperServiceRef) throw new Error('叠纸账号服务尚未就绪')
        return paperServiceRef.notebook()
      },
      suitList: async () => {
        if (!paperServiceRef) throw new Error('叠纸账号服务尚未就绪')
        return paperServiceRef.suitList()
      }
    },
    isMediaPath: (filePath) => Boolean(isMediaPathStmt.get(filePath)),
    getManifest: (name) => resolveManifest(name),
    resolveEntry,
    approveListen: async (name, version) => {
      const status = listenApprovals.status(name, version)
      if (status !== 'unknown') return status === 'approved'
      if (SMOKE) {
        listenApprovals.set(name, version, false)
        return false
      }
      const addresses = listLanAddresses().map((item) => item.address)
      const firewall = await getFirewallStatus()
      const canAddRule = process.platform === 'win32' && app.isPackaged && firewall === 'missing'
      const buttons = canAddRule ? ['允许并添加防火墙规则', '仅允许', '拒绝'] : ['允许', '拒绝']
      const cancelId = buttons.length - 1
      const firewallLine =
        firewall === 'present'
          ? '\nWindows 防火墙：已有放行规则'
          : firewall === 'missing'
            ? '\nWindows 防火墙：未找到放行规则'
            : ''
      const options = {
        type: 'question' as const,
        title: '插件网络监听',
        message: `插件 ${name} 请求在局域网开启监听服务`,
        detail: `允许后，同一局域网内的设备可以访问该插件提供的服务。\n请核对插件展示的证书指纹后再与设备配对。${firewallLine}\n\n当前局域网地址：${
          addresses.length > 0 ? addresses.join('、') : '未检测到'
        }`,
        buttons,
        defaultId: 1,
        cancelId
      }
      const { response } =
        mainWindow && !mainWindow.isDestroyed()
          ? await dialog.showMessageBox(mainWindow, options)
          : await dialog.showMessageBox(options)
      const approved = response !== cancelId
      if (approved && canAddRule && response === 0) {
        const added = await addFirewallRule(process.execPath)
        logger.info('sync', added ? '已添加 Windows 防火墙规则' : '添加 Windows 防火墙规则失败')
      }
      listenApprovals.set(name, version, approved)
      logger.info('plugins', approved ? '已授权局域网监听' : '已拒绝局域网监听', {
        name,
        version
      })
      return approved
    },
    approveBrowserListen: async (name, version) => {
      const status = browserListenApprovals.status(name, version)
      if (status !== 'unknown') return status === 'approved'
      if (SMOKE) {
        browserListenApprovals.set(name, version, false)
        return false
      }
      const options = {
        type: 'question' as const,
        title: '浏览器本地服务',
        message: `插件 ${name} 请求开放浏览器访问`,
        detail:
          '允许后，宿主会将「MeowStarMap 本地 CA」加入当前用户的受信任根证书，仅用于 localhost / 127.0.0.1 的本地 HTTPS。\n' +
          '浏览器随后可直接访问该插件提供的本机服务；根证书私钥只保存在本机，不会上传。\n\n' +
          '系统可能弹出证书安装确认；浏览器需要重启后才能识别新证书。',
        buttons: ['允许', '拒绝'],
        defaultId: 1,
        cancelId: 1
      }
      const { response } =
        mainWindow && !mainWindow.isDestroyed()
          ? await dialog.showMessageBox(mainWindow, options)
          : await dialog.showMessageBox(options)
      if (response !== 0) {
        browserListenApprovals.set(name, version, false)
        logger.info('plugins', '已拒绝浏览器本地服务', { name, version })
        return false
      }
      try {
        await browserTls.ensure()
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logger.error('browser-tls', `浏览器证书初始化失败：${message}`, { name })
        if (mainWindow && !mainWindow.isDestroyed()) {
          await dialog.showMessageBox(mainWindow, {
            type: 'error',
            title: '浏览器证书安装失败',
            message,
            buttons: ['知道了']
          })
        }
        return false
      }
      browserListenApprovals.set(name, version, true)
      logger.info('plugins', '已授权浏览器本地服务', { name, version })
      return true
    },
    onTask: (task) => broadcast('plugins:task', task),
    onNotice: (notice) => broadcast('plugins:notice', notice),
    onPluginEvent: (event) => broadcast('plugins:event', event),
    log: (message) => logger.info('plugins', message)
  })
  backgroundRef = background
  const taskCenter = new TaskCenter({
    background,
    scanner,
    broadcast: (event, task) => broadcast(event, task)
  })
  scanner.on('progress', (status) => taskCenter.onScannerProgress(status))
  scanner.on('complete', (result) => taskCenter.onScannerComplete(result))
  const aiModels = new AiModelManager(
    path.join(app.getPath('userData'), 'ai', 'models'),
    path.join(app.getPath('userData'), 'ai', 'state.json'),
    (url, init) => net.fetch(url, init),
    (event) => broadcast('ai:model-progress', event),
    (message) => logger.info('ai', message)
  )
  const aiService = new AiService({
    models: aiModels,
    approvals: aiApprovals,
    getManifest: (name) => resolveManifest(name),
    isPluginEnabled: (name) => host.get(name)?.enabled === true,
    confirmApproval: async ({ plugin, version, label, tasks }) => {
      if (SMOKE) return false
      const options = {
        type: 'question' as const,
        title: '本机 AI 授权',
        message: `插件「${plugin}」请求使用本机 AI`,
        detail: [
          `插件：${plugin}${label && label !== plugin ? `\n说明：${label}` : ''}`,
          `请求能力：${tasks.map((task) => AI_TASK_LABELS[task]).join('、')}`,
          '',
          '模型由喵星图统一下载与运行，插件只能提交图片数据并接收处理结果，无法读取模型文件或直接调用推理引擎。',
          '可在「设置 → AI 模型」中下载或切换模型，也可以在「设置 → 插件管理」撤回授权。'
        ].join('\n'),
        buttons: ['允许', '拒绝'],
        defaultId: 1,
        cancelId: 1
      }
      const { response } =
        mainWindow && !mainWindow.isDestroyed()
          ? await dialog.showMessageBox(mainWindow, options)
          : await dialog.showMessageBox(options)
      logger.info('ai', response === 0 ? '用户已授权插件使用本机 AI' : '用户已拒绝插件使用本机 AI', {
        plugin,
        version,
        tasks
      })
      return response === 0
    },
    confirmDownload: async ({ plugin, model }) => {
      if (SMOKE) return false
      const sizeMb = (model.sizeBytes / (1024 * 1024)).toFixed(
        model.sizeBytes >= 100 * 1024 * 1024 ? 0 : 1
      )
      const options = {
        type: 'question' as const,
        title: '下载本机 AI 模型',
        message: `插件 ${plugin} 需要使用「${model.name}」`,
        detail: [
          model.description,
          `下载大小：约 ${sizeMb} MB · 许可证：${model.license}`,
          '模型仅保存在本机，下载完成后会校验 SHA-256。',
          '也可以稍后在「设置 → AI 模型」中手动下载或切换其他模型。'
        ].join('\n'),
        buttons: ['下载并继续', '取消'],
        defaultId: 1,
        cancelId: 1
      }
      const { response } =
        mainWindow && !mainWindow.isDestroyed()
          ? await dialog.showMessageBox(mainWindow, options)
          : await dialog.showMessageBox(options)
      return response === 0
    },
    runner: new UtilityAiWorkerRunner(path.join(__dirname, 'ai-worker.js'), (message) =>
      logger.info('ai', message)
    ),
    runtimeDir: app.isPackaged
      ? path.join(process.resourcesPath, 'ai', 'runtime')
      : path.join(app.getAppPath(), 'resources', 'ai', 'runtime'),
    log: (message) => logger.info('ai', message)
  })
  aiServiceRef = aiService
  const afterScanRunning = new Set<string>()
  runAfterScanTasks = (result) => {
    for (const info of host.list()) {
      if (!info.enabled) continue
      const handler = resolveManifest(info.name)?.background?.afterScan
      if (!handler || afterScanRunning.has(info.name)) continue
      afterScanRunning.add(info.name)
      void background
        .callHandler(
          info.name,
          handler,
          { success: result.success, found: result.found, saved: result.saved },
          { timeoutMs: 2 * 60 * 60_000 }
        )
        .then(() => logger.info('plugins', `[after-scan] ${info.name}:${handler} 完成`))
        .catch((error: unknown) =>
          logger.warn('plugins', `[after-scan] ${info.name}:${handler} 失败`, {
            error: String(error)
          })
        )
        .finally(() => afterScanRunning.delete(info.name))
    }
  }

  const network = new PluginNetworkService({
    approvals: networkApprovals,
    secrets: new PluginSecretStore(path.join(app.getPath('userData'), 'plugins', 'secrets.json')),
    source: {
      getManifest: (name) =>
        externalStore.get(name) ?? BUILTIN_PLUGINS.find((manifest) => manifest.name === name),
      isEnabled: (name) => host.get(name)?.enabled ?? false
    },
    log: (message, data) => logger.info('plugins', message, data)
  })

  for (const info of host.list()) {
    if (!info.enabled || (info.type !== 'hybrid' && info.type !== 'main-process')) continue
    const manifest = resolveManifest(info.name)
    if (manifest) background.start(manifest)
  }

  const hasServiceBackground = (): boolean =>
    host.list().some((info) => {
      if (!info.enabled || (info.type !== 'hybrid' && info.type !== 'main-process')) return false
      return resolveManifest(info.name)?.background?.mode === 'service'
    })
  const showMainWindow = (): void => {
    if (!mainWindow) mainWindow = createWindow()
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  }
  const refreshServiceTray = (): void => {
    const serviceActive = hasServiceBackground()
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.setBackgroundThrottling(!serviceActive)
    }
    if (!serviceActive) {
      serviceTray?.destroy()
      serviceTray = null
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) mainWindow.show()
      return
    }
    if (serviceTray) return
    const icon = resolveWindowIcon()
    if (!icon) {
      logger.warn('app', '后台服务运行中，但未找到可用的托盘图标')
      return
    }
    try {
      serviceTray = new Tray(icon)
      serviceTray.setToolTip('喵星图 · 局域网服务运行中')
      serviceTray.setContextMenu(
        Menu.buildFromTemplate([
          { label: '显示主窗口', click: showMainWindow },
          { type: 'separator' },
          {
            label: '退出',
            click: () => {
              quitting = true
              app.quit()
            }
          }
        ])
      )
      serviceTray.on('click', showMainWindow)
    } catch (error) {
      serviceTray = null
      logger.warn('app', '创建托盘失败', { error: String(error) })
    }
  }
  backgroundServiceActive = hasServiceBackground
  refreshServiceTray()

  const updateSources = new UpdateSourceRegistry(settings, host)

  const updater = new Updater({
    currentVersion: app.getVersion(),
    sourceId: () => updateSources.currentId(),
    pluginFeedUrl: (sourceId) => updateSources.feedUrlOf(sourceId),
    tempDir: app.getPath('temp'),
    launch: (installerPath) => {
      spawn(installerPath, [], { detached: true, stdio: 'ignore' }).unref()
    },
    quit: () => app.quit(),
    log: (message) => logger.info('update', message)
  })

  let pluginInstallBusy = false

  const plugins: PluginServices = {
    async install() {
      const options = {
        title: '安装插件',
        filters: [{ name: '插件包', extensions: ['zip'] }],
        properties: ['openFile' as const]
      }
      const picked = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options)
      const zipPath = picked.filePaths[0]
      if (picked.canceled || !zipPath) {
        return { status: 'cancelled' }
      }
      const { manifest, existing } = inspectPluginZip(zipPath, externalStore, BUILTIN_NAMES)
      assertPluginUpgrade(manifest, existing)
      if (existing) {
        const confirm = {
          type: 'question' as const,
          title: '更新插件',
          message: `${manifest.description ?? manifest.name} ${manifest.version}`,
          detail: [
            `插件：${manifest.name}`,
            `版本：${existing.version} → ${manifest.version}`,
            `类型：${manifest.type}`,
            `作者：${manifest.author ?? '未声明'}`,
            '更新会保留现有设置、启用状态与插件数据。',
            '安装前会校验作者签名与市场签名。'
          ].join('\n'),
          buttons: ['安装', '取消'],
          defaultId: 1,
          cancelId: 1
        }
        const { response } = mainWindow
          ? await dialog.showMessageBox(mainWindow, confirm)
          : await dialog.showMessageBox(confirm)
        if (response !== 0) return { status: 'cancelled' }
      }
      const restartOnFailure =
        existing &&
        (existing.type === 'hybrid' || existing.type === 'main-process') &&
        background.isRunning(existing.name)
      if (restartOnFailure) background.stop(existing.name)
      try {
        installFromZip(zipPath, externalStore, {
          reservedNames: BUILTIN_NAMES,
          signature: { authorKeys, marketplaceKeys },
          allowReplace: Boolean(existing)
        })
      } catch (error) {
        if (restartOnFailure && existing) background.start(existing)
        throw error
      }
      host.refreshExternal()
      const info = host.get(manifest.name)
      if (!info) throw new Error(`安装后未找到插件：${manifest.name}`)
      if (info.enabled && (info.type === 'hybrid' || info.type === 'main-process')) {
        background.start(manifest)
      }
      refreshServiceTray()
      const pending = network.pendingHosts(manifest)
      if (pending.length > 0 && mainWindow && !SMOKE) {
        const { response } = await dialog.showMessageBox(mainWindow, {
          type: 'question',
          title: '插件网络权限',
          message: `插件 ${manifest.name} 请求访问以下网络地址`,
          detail: `${pending.join('\n')}\n\n允许后插件才能向这些域名发起请求；未列出的域名仍会被拒绝。`,
          buttons: ['允许', '暂不允许'],
          defaultId: 1,
          cancelId: 1
        })
        if (response === 0) network.approveHosts(manifest.name, pending)
      }
      logger.info('plugins', existing ? '插件已更新' : '插件已安装', {
        name: manifest.name,
        version: manifest.version
      })
      return { status: 'installed', plugin: info }
    },
    async installPackage(packageBase64) {
      if (pluginInstallBusy) throw new Error('已有插件安装任务正在进行')
      pluginInstallBusy = true
      let tempPath: string | undefined
      try {
        const raw = Buffer.from(packageBase64, 'base64')
        if (raw.byteLength === 0 || raw.byteLength > MAX_INSTALL_PACKAGE_BYTES) {
          throw new Error('插件包大小不合法')
        }
        tempPath = path.join(app.getPath('temp'), `msm-plugin-${randomUUID()}.zip`)
        fs.writeFileSync(tempPath, raw)
        const { manifest, existing } = inspectPluginZip(tempPath, externalStore, BUILTIN_NAMES)
        if (SMOKE) return { status: 'cancelled' }
        assertPluginUpgrade(manifest, existing)
        const options = {
          type: 'question' as const,
          title: existing ? '更新插件' : '安装插件',
          message: `${manifest.description ?? manifest.name} ${manifest.version}`,
          detail: [
            `插件：${manifest.name}`,
            `版本：${existing ? `${existing.version} → ${manifest.version}` : manifest.version}`,
            `类型：${manifest.type}`,
            `作者：${manifest.author ?? '未声明'}`,
            existing ? '更新会保留现有设置、启用状态与插件数据。' : '',
            '安装前会校验作者签名与市场签名。'
          ]
            .filter(Boolean)
            .join('\n'),
          buttons: ['安装', '取消'],
          defaultId: 1,
          cancelId: 1
        }
        const { response } = mainWindow
          ? await dialog.showMessageBox(mainWindow, options)
          : await dialog.showMessageBox(options)
        if (response !== 0) return { status: 'cancelled' }
        const restartOnFailure =
          existing &&
          (existing.type === 'hybrid' || existing.type === 'main-process') &&
          background.isRunning(existing.name)
        if (restartOnFailure) background.stop(existing.name)
        try {
          installFromZip(tempPath, externalStore, {
            reservedNames: BUILTIN_NAMES,
            signature: { authorKeys, marketplaceKeys },
            allowReplace: true
          })
        } catch (error) {
          if (restartOnFailure && existing) background.start(existing)
          throw error
        }
        host.refreshExternal()
        const info = host.get(manifest.name)
        if (!info) throw new Error(`安装后未找到插件：${manifest.name}`)
        if (info.enabled && (info.type === 'hybrid' || info.type === 'main-process')) {
          background.start(manifest)
        }
        refreshServiceTray()
        const pending = network.pendingHosts(manifest)
        if (pending.length > 0 && mainWindow) {
          const permission = await dialog.showMessageBox(mainWindow, {
            type: 'question',
            title: '插件网络权限',
            message: `插件 ${manifest.name} 请求访问以下网络地址`,
            detail: `${pending.join('\n')}\n\n允许后插件才能向这些域名发起请求；未列出的域名仍会被拒绝。`,
            buttons: ['允许', '暂不允许'],
            defaultId: 1,
            cancelId: 1
          })
          if (permission.response === 0) network.approveHosts(manifest.name, pending)
        }
        logger.info('plugins', existing ? '插件已更新' : '插件已安装', {
          name: manifest.name,
          version: manifest.version
        })
        return { status: existing ? 'updated' : 'installed', plugin: info }
      } finally {
        if (tempPath) fs.rmSync(tempPath, { force: true })
        pluginInstallBusy = false
      }
    },
    uninstall(name) {
      if (host.get(name)?.builtin) throw new Error('内置插件不可卸载')
      background.stop(name)
      uninstallPlugin(externalStore, name)
      network.forget(name)
      listenApprovals.forget(name)
      browserListenApprovals.forget(name)
      aiApprovals.forget(name)
      p2pApprovals.forget(name)
      pluginIdentity.remove(name)
      pluginStorage.forget(name)
      pluginFiles.forget(name)
      host.forget(name)
      host.refreshExternal()
      refreshServiceTray()
      logger.info('plugins', '插件已卸载', { name })
    },
    readEntry(name) {
      const manifest = externalStore.get(name)
      if (!manifest) throw new Error(`插件未注册：${name}`)
      return { source: readPluginEntry(externalStore, name), manifest }
    }
  }

  // 冒烟模式不弹交互窗：直接按异常处置，保证无人值守可跑
  const onTimeout = SMOKE
    ? async (): Promise<HealthDecision> => 'plugin-abnormal'
    : createDialogTimeoutResolver(() => mainWindow, DIALOG_TIMEOUT_MS)

  const monitor = new HealthMonitor({
    uiReadyTimeoutMs: UI_READY_TIMEOUT_MS,
    onTimeout,
    onDecision: (target: HealthTarget, decision: HealthDecision) => {
      if (decision === 'plugin-abnormal') {
        host.markAbnormal(target.name, '启动后未响应（健康监测超时）')
      } else {
        logger.warn('plugins', '健康监测超时，用户选择继续等待', { plugin: target.name })
      }
    }
  })

  const paperService = new PaperService({
    parentWindow: () => mainWindow,
    log: (message) => logger.info('paper', message)
  })
  paperServiceRef = paperService

  registerContractHandlers({
    host,
    monitor,
    plugins,
    network,
    pluginStorage,
    background,
    tasks: taskCenter,
    ai: aiService,
    paper: paperService,
    data,
    log,
    notify: broadcast,
    pickDirectory: async () => {
      const options = {
        title: '选择要纳入图库的目录',
        properties: ['openDirectory' as const]
      }
      const pick = async (): Promise<string | null> => {
        const result = mainWindow
          ? await dialog.showOpenDialog(mainWindow, options)
          : await dialog.showOpenDialog(options)
        return result.canceled ? null : (result.filePaths[0] ?? null)
      }
      // 网页经插件调用时窗口可能在浏览器后面，先带到前台，选完再恢复原状态
      return mainWindow ? runWithForegroundWindow(mainWindow, pick) : pick()
    },
    pickSavePath: async (suggestedName, mimeType) => {
      const video = mimeType === 'video/mp4'
      const ext = video
        ? 'mp4'
        : mimeType === 'image/jpeg'
          ? 'jpg'
          : mimeType === 'image/webp'
            ? 'webp'
            : 'png'
      const baseName = suggestedName.replace(/\.[^.]+$/, '') || '喵星图导出'
      const options = {
        title: video ? '保存视频' : '保存图片',
        defaultPath: path.join(
          video ? app.getPath('videos') : app.getPath('pictures'),
          `${baseName}.${ext}`
        ),
        filters: [{ name: video ? 'MP4 视频' : ext.toUpperCase(), extensions: [ext] }]
      }
      const result = mainWindow
        ? await dialog.showSaveDialog(mainWindow, options)
        : await dialog.showSaveDialog(options)
      return result.canceled || !result.filePath ? null : result.filePath
    },
    pickFontFiles: async () => {
      const options = {
        title: '选择要安装到系统的字体',
        properties: ['openFile' as const, 'multiSelections' as const],
        filters: [{ name: '字体文件', extensions: ['ttf', 'otf', 'ttc'] }]
      }
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options)
      return result.canceled ? null : result.filePaths
    },
    appInfo: {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch
    },
    appDiagnostics: () => systemDiagnostics.inspect(),
    ffmpeg,
    updateSources,
    updater,
    windowControl: {
      minimize: () => mainWindow?.minimize(),
      toggleMaximize: () => {
        if (!mainWindow) return false
        if (mainWindow.isMaximized()) mainWindow.unmaximize()
        else mainWindow.maximize()
        return mainWindow.isMaximized()
      },
      close: () => mainWindow?.close(),
      isMaximized: () => mainWindow?.isMaximized() ?? false,
      setFullscreen: (fullscreen) => {
        if (!mainWindow) return false
        mainWindow.setFullScreen(fullscreen)
        return mainWindow.isFullScreen()
      },
      raisePopups: () => {
        let raised = 0
        for (const popup of mainWindowPopups) {
          if (popup.isDestroyed()) continue
          if (popup.isMinimized()) popup.restore()
          popup.show()
          // Windows 前台锁会拦下普通 focus()，短暂置顶再把焦点交还
          popup.setAlwaysOnTop(true)
          popup.focus()
          popup.setAlwaysOnTop(false)
          raised += 1
        }
        return raised
      }
    },
    onPluginsChanged: () => refreshServiceTray(),
    backgroundState: (name) => {
      const manifest = resolveManifest(name)
      const listeners = background.listenInfo(name)
      const first = listeners[0]
      return {
        ...(manifest?.background
          ? {
              mode: effectiveBackgroundMode(manifest).mode,
              ...(manifest.background.protocol ? { protocol: manifest.background.protocol } : {})
            }
          : {}),
        running: background.isRunning(name),
        listenDeclared: manifest?.permissions.includes('net.listen') ?? false,
        listenPermission: manifest ? listenApprovals.status(name, manifest.version) : 'unknown',
        listening: first
          ? {
              port: first.port,
              addresses: first.addresses,
              fingerprintSha256: first.fingerprintSha256
            }
          : null,
        listeners
      }
    },
    resetListenApproval: (name) => {
      listenApprovals.forget(name)
      browserListenApprovals.forget(name)
      const manifest = resolveManifest(name)
      if (!manifest || host.get(name)?.enabled !== true) return
      background.stop(name)
      background.start(manifest)
      refreshServiceTray()
      logger.info('plugins', '已重置局域网监听授权，等待重新确认', { name })
    },
    callHandler: async ({ target, caller, name, payload }) => {
      if (!host.get(target)?.enabled) throw new Error(`插件未启用：${target}`)
      if (caller && caller !== target) {
        if (!host.get(caller)?.enabled) throw new Error(`调用方插件未启用：${caller}`)
        if (!host.hasPermission(caller, 'handlers.call')) {
          throw new Error('调用方未在清单中声明 handlers.call 权限')
        }
      }
      return background.callHandler(target, name, payload)
    },
    p2pConfig: async (name) => {
      const manifest = resolveManifest(name)
      if (!manifest) throw new Error(`插件未注册：${name}`)
      if (!manifest.permissions.includes('net.p2p')) {
        throw new Error('插件未声明 net.p2p 权限')
      }
      const budget = p2pBudget.state()
      const status = p2pApprovals.status(name, manifest.version)
      if (status === 'denied') return { approved: false, iceServers: [], ...budget }
      if (status === 'approved') return { approved: true, iceServers, ...budget }
      if (SMOKE) return { approved: false, iceServers: [], ...budget }
      const options = {
        type: 'question' as const,
        title: '点对点传输',
        message: `插件 ${name} 请求建立设备间点对点连接`,
        detail:
          '允许后，插件可通过 WebRTC DataChannel 直接与其他设备传输文件；' +
          '宿主会限制上行速率并统计每日/每月上传量，不提供中继。\n' +
          '文件内容不经过信令服务器。',
        buttons: ['允许', '拒绝'],
        defaultId: 1,
        cancelId: 1
      }
      const { response } =
        mainWindow && !mainWindow.isDestroyed()
          ? await dialog.showMessageBox(mainWindow, options)
          : await dialog.showMessageBox(options)
      const approved = response === 0
      p2pApprovals.set(name, manifest.version, approved)
      logger.info('plugins', approved ? '已授权点对点传输' : '已拒绝点对点传输', {
        name,
        version: manifest.version
      })
      return {
        approved,
        iceServers: approved ? iceServers : [],
        ...budget
      }
    },
    p2pAuthorize: async (name, bytes) => {
      const manifest = resolveManifest(name)
      if (!manifest) throw new Error(`插件未注册：${name}`)
      if (!manifest.permissions.includes('net.p2p')) {
        throw new Error('插件未声明 net.p2p 权限')
      }
      if (p2pApprovals.status(name, manifest.version) !== 'approved') {
        return { ...p2pBudget.state(), iceServers: [], approved: false, needsConfirm: false, softLimit: false }
      }
      const decision = p2pBudget.authorize(bytes)
      if (!decision.needsConfirm) {
        return { ...decision, iceServers }
      }
      if (SMOKE) {
        p2pBudget.confirm(bytes)
        return { ...decision, ...p2pBudget.state(), approved: true, needsConfirm: false, iceServers }
      }
      const options = {
        type: 'warning' as const,
        title: '上传额度确认',
        message: '本次传输将超过本地上传确认线',
        detail: `${decision.message ?? ''}\n\n确认仅允许继续本次传输，不会放开速率上限。`,
        buttons: ['继续本次传输', '取消'],
        defaultId: 1,
        cancelId: 1
      }
      const { response } =
        mainWindow && !mainWindow.isDestroyed()
          ? await dialog.showMessageBox(mainWindow, options)
          : await dialog.showMessageBox(options)
      if (response !== 0) return { ...decision, ...p2pBudget.state(), iceServers, approved: false }
      p2pBudget.confirm(bytes)
      return { ...decision, ...p2pBudget.state(), iceServers, approved: true, needsConfirm: false }
    },
    p2pReport: (name, bytes) => {
      const manifest = resolveManifest(name)
      if (!manifest) throw new Error(`插件未注册：${name}`)
      if (!manifest.permissions.includes('net.p2p')) {
        throw new Error('插件未声明 net.p2p 权限')
      }
      const result = p2pBudget.report(bytes)
      if (result.paused) logger.warn('plugins', '点对点上行越过确认线，传输暂停', { name, bytes })
      return result
    }
  })

  mainWindow = createWindow()

  // 启动自动增量扫描：等窗口先完成首屏，再在后台补齐新增文件
  if (!SMOKE && settings.get<boolean>('startup.autoScan', true)) {
    setTimeout(() => {
      void scanner
        .start({ incremental: true })
        .catch((error: unknown) =>
          logger.warn('scanner', '启动自动扫描失败', { error: String(error) })
        )
    }, 2500)
  }

  // 埋点：打包态默认开启（dev/冒烟/显式关闭时不上报，避免污染统计）。
  // 日志观察者只把白名单事件（当前为 app.launch）抽成上报任务，进有界队列后后台发送。
  const telemetryEnabled =
    process.env.MSM_TELEMETRY_DISABLED !== '1' &&
    ((app.isPackaged && !SMOKE) || process.env.MSM_TELEMETRY_FORCE === '1')
  if (telemetryEnabled) {
    const endpoint = resolveTelemetryEndpoint()
    telemetryReporter = new TelemetryReporter({
      endpoint,
      appVersion: app.getVersion(),
      platform: process.platform,
      settings,
      log: (message) => logger.warn('telemetry', message)
    })
    observeTelemetry(logger, telemetryReporter)
    stopTelemetryRollover = startDailyActiveRollover(telemetryReporter)
    logger.info('telemetry', '埋点已启用', { endpoint })
  } else {
    logger.info('telemetry', '埋点未启用')
  }

  // 启动事件是日志事实；是否上报由观察者白名单决定
  logger.event('info', 'app', APP_LAUNCH_EVENT, '应用启动', {
    version: app.getVersion(),
    packaged: app.isPackaged
  })

  // 渲染层加载完成后，为每个已启用的 renderer 插件布置心跳 watchdog
  mainWindow.webContents.on('did-finish-load', () => {
    for (const info of host.list()) {
      if (info.enabled && (info.type === 'renderer' || info.type === 'hybrid')) {
        monitor.expect({ name: info.name, kind: info.kind })
      }
    }
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (backgroundServiceActive()) return
  if (process.platform !== 'darwin') app.quit()
})

if (SMOKE) {
  setTimeout(() => {
    logger.error('app', '冒烟等待 UI 就绪超时')
    app.exit(2)
  }, UI_READY_TIMEOUT_MS + 10_000)
}
