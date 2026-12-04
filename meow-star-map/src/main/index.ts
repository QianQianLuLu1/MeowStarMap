import path from 'node:path'
import { spawn } from 'node:child_process'
import { app, BrowserWindow, dialog, shell } from 'electron'
import { CONTRACT_EVENT } from '../shared/contracts/events'
import { DatabaseManager, resolveDatabasePath } from './database/connection'
import { runLegacyImportOnStartup } from './database/legacy-import-runner'
import { CategoriesRepository } from './database/repositories/categories-repository'
import { MediaRepository } from './database/repositories/media-repository'
import { DatabaseWorkerBridge } from './database/worker/database-worker-bridge'
import { ImportRootRepository } from './database/repositories/import-root-repository'
import { SettingsRepository } from './database/repositories/settings-repository'
import { registerContractHandlers, type DataServices, type PluginServices } from './ipc'
import { MediaLifecycleService } from './media/media-lifecycle'
import { registerMediaProtocol, registerMediaSchemePrivileges } from './media/protocol'
import { ThumbnailService } from './media/thumbnail-service'
import { BUILTIN_PLUGINS } from './plugins/builtin'
import { createDialogTimeoutResolver } from './plugins/dialogs'
import { ExternalPluginStore } from './plugins/external-store'
import { HealthMonitor, type HealthDecision, type HealthTarget } from './plugins/health'
import { PluginHost } from './plugins/host'
import { installFromZip, readPluginEntry, uninstallPlugin } from './plugins/installer'
import { PluginStateStore } from './plugins/registry-store'
import { ScannerManager } from './scanner/scanner-manager'
import { TelemetryReporter } from './telemetry/reporter'
import { UpdateSourceRegistry } from './update/update-sources'
import { Updater } from './update/updater'
import { TELEMETRY_ENDPOINT_DEFAULT } from '../shared/telemetry/events'

const SMOKE = process.env.MSM_SMOKE === '1'
const UI_READY_TIMEOUT_MS = 20_000
const DIALOG_TIMEOUT_MS = 30_000
const BUILTIN_NAMES = new Set(BUILTIN_PLUGINS.map((manifest) => manifest.name))

registerMediaSchemePrivileges()

// Chromium 平滑滚轮只对 Chrome 品牌构建默认开启，Electron 需要显式打开；
// 否则滚轮一格就是一次瞬移，滚动观感像低帧率
app.commandLine.appendSwitch('enable-smooth-scrolling')

// 未打包运行（dev/冒烟）与正式安装版隔离 userData：
// 已安装旧版的 userData 同名（%APPDATA%/meow-star-map），调试不得写入其目录
if (!app.isPackaged) {
  app.setPath('userData', path.join(app.getPath('appData'), 'meow-star-map-dev'))
}

let mainWindow: BrowserWindow | null = null

function log(message: string): void {
  console.log(message)
  if (SMOKE && message.includes('ui-ready received')) {
    console.log('[smoke] ui-ready observed, exiting')
    setTimeout(() => app.exit(0), 500)
  }
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 960,
    minHeight: 640,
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

  win.on('ready-to-show', () => win.show())
  win.on('maximize', () => {
    win.webContents.send(CONTRACT_EVENT, 'window:state', { maximized: true })
  })
  win.on('unmaximize', () => {
    win.webContents.send(CONTRACT_EVENT, 'window:state', { maximized: false })
  })
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })
  win.webContents.on('console-message', (event) => {
    if (SMOKE) log(`[renderer] ${String(event.message)}`)
  })
  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    log(`[renderer] load failed ${code} ${description} ${url}`)
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    log(`[renderer] process gone: ${details.reason}`)
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  return win
}

