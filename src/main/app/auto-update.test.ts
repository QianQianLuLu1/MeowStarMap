/**
 * @layer L2
 * @module src/main/app/auto-update
 * @coverage 更新错误归类推送 / beta 版本的 allowPrerelease 钉定 / 开发版未初始化抛错与假源开关 / available 与进度事件透传
 * @dependencies electron（mock）、electron-updater（mock）、../utils/logger、../i18n、./renderer-bridge（stub）
 * @remarks 观测面是 `sendToRenderer` 的入参：主进程对渲染端的全部可见行为都经它出门，因此不打桩 IPC 也能判定。
 *   修复前的误报形状：`autoUpdater.on('error')` 对所有失败一律推 `{stage:'error'}` 且不带归类，渲染层把 error
 *   写死成「当前网络繁忙，点击确定跳转官网」——线上真实原因是 Release 缺 latest.yml（实测 `releases.atom` 200、
 *   `latest.yml` 404），与用户网络无关。见 2026-11-05 修复轮记录 §一。
 *   allowPrerelease 的 fake 初值取 true，是因为 `AppUpdater` 构造时执行
 *   `this.allowPrerelease = hasPrereleaseComponents(currentVersion)`，而 package.json 版本是 `2.5.7-beta`。
 *   红绿分账（实测）：修复前 17 例中 7 红 10 绿。7 盏红为「latest.yml 缺失归 source」「连接被拒归
 *   network」「downloadUpdate 归类」「allowPrerelease 钉 false」「dev 未初始化 reject」「dev 假源开关
 *   可检查」「从未 init 时 reject」；10 盏绿是刻意保留的回归锁与守卫（防止本轮改动破坏既有行为、
 *   并挡住「设 channel」这类错修法），包括 error 只推一次、autoDownload/autoInstallOnAppQuit 取舍、
 *   生产包 forceDevUpdateConfig 恒 false，以及「事件透传与检查流程」describe 全部用例。
 *   审查轮（同日）另加一盏红：downloadUpdate 那条此前只 mockRejectedValue，测不到上游「先 emit 再
 *   rethrow」的双推；改按真实形状 mock 后，catch 里多推的那一条即被 `toHaveLength(1)` 判红。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { IPC_ERROR_CODES } from '../../shared/types/ipc-types'
import type { AppContext } from './app-context'
import type { UpdatePayload } from '../../shared/types/electron-api'

const {
  appMock,
  autoUpdaterMock,
  listeners,
  sendToRendererMock,
  loggerMock,
  launchExternalInstallerMock,
  validateInstallerPathMock,
  settingStore,
  dbManagerMock
} = vi.hoisted(() => {
  const listeners: Record<string, Array<(payload: unknown) => void>> = {}
  const autoUpdaterMock = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    // electron-updater 对 `2.5.7-beta` 客户端的构造期默认值（AppUpdater.js:218）
    allowPrerelease: true,
    forceDevUpdateConfig: false,
    channel: undefined as string | undefined,
    allowDowngrade: false,
    on: (event: string, cb: (payload: unknown) => void): void => {
      ;(listeners[event] ||= []).push(cb)
    },
    checkForUpdates: vi.fn(async () => undefined),
    downloadUpdate: vi.fn(async (): Promise<string[]> => []),
    quitAndInstall: vi.fn(),
    // 更新源切换新增的观测点：GitHub 立即重配、AtomGit 解析出 channel 资产后重配
    setFeedURL: vi.fn(),
    // P6：生命周期日志需要 feed 信息；真实 AppUpdater 恒有该方法
    getFeedURL: vi.fn(async () => 'https://updates.example.test/latest.yml')
  }
  // settings 表替身：默认写入 github，让「非更新源」用例保持原有 electron-updater 路径
  const settingStore: Record<string, unknown> = {}
  const dbManagerMock = {
    getSetting: vi.fn((key: string, fallback: unknown) =>
      Object.prototype.hasOwnProperty.call(settingStore, key) ? settingStore[key] : fallback
    ),
    setSetting: vi.fn((key: string, value: unknown) => {
      settingStore[key] = value
    })
  }
  return {
    listeners,
    autoUpdaterMock,
    settingStore,
    dbManagerMock,
    appMock: { isPackaged: true, quit: vi.fn(), getVersion: vi.fn(() => '2.5.7') },
    sendToRendererMock: vi.fn(),
    loggerMock: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    launchExternalInstallerMock: vi.fn(async () => 4321),
    validateInstallerPathMock: vi.fn((value: string) => value)
  }
})

vi.mock('electron', () => ({ app: appMock }))
vi.mock('electron-updater', () => ({ autoUpdater: autoUpdaterMock }))
vi.mock('../utils/logger', () => ({ logger: loggerMock }))
vi.mock('../i18n', () => ({ t: (key: string) => key }))
vi.mock('./renderer-bridge', () => ({ sendToRenderer: sendToRendererMock }))
vi.mock('./external-installer', () => ({
  launchExternalInstaller: launchExternalInstallerMock,
  validateInstallerPath: validateInstallerPathMock
}))

const fakeCtx = { mainWindow: null, dbManager: dbManagerMock } as unknown as AppContext

beforeEach(() => {
  launchExternalInstallerMock.mockReset().mockResolvedValue(4321)
  validateInstallerPathMock.mockReset().mockImplementation((value: string) => value)
  appMock.quit.mockClear()
  appMock.getVersion.mockReturnValue('2.5.7')
  // 默认按 github 起跑：既有用例全部锁的是 electron-updater 原生链路，改动源会让它们集体改道
  for (const key of Object.keys(settingStore)) delete settingStore[key]
  settingStore['update.source'] = 'github'
  dbManagerMock.getSetting.mockClear()
  dbManagerMock.setSetting.mockClear()
  autoUpdaterMock.setFeedURL.mockClear()
  vi.unstubAllGlobals()
})

/** 每个用例都要重置模块级单例状态（initialized / ctxRef），否则用例间互相污染 */
async function loadFresh() {
  vi.resetModules()
  return await import('./auto-update')
}

