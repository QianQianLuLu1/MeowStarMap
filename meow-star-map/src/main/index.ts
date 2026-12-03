import path from 'node:path'
import { app, BrowserWindow, shell } from 'electron'
import { registerContractHandlers } from './ipc'
import { createDialogTimeoutResolver } from './plugins/dialogs'
import { HealthMonitor, type HealthDecision, type HealthTarget } from './plugins/health'
import { PluginHost } from './plugins/host'
import { PluginStateStore } from './plugins/registry-store'

const SMOKE = process.env.MSM_SMOKE === '1'
const UI_READY_TIMEOUT_MS = 20_000
const DIALOG_TIMEOUT_MS = 30_000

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
  const store = new PluginStateStore(path.join(app.getPath('userData'), 'plugins-state.json'))
  const host = new PluginHost(store, {
    appVersion: app.getVersion(),
    onCoreUiRollback: (reason) => {
      log(`[health] core-ui rollback: ${reason}`)
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.reload()
    }
  })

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

  registerContractHandlers({ host, monitor, log })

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