app.whenReady().then(async () => {
  const database = new DatabaseManager(resolveDatabasePath(app.getPath('userData')), log)
  try {
    await database.open()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    log(`[db] init failed: ${message}`)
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
    log
  })

  const writeBridge = new DatabaseWorkerBridge(
    path.join(__dirname, 'database-worker.js'),
    database.dbPath,
    log
  )
  const thumbnails = new ThumbnailService(path.join(app.getPath('userData'), 'thumbnails'), log)
  registerMediaProtocol({ db: database.db, thumbnails, log })

  const importRoots = new ImportRootRepository(database.db, writeBridge)
  const scanner = new ScannerManager(
    database.db,
    writeBridge,
    path.join(__dirname, 'scan-worker.js'),
    log,
    () => importRoots.listActivePaths()
  )
  const broadcast = (event: string, payload: unknown): void => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(CONTRACT_EVENT, event, payload)
    }
  }
  scanner.on('progress', (status) => broadcast('scanner:progress', status))
  scanner.on('complete', (result) => {
    broadcast('scanner:complete', result)
    broadcast('media:updated', { reason: 'scan' })
  })

  const media = new MediaRepository(database.db, writeBridge)
  const lifecycle = new MediaLifecycleService({
    media,
    trashToSystem: (filePath) => shell.trashItem(filePath),
    purgeThumbnail: (filePath) => thumbnails.purge(filePath),
    log
  })
  const data: DataServices = {
    media,
    categories: new CategoriesRepository(database.db, writeBridge),
    scanner,
    lifecycle,
    importRoots
  }

  let shuttingDown = false
  app.on('before-quit', (event) => {
    if (shuttingDown) return
    shuttingDown = true
    event.preventDefault()
    void (async () => {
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
  const host = new PluginHost(
    stateStore,
    {
      appVersion: app.getVersion(),
      onCoreUiRollback: (reason) => {
        log(`[health] core-ui rollback: ${reason}`)
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.reload()
      }
    },
    externalStore
  )

  const settings = new SettingsRepository(database.db, writeBridge)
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
    log
  })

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
      const manifest = installFromZip(zipPath, externalStore, {
        reservedNames: BUILTIN_NAMES
      })
      host.refreshExternal()
      const info = host.get(manifest.name)
      if (!info) throw new Error(`安装后未找到插件：${manifest.name}`)
      log(`[plugins] installed ${manifest.name}@${manifest.version}`)
      return { status: 'installed', plugin: info }
    },
    uninstall(name) {
      uninstallPlugin(externalStore, name)
      host.forget(name)
      host.refreshExternal()
      log(`[plugins] uninstalled ${name}`)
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
        log(`[health] user kept waiting plugin=${target.name}`)
      }
    }
  })

  registerContractHandlers({
    host,
    monitor,
    plugins,
    data,
    log,
    notify: broadcast,
    pickDirectory: async () => {
      const options = {
        title: '选择要纳入图库的目录',
        properties: ['openDirectory' as const]
      }
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, options)
        : await dialog.showOpenDialog(options)
      return result.canceled ? null : (result.filePaths[0] ?? null)
    },
    appInfo: {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch
    },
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
      isMaximized: () => mainWindow?.isMaximized() ?? false
    }
  })

  mainWindow = createWindow()

  // 日活埋点：打包态默认开启（dev/冒烟/显式关闭时不上报，避免污染统计）；
  // 每个本地自然日最多一次，失败只记日志，绝不阻塞启动
  const telemetryEnabled =
    process.env.MSM_TELEMETRY_DISABLED !== '1' &&
    ((app.isPackaged && !SMOKE) || process.env.MSM_TELEMETRY_FORCE === '1')
  if (telemetryEnabled) {
    const reporter = new TelemetryReporter({
      endpoint: process.env.MSM_TELEMETRY_URL ?? TELEMETRY_ENDPOINT_DEFAULT,
      appVersion: app.getVersion(),
      platform: process.platform,
      settings,
      token: process.env.MSM_TELEMETRY_TOKEN,
      log
    })
    void reporter.reportDailyActive().then((result) => log(`[telemetry] dau=${result}`))
  }

  // 渲染层加载完成后，为每个已启用的 renderer 插件布置心跳 watchdog
  mainWindow.webContents.on('did-finish-load', () => {
    for (const info of host.list()) {
      if (info.enabled && info.type === 'renderer') {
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
  if (process.platform !== 'darwin') app.quit()
})

if (SMOKE) {
  setTimeout(() => {
    console.log('[smoke] timeout waiting for ui-ready')
    app.exit(2)
  }, UI_READY_TIMEOUT_MS + 10_000)
}