/** 触发 electron-updater 事件：本轮注册的监听器全部吃到 */
function emit(event: string, payload: unknown): void {
  for (const cb of listeners[event] ?? []) cb(payload)
}

/** 取本会话推给渲染端的最后一个 app:update 载荷 */
function lastPushedPayload(): UpdatePayload | undefined {
  for (let i = sendToRendererMock.mock.calls.length - 1; i >= 0; i -= 1) {
    const call = sendToRendererMock.mock.calls[i]
    if (call[1] === 'app:update') return call[2] as UpdatePayload
  }
  return undefined
}

/** 线上真实抛出的错误：latest.yml 在最新 release 产物里找不到（404） */
function channelFileMissingError(): Error {
  const err = new Error(
    'Cannot find latest.yml in the latest release artifacts (https://github.com/QianQianLuLu1/MeowStarMap/releases/download/2.5.0/latest.yml): HttpError: Response code 404 (Not Found)'
  ) as Error & { code?: string }
  err.code = 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND'
  return err
}

/** 真断网形态：连接被拒（本地假源服务没起 / 现实里拔网线） */
function connectionRefusedError(): Error {
  const err = new Error('connect ECONNREFUSED 127.0.0.1:8123') as Error & { code?: string }
  err.code = 'ECONNREFUSED'
  return err
}

/** electron-updater 60s socket 超时形态：httpExecutor.js:282 抛 new Error("Request timed out")，无 code 无 statusCode */
function timeoutError(): Error {
  return new Error('Request timed out')
}

describe('initAutoUpdater —— 更新事件归类推送', () => {
  beforeEach(() => {
    for (const key of Object.keys(listeners)) delete listeners[key]
    sendToRendererMock.mockClear()
    loggerMock.info.mockClear()
    loggerMock.warn.mockClear()
    loggerMock.error.mockClear()
    appMock.isPackaged = true
    autoUpdaterMock.allowPrerelease = true
    autoUpdaterMock.forceDevUpdateConfig = false
    autoUpdaterMock.channel = undefined
    autoUpdaterMock.allowDowngrade = false
    autoUpdaterMock.checkForUpdates.mockReset().mockResolvedValue(undefined)
    autoUpdaterMock.downloadUpdate.mockReset().mockResolvedValue(undefined)
    autoUpdaterMock.quitAndInstall.mockReset()
    delete process.env.MEOW_DEV_UPDATE_FEED
  })

  it('latest.yml 缺失（线上真实错误）必须归为 source，不得再冒充网络问题', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    emit('error', channelFileMissingError())

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'error', errorKind: 'source' })
    )
    // 真实原因不得丢失：既要多推一份给渲染端，也要进主进程日志（UI 不显示技术串）
    expect(lastPushedPayload()?.errorMessage).toContain('Cannot find latest.yml')
  })

  it('连接被拒必须归为 network，保留原「当前网络繁忙」语义', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    emit('error', connectionRefusedError())

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'error', errorKind: 'network' })
    )
  })

  it('60s socket 超时（Request timed out 无码）必须归为 network，不得冒充「源未就绪」', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    emit('error', timeoutError())

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'error', errorKind: 'network' })
    )
  })

  it('error 事件只推一次（同一失败不得弹两次模态）', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    emit('error', channelFileMissingError())

    const errorPushes = sendToRendererMock.mock.calls.filter(
      (call) => (call[2] as UpdatePayload).stage === 'error'
    )
    expect(errorPushes).toHaveLength(1)
  })

  it('downloadUpdate 失败：上游既 emit error 又 reject，也只允许推一条 error（归类仍须是 network）', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)
    const err = connectionRefusedError()
    // 忠实复刻上游：AppUpdater.downloadUpdate 的 errorHandler 先 dispatchError 再 rethrow
    // （node_modules/electron-updater/out/AppUpdater.js:650-672），故事件与 catch 会同时到达。
    // 双推的实害：UpdateDialog 的订阅回调每次推送都 setDismissed(false) ⇒ 刚点「关闭」的模态被弹回。
    autoUpdaterMock.downloadUpdate.mockImplementation(async () => {
      emit('error', err)
      throw err
    })

    await mod.downloadUpdate()

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'error', errorKind: 'network' })
    )
    const errorPushes = sendToRendererMock.mock.calls.filter(
      (call) => (call[2] as UpdatePayload).stage === 'error'
    )
    expect(errorPushes).toHaveLength(1)
  })

  // F8：checkForUpdates 与 downloadUpdate 并发交错时，模块级共享布尔会把 A 调用的
  // error 事件错记到 B 头上——本用例按真实时序构造：download 在途 → check 发起 →
  // download 先 emit error 再 reject → check 独立失败。修复前 check 的兜底被误跳，
  // 渲染端停在 checking 无声收场（error 只推了 1 条，而两次失败各须 1 条）。
  it('F8 并发交错：download 在途时发起 check，两次失败各推一条 error（不得无声收场）', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)
    let releaseDownload: (() => void) | undefined
    let releaseCheck: (() => void) | undefined
    const downloadGate = new Promise<void>((resolve) => {
      releaseDownload = resolve
    })
    const checkGate = new Promise<void>((resolve) => {
      releaseCheck = resolve
    })
    const downloadErr = connectionRefusedError()
    // download 在途：等门闩 → 先 emit error 再 reject（上游真实形状）
    autoUpdaterMock.downloadUpdate.mockImplementation(async () => {
      await downloadGate
      emit('error', downloadErr)
      throw downloadErr
    })
    const checkErr = channelFileMissingError()
    // check 独立失败：不 emit error（兜底路径才是它的唯一出路）
    autoUpdaterMock.checkForUpdates.mockImplementation(async () => {
      await checkGate
      throw checkErr
    })

    const downloadPromise = mod.downloadUpdate()
    const checkPromise = mod.checkForUpdates()
    releaseDownload!()
    await expect(downloadPromise).resolves.toBeUndefined()
    releaseCheck!()
    await expect(checkPromise).resolves.toBeUndefined()

    const errorPushes = sendToRendererMock.mock.calls.filter(
      (call) => (call[2] as UpdatePayload).stage === 'error'
    )
    // download 的失败由 error 事件推 1 条；check 的失败（无事件）由 catch 兜底推 1 条。
    expect(errorPushes).toHaveLength(2)
  })
})

