import path from 'node:path'
import { app, BrowserWindow, dialog, shell } from 'electron'
import { registerContractHandlers, type PluginServices } from './ipc'
import { BUILTIN_PLUGINS } from './plugins/builtin'
import { createDialogTimeoutResolver } from './plugins/dialogs'
import { ExternalPluginStore } from './plugins/external-store'
import { HealthMonitor, type HealthDecision, type HealthTarget } from './plugins/health'
import { PluginHost } from './plugins/host'
import { installFromZip, readPluginEntry, uninstallPlugin } from './plugins/installer'
import { PluginStateStore } from './plugins/registry-store'

const SMOKE = process.env.MSM_SMOKE === '1'
const UI_READY_TIMEOUT_MS = 20_000
const DIALOG_TIMEOUT_MS = 30_000
const BUILTIN_NAMES = new Set(BUILTIN_PLUGINS.map((manifest) => manifest.name))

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
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  win.on('ready-to-show', () => win.show())
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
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

app.whenReady().then(() => {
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

  registerContractHandlers({ host, monitor, plugins, log })

  mainWindow = createWindow()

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