describe('downloadUpdate —— 未初始化与失败兜底', () => {
  beforeEach(() => {
    for (const key of Object.keys(listeners)) delete listeners[key]
    sendToRendererMock.mockClear()
    appMock.isPackaged = true
    autoUpdaterMock.downloadUpdate.mockReset().mockResolvedValue(undefined)
    delete process.env.MEOW_DEV_UPDATE_FEED
  })

  it('未初始化（从未 init）时 downloadUpdate 必须 reject PRECONDITION_FAILED，不得静默 return', async () => {
    const mod = await loadFresh()

    await expect(mod.downloadUpdate()).rejects.toMatchObject({
      code: IPC_ERROR_CODES.PRECONDITION_FAILED
    })
    // 不得推任何下载开始信号：失败要先让调用方（handler/渲染层）拿到错误
    expect(sendToRendererMock.mock.calls).toHaveLength(0)
  })

  it('下载 reject 且本次未收到 error 事件 ⇒ 兜底推 1 条 error（归类仍须是 network）', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)
    autoUpdaterMock.downloadUpdate.mockRejectedValue(connectionRefusedError())

    await mod.downloadUpdate()

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'error', errorKind: 'network' })
    )
    const errorPushes = sendToRendererMock.mock.calls.filter(
      (call) => (call[2] as UpdatePayload).stage === 'error'
    )
    expect(errorPushes).toHaveLength(1)
  })
})

describe('initAutoUpdater —— beta 版本号的更新通道', () => {
  beforeEach(() => {
    for (const key of Object.keys(listeners)) delete listeners[key]
    appMock.isPackaged = true
    autoUpdaterMock.allowPrerelease = true
    autoUpdaterMock.channel = undefined
    autoUpdaterMock.allowDowngrade = false
    autoUpdaterMock.forceDevUpdateConfig = false
    delete process.env.MEOW_DEV_UPDATE_FEED
  })

  it('生产环境必须把 allowPrerelease 钉回 false，否则 2.5.7-beta 客户端会在 feed 里抓错 tag', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    expect(autoUpdaterMock.allowPrerelease).toBe(false)
  })

  it('不得设置 channel：AppUpdater 的 channel setter 有 allowDowngrade=true 的副作用', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    expect(autoUpdaterMock.channel).toBeUndefined()
    expect(autoUpdaterMock.allowDowngrade).toBe(false)
  })

  it('保持既有取舍：autoDownload=false 与 autoInstallOnAppQuit=false（发现新版先问用户）', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    expect(autoUpdaterMock.autoDownload).toBe(false)
    expect(autoUpdaterMock.autoInstallOnAppQuit).toBe(false)
  })
})

describe('开发版与假更新源开关', () => {
  beforeEach(() => {
    for (const key of Object.keys(listeners)) delete listeners[key]
    sendToRendererMock.mockClear()
    appMock.isPackaged = false
    autoUpdaterMock.forceDevUpdateConfig = false
    autoUpdaterMock.checkForUpdates.mockReset().mockResolvedValue(undefined)
    delete process.env.MEOW_DEV_UPDATE_FEED
  })

  it('未打包且未开假源时，checkForUpdates 必须 reject 出 PRECONDITION_FAILED（渲染层据此跳官网兜底）', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    await expect(mod.checkForUpdates()).rejects.toMatchObject({
      code: IPC_ERROR_CODES.PRECONDITION_FAILED
    })
    // 不得先推 checking 让 UI 闪一下「正在检查更新…」再无声收场
    expect(
      sendToRendererMock.mock.calls.some((call) => (call[2] as UpdatePayload).stage === 'checking')
    ).toBe(false)
  })

  it('开了假源开关（MEOW_DEV_UPDATE_FEED=1）则 dev 也能真检查：推 checking 且不抛', async () => {
    process.env.MEOW_DEV_UPDATE_FEED = '1'
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    await expect(mod.checkForUpdates()).resolves.toBeUndefined()

    expect(autoUpdaterMock.forceDevUpdateConfig).toBe(true)
    expect(lastPushedPayload()).toEqual(expect.objectContaining({ stage: 'checking' }))
  })

  it('生产包绝不允许 forceDevUpdateConfig 为 true（假更新源不得影响出货产物）', async () => {
    process.env.MEOW_DEV_UPDATE_FEED = '1'
    appMock.isPackaged = true
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    expect(autoUpdaterMock.forceDevUpdateConfig).toBe(false)
  })

  it('未初始化（从未调 initAutoUpdater）时 checkForUpdates 也要 reject，不得静默 return', async () => {
    appMock.isPackaged = true
    const mod = await loadFresh()

    await expect(mod.checkForUpdates()).rejects.toMatchObject({
      code: IPC_ERROR_CODES.PRECONDITION_FAILED
    })
  })
})

describe('事件透传与检查流程（回归锁：修复前后都应绿）', () => {
  beforeEach(() => {
    for (const key of Object.keys(listeners)) delete listeners[key]
    sendToRendererMock.mockClear()
    appMock.isPackaged = true
    autoUpdaterMock.checkForUpdates.mockReset().mockResolvedValue(undefined)
    delete process.env.MEOW_DEV_UPDATE_FEED
  })

  it('update-available 推出版本号与发布说明（下载弹窗的数据来源）', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    emit('update-available', {
      version: '9.9.9',
      releaseName: 'v9.9.9',
      releaseNotes: [{ version: '9.9.9', note: '修复检查更新' }]
    })

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'available', version: '9.9.9' })
    )
    expect(lastPushedPayload()?.releaseNotes).toContain('修复检查更新')
  })

  it('update-not-available 推 not-available（不得退化成 error）', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    emit('update-not-available', { version: '2.5.7-beta' })

    expect(lastPushedPayload()).toEqual(expect.objectContaining({ stage: 'not-available' }))
  })

  it('download-progress 归一化 NaN 百分比为 0', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    emit('download-progress', { percent: Number.NaN })

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'downloading', percent: 0 })
    )
  })

  it('update-downloaded 推 readyToInstall（安装并重启按钮的数据来源）', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    emit('update-downloaded', {
      version: '9.9.9',
      downloadedFile: 'C:/updates/MeowStarMap-Installer-9.9.9.exe',
      releaseNotes: null,
      releaseName: null
    })

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'downloaded', readyToInstall: true })
    )
  })

  it('update-downloaded 的路径不可信时不得进入可安装状态，并推送 install 错误', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)
    validateInstallerPathMock.mockImplementationOnce(() => {
      throw new Error('untrusted installer')
    })

    emit('update-downloaded', {
      version: '9.9.9',
      downloadedFile: 'C:/updates/untrusted.exe'
    })

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'error', errorKind: 'install' })
    )
    expect(
      sendToRendererMock.mock.calls.some(
        (call) => (call[2] as UpdatePayload).stage === 'downloaded'
      )
    ).toBe(false)
  })

  it('检查抛错且本次未收到 error 事件时，checkForUpdates 兜底推 1 条 error、也不往外抛', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)
    autoUpdaterMock.checkForUpdates.mockRejectedValue(channelFileMissingError())

    await expect(mod.checkForUpdates()).resolves.toBeUndefined()

    const countErrorPushes = (): number =>
      sendToRendererMock.mock.calls.filter((call) => (call[2] as UpdatePayload).stage === 'error')
        .length

    // 本次未收到 error 事件 ⇒ catch 必须兜底推 1 条（归类与原错误串都要透出）
    expect(countErrorPushes()).toBe(1)
    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'error', errorKind: 'source' })
    )
    expect(lastPushedPayload()?.errorMessage).toContain('Cannot find latest.yml')
    expect(loggerMock.warn).toHaveBeenCalled()
  })

  it('检查抛错但上游已 emit error 时，checkForUpdates 不重复推 error（模态不被弹回）', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)
    const err = channelFileMissingError()
    // 忠实复刻上游：先 dispatchError（emit error）再 rethrow，catch 必须靠本次标记去重
    autoUpdaterMock.checkForUpdates.mockImplementation(async () => {
      emit('error', err)
      throw err
    })

    await expect(mod.checkForUpdates()).resolves.toBeUndefined()

    const errorPushes = sendToRendererMock.mock.calls.filter(
      (call) => (call[2] as UpdatePayload).stage === 'error'
    )
    expect(errorPushes).toHaveLength(1)
  })

  it('downloadUpdate 返回的可信路径必须用于启动 Tauri 安装器，不再调用 electron-updater 安装', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)
    autoUpdaterMock.downloadUpdate.mockResolvedValue(['C:/updates/MeowStarMap-Installer-2.5.8.exe'])

    await mod.downloadUpdate()
    await mod.quitAndInstall()

    expect(validateInstallerPathMock).toHaveBeenCalledWith(
      'C:/updates/MeowStarMap-Installer-2.5.8.exe'
    )
    expect(launchExternalInstallerMock).toHaveBeenCalledWith(
      'C:/updates/MeowStarMap-Installer-2.5.8.exe'
    )
    expect(appMock.quit).toHaveBeenCalledTimes(1)
    expect(autoUpdaterMock.quitAndInstall).not.toHaveBeenCalled()
  })

  it('安装器启动失败时不退出应用，并向渲染端推送错误', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)
    emit('update-downloaded', {
      version: '2.5.8',
      downloadedFile: 'C:/updates/MeowStarMap-Installer-2.5.8.exe'
    })
    launchExternalInstallerMock.mockRejectedValueOnce(new Error('spawn failed'))

    await expect(mod.quitAndInstall()).rejects.toThrow('spawn failed')

    expect(appMock.quit).not.toHaveBeenCalled()
    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({
        stage: 'error',
        errorKind: 'install',
        errorMessage: 'spawn failed'
      })
    )
  })

  it('等待安装器 spawn 期间的重复安装请求只启动一个安装器', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)
    emit('update-downloaded', {
      version: '2.5.8',
      downloadedFile: 'C:/updates/MeowStarMap-Installer-2.5.8.exe'
    })
    let finishSpawn: ((pid: number) => void) | undefined
    launchExternalInstallerMock.mockImplementation(
      () =>
        new Promise<number>((resolve) => {
          finishSpawn = resolve
        })
    )

    const first = mod.quitAndInstall()
    const second = mod.quitAndInstall()

    expect(launchExternalInstallerMock).toHaveBeenCalledTimes(1)
    finishSpawn!(4321)
    await Promise.all([first, second])
    expect(appMock.quit).toHaveBeenCalledTimes(1)
  })

  it('安装器成功启动后保持在途锁直到进程退出，后续请求不得再次启动', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)
    emit('update-downloaded', {
      version: '2.5.8',
      downloadedFile: 'C:/updates/MeowStarMap-Installer-2.5.8.exe'
    })

    await mod.quitAndInstall()
    await mod.quitAndInstall()

    expect(launchExternalInstallerMock).toHaveBeenCalledTimes(1)
    expect(appMock.quit).toHaveBeenCalledTimes(1)
  })

  it('并发启动失败后释放在途锁，允许重试且错误只推送一次', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)
    emit('update-downloaded', {
      version: '2.5.8',
      downloadedFile: 'C:/updates/MeowStarMap-Installer-2.5.8.exe'
    })
    let failSpawn: ((error: Error) => void) | undefined
    launchExternalInstallerMock.mockImplementationOnce(
      () =>
        new Promise<number>((_resolve, reject) => {
          failSpawn = reject
        })
    )

    const first = mod.quitAndInstall()
    const second = mod.quitAndInstall()
    failSpawn!(new Error('spawn failed'))
    await expect(Promise.all([first, second])).rejects.toThrow('spawn failed')
    expect(launchExternalInstallerMock).toHaveBeenCalledTimes(1)
    expect(appMock.quit).not.toHaveBeenCalled()
    expect(
      sendToRendererMock.mock.calls.filter((call) => (call[2] as UpdatePayload).stage === 'error')
    ).toHaveLength(1)

    await mod.quitAndInstall()
    expect(launchExternalInstallerMock).toHaveBeenCalledTimes(2)
    expect(appMock.quit).toHaveBeenCalledTimes(1)
  })

  it('新一轮下载失败后不得复用上一轮的可信安装器路径', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)
    autoUpdaterMock.downloadUpdate.mockResolvedValueOnce([
      'C:/updates/MeowStarMap-Installer-2.5.8.exe'
    ])
    await mod.downloadUpdate()

    autoUpdaterMock.downloadUpdate.mockRejectedValueOnce(connectionRefusedError())
    await mod.downloadUpdate()

    await expect(mod.quitAndInstall()).rejects.toThrowError(
      expect.objectContaining({ code: IPC_ERROR_CODES.PRECONDITION_FAILED })
    )
    expect(launchExternalInstallerMock).not.toHaveBeenCalled()
    expect(appMock.quit).not.toHaveBeenCalled()
  })

  it('update-downloaded 事件的 downloadedFile 也是可信安装来源', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    emit('update-downloaded', {
      version: '2.5.8',
      downloadedFile: 'C:/updates/MeowStarMap-Installer-2.5.8.exe'
    })
    await mod.quitAndInstall()

    expect(launchExternalInstallerMock).toHaveBeenCalledWith(
      'C:/updates/MeowStarMap-Installer-2.5.8.exe'
    )
    expect(autoUpdaterMock.quitAndInstall).not.toHaveBeenCalled()
  })

  it('没有可信下载文件时安装必须失败，不得启动任意路径或 electron-updater', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    await expect(mod.quitAndInstall()).rejects.toThrowError(
      expect.objectContaining({ code: IPC_ERROR_CODES.PRECONDITION_FAILED })
    )
    expect(launchExternalInstallerMock).not.toHaveBeenCalled()
    expect(appMock.quit).not.toHaveBeenCalled()
    expect(autoUpdaterMock.quitAndInstall).not.toHaveBeenCalled()
    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'error', errorKind: 'install' })
    )
    expect(
      sendToRendererMock.mock.calls.filter((call) => (call[2] as UpdatePayload).stage === 'error')
    ).toHaveLength(1)
  })
})

describe('P6：更新生命周期日志（[Update]，含版本与 feed 信息）', () => {
  beforeEach(() => {
    for (const key of Object.keys(listeners)) delete listeners[key]
    sendToRendererMock.mockClear()
    loggerMock.info.mockClear()
    appMock.isPackaged = true
    autoUpdaterMock.checkForUpdates.mockReset().mockResolvedValue(undefined)
    autoUpdaterMock.quitAndInstall.mockReset()
    delete process.env.MEOW_DEV_UPDATE_FEED
  })

  /** init 后等一个宏任务：getFeedURL 的异步回填完成 */
  async function initAndSettleFeed() {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)
    await new Promise((r) => setTimeout(r, 0))
    return mod
  }

  it('checking-for-update 事件留痕（含 feed 信息）', async () => {
    await initAndSettleFeed()
    emit('checking-for-update', undefined)
    expect(loggerMock.info).toHaveBeenCalledWith(
      expect.stringContaining('[Update] checking-for-update')
    )
    expect(loggerMock.info).toHaveBeenCalledWith(
      expect.stringContaining('https://updates.example.test/latest.yml')
    )
  })

  it('update-available 留痕含版本号与 feed', async () => {
    await initAndSettleFeed()
    emit('update-available', { version: '9.9.9', releaseNotes: null, releaseName: null })
    expect(loggerMock.info).toHaveBeenCalledWith(
      expect.stringContaining('[Update] update-available version=9.9.9')
    )
  })

  it('update-not-available 留痕含版本号', async () => {
    await initAndSettleFeed()
    emit('update-not-available', { version: '2.5.7-beta' })
    expect(loggerMock.info).toHaveBeenCalledWith(
      expect.stringContaining('[Update] update-not-available version=2.5.7-beta')
    )
  })

  it('update-downloaded 留痕含版本号', async () => {
    await initAndSettleFeed()
    emit('update-downloaded', { version: '9.9.9', releaseNotes: null, releaseName: null })
    expect(loggerMock.info).toHaveBeenCalledWith(
      expect.stringContaining('[Update] update-downloaded version=9.9.9')
    )
  })

  it('quitAndInstall 留痕（安装并重启是生命周期终点，必须可诊断）', async () => {
    const mod = await initAndSettleFeed()
    emit('update-downloaded', {
      version: '2.5.8',
      downloadedFile: 'C:/updates/MeowStarMap-Installer-2.5.8.exe'
    })
    await mod.quitAndInstall()
    expect(loggerMock.info).toHaveBeenCalledWith(expect.stringContaining('[Update] quitAndInstall'))
    expect(launchExternalInstallerMock).toHaveBeenCalledWith(
      'C:/updates/MeowStarMap-Installer-2.5.8.exe'
    )
    expect(autoUpdaterMock.quitAndInstall).not.toHaveBeenCalled()
  })
})

/** AtomGit 资产地址前缀（与真实仓库路径同形） */
const ATOMGIT_BASE = 'https://atomgit.com/gcw_UrA9sdDn/MeowStarMap/releases/download'

/** 构造一条 Gitee 风格 release（只填本链路真正读取的字段） */
function atomGitRelease(input: {
  tag: string
  body?: string
  prerelease?: boolean
  assets?: Array<{ name: string; browser_download_url: string }>
}): Record<string, unknown> {
  return {
    tag_name: input.tag,
    name: input.tag,
    body: input.body ?? '',
    prerelease: input.prerelease ?? false,
    draft: false,
    assets: input.assets ?? []
  }
}

/** 打桩 globalThis.fetch：返回指定状态码 + JSON 载荷 */
function stubFetchJson(payload: unknown, status = 200) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('更新源 —— 默认值、持久化与 provider 重配', () => {
  beforeEach(() => {
    for (const key of Object.keys(listeners)) delete listeners[key]
    sendToRendererMock.mockClear()
    appMock.isPackaged = true
    autoUpdaterMock.checkForUpdates.mockReset().mockResolvedValue(undefined)
    delete process.env.MEOW_DEV_UPDATE_FEED
  })

  it('默认值为 AtomGit：settings 无该键时不回落到 GitHub，也不提前配 provider', async () => {
    delete settingStore['update.source']
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    expect(mod.getUpdateSource()).toBe('atomgit')
    // AtomGit 的 feed base 依赖 release 资产，init 期无从设定 ⇒ 不得乱配
    expect(autoUpdaterMock.setFeedURL).not.toHaveBeenCalled()
  })

  it('持久化的 GitHub 选择在 init 期即生效（重启后保持上次选择）', async () => {
    settingStore['update.source'] = 'github'
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    expect(mod.getUpdateSource()).toBe('github')
    expect(autoUpdaterMock.setFeedURL).toHaveBeenCalledWith({
      provider: 'github',
      owner: 'QianQianLuLu1',
      repo: 'MeowStarMap'
    })
  })

  it('setUpdateSource 先落库再切 provider（顺序错了会出现「库是旧源、检查在新源」）', async () => {
    delete settingStore['update.source']
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    mod.setUpdateSource('github')

    expect(dbManagerMock.setSetting).toHaveBeenCalledWith('update.source', 'github')
    expect(mod.getUpdateSource()).toBe('github')
    expect(autoUpdaterMock.setFeedURL).toHaveBeenCalledWith({
      provider: 'github',
      owner: 'QianQianLuLu1',
      repo: 'MeowStarMap'
    })
  })

  it('非法源值被收敛为默认 AtomGit（不抛错、不把脏值写进 DB）', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    // @ts-expect-error 故意传越界值：外部输入（含 renderer 越界调用）必须被收敛
    mod.setUpdateSource('gitee')

    expect(dbManagerMock.setSetting).toHaveBeenCalledWith('update.source', 'atomgit')
  })

  it('落库失败必须 reject（绝不谎报成功），源保持原值', async () => {
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)
    dbManagerMock.setSetting.mockImplementationOnce(() => {
      throw new Error('disk full')
    })

    expect(() => mod.setUpdateSource('atomgit')).toThrowError(
      expect.objectContaining({ code: IPC_ERROR_CODES.INTERNAL_ERROR })
    )
    expect(mod.getUpdateSource()).toBe('github')
  })

  it('更新器未装配（dev 默认路径）时切源必须如实拒绝，不得让调用方以为「已保存」', async () => {
    // 场景：未打包且未开 MEOW_DEV_UPDATE_FEED ⇒ initAutoUpdater 提前 return，ctxRef 为空。
    // 此时既无 DB 句柄也无 provider 可重配，静默返回成功会让「切了但没落库」被当成 saved:true
    //（重启后回退成默认源，用户看到的是「切了又没切」）。
    appMock.isPackaged = false
    delete process.env.MEOW_DEV_UPDATE_FEED
    dbManagerMock.setSetting.mockClear()
    const mod = await loadFresh()

    expect(() => mod.setUpdateSource('github')).toThrowError(
      expect.objectContaining({ code: IPC_ERROR_CODES.PRECONDITION_FAILED })
    )
    expect(dbManagerMock.setSetting).not.toHaveBeenCalled()
    // 未落库 ⇒ 读源仍取默认值（不出现「内存已切、库与回显仍是旧源」的分叉）
    expect(mod.getUpdateSource()).toBe('atomgit')
  })
})

describe('AtomGit 源检查 —— 元数据 → generic / 手动比对 / 失败归类', () => {
  beforeEach(() => {
    for (const key of Object.keys(listeners)) delete listeners[key]
    sendToRendererMock.mockClear()
    appMock.isPackaged = true
    appMock.getVersion.mockReturnValue('2.5.7')
    autoUpdaterMock.checkForUpdates.mockReset().mockResolvedValue(undefined)
    autoUpdaterMock.downloadUpdate.mockReset().mockResolvedValue(undefined)
    settingStore['update.source'] = 'atomgit'
    delete process.env.MEOW_DEV_UPDATE_FEED
  })

  it('0 个 Release（AtomGit 当前真实状态）⇒ error/source，且绝不调用 electron-updater', async () => {
    const fetchMock = stubFetchJson([])
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    await expect(mod.checkForUpdates()).resolves.toBeUndefined()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'error', errorKind: 'source' })
    )
    // t 被 mock 成「原样返回 key」，故断言落在键名上；文案值由 12 个语言包保证
    expect(lastPushedPayload()?.errorMessage).toContain('main.error.updateSourceNoRelease')
    expect(autoUpdaterMock.checkForUpdates).not.toHaveBeenCalled()
  })

  it('只有预发布 Release ⇒ error/source（不得把 beta 当稳定版推给用户）', async () => {
    stubFetchJson([atomGitRelease({ tag: 'MeowStarMap2.5.9-Beta', prerelease: true })])
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    await mod.checkForUpdates()

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'error', errorKind: 'source' })
    )
  })

  it('新版且带 latest.yml 资产 ⇒ 配 GenericProvider（tag 目录为 base）并交回 electron-updater', async () => {
    stubFetchJson([
      atomGitRelease({
        tag: 'v2.5.8',
        assets: [
          { name: 'latest.yml', browser_download_url: `${ATOMGIT_BASE}/2.5.8/latest.yml` },
          {
            name: 'MeowStarMap-Setup-2.5.8.exe',
            browser_download_url: `${ATOMGIT_BASE}/2.5.8/setup.exe`
          }
        ]
      })
    ])
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    await mod.checkForUpdates()

    expect(autoUpdaterMock.setFeedURL).toHaveBeenCalledWith({
      provider: 'generic',
      url: `${ATOMGIT_BASE}/2.5.8/`
    })
    expect(autoUpdaterMock.checkForUpdates).toHaveBeenCalledTimes(1)
    // 通用链路仍由 electron-updater 发事件，主进程不重复造 available
    expect(lastPushedPayload()).toEqual(expect.objectContaining({ stage: 'checking' }))
  })

  it('新版但无 channel 文件 ⇒ 手动比对出 available + downloadUrl，downloadUpdate 前置拒绝', async () => {
    stubFetchJson([
      atomGitRelease({
        tag: 'MeowStarMap-Setup-2.5.8',
        body: '修复若干问题',
        assets: [
          {
            name: 'MeowStarMap-Setup-2.5.8.exe',
            browser_download_url: `${ATOMGIT_BASE}/2.5.8/setup.exe`
          }
        ]
      })
    ])
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    await mod.checkForUpdates()

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({
        stage: 'available',
        version: '2.5.8',
        releaseNotes: '修复若干问题',
        downloadUrl: `${ATOMGIT_BASE}/2.5.8/setup.exe`
      })
    )
    expect(autoUpdaterMock.checkForUpdates).not.toHaveBeenCalled()

    await expect(mod.downloadUpdate()).rejects.toMatchObject({
      code: IPC_ERROR_CODES.PRECONDITION_FAILED
    })
    expect(autoUpdaterMock.downloadUpdate).not.toHaveBeenCalled()
  })

  it('新版但 release 里连安装包都没有 ⇒ downloadUrl 回落 releases 页（不留空链接）', async () => {
    stubFetchJson([
      atomGitRelease({
        tag: '2.5.8',
        assets: [{ name: 'readme.txt', browser_download_url: `${ATOMGIT_BASE}/2.5.8/readme.txt` }]
      })
    ])
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    await mod.checkForUpdates()

    expect(lastPushedPayload()?.downloadUrl).toBe(
      'https://atomgit.com/gcw_UrA9sdDn/MeowStarMap/releases'
    )
  })

  it('版本不高于当前 ⇒ not-available，且不重配 provider', async () => {
    stubFetchJson([
      atomGitRelease({
        tag: '2.5.7',
        assets: [{ name: 'latest.yml', browser_download_url: `${ATOMGIT_BASE}/2.5.7/latest.yml` }]
      })
    ])
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    await mod.checkForUpdates()

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'not-available', version: '2.5.7' })
    )
    expect(autoUpdaterMock.setFeedURL).not.toHaveBeenCalled()
    expect(autoUpdaterMock.checkForUpdates).not.toHaveBeenCalled()
  })

  it('元数据 5xx ⇒ error/network（服务端故障算「现在连不上」，不是源内容缺失）', async () => {
    stubFetchJson([], 503)
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    await mod.checkForUpdates()

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'error', errorKind: 'network' })
    )
  })

  it('DNS 失败（fetch 抛 TypeError + cause ENOTFOUND）⇒ error/network', async () => {
    const cause = Object.assign(new Error('getaddrinfo ENOTFOUND atomgit.com'), {
      code: 'ENOTFOUND'
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw Object.assign(new TypeError('fetch failed'), { cause })
      })
    )
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    await mod.checkForUpdates()

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'error', errorKind: 'network' })
    )
  })

  it('请求超时（AbortError）⇒ error/network，不得冒充「源未就绪」', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
      })
    )
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    await mod.checkForUpdates()

    expect(lastPushedPayload()).toEqual(
      expect.objectContaining({ stage: 'error', errorKind: 'network' })
    )
    expect(lastPushedPayload()?.errorMessage).toContain('超时')
  })

  it('切换源后检查立即改道：AtomGit → GitHub 只用 electron-updater，不再请求元数据', async () => {
    const fetchMock = stubFetchJson([atomGitRelease({ tag: '2.5.8', assets: [] })])
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    await mod.checkForUpdates()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    mod.setUpdateSource('github')
    await mod.checkForUpdates()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(autoUpdaterMock.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(autoUpdaterMock.setFeedURL).toHaveBeenLastCalledWith({
      provider: 'github',
      owner: 'QianQianLuLu1',
      repo: 'MeowStarMap'
    })
  })
})

describe('dev 假源与更新源解耦（选 AtomGit 不报错、也不改写本地 feed）', () => {
  beforeEach(() => {
    for (const key of Object.keys(listeners)) delete listeners[key]
    sendToRendererMock.mockClear()
    appMock.isPackaged = false
    autoUpdaterMock.checkForUpdates.mockReset().mockResolvedValue(undefined)
    autoUpdaterMock.setFeedURL.mockClear()
    settingStore['update.source'] = 'atomgit'
    process.env.MEOW_DEV_UPDATE_FEED = '1'
  })

  it('dev 假源下选 AtomGit：仍走本地 generic feed，不请求 AtomGit、不改写 provider', async () => {
    const fetchMock = stubFetchJson([])
    const mod = await loadFresh()
    mod.initAutoUpdater(fakeCtx)

    await expect(mod.checkForUpdates()).resolves.toBeUndefined()

    expect(autoUpdaterMock.forceDevUpdateConfig).toBe(true)
    expect(autoUpdaterMock.setFeedURL).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(autoUpdaterMock.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(mod.getUpdateSource()).toBe('atomgit')
  })
})
