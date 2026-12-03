/**
 * @layer L3
 * @module src/main/ipc/handlers/app-handler
 * @coverage app 域 IPC handler（app:relaunch / getVersion / gpu-status）
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { IPC_ERROR_CODES } from '../../../shared/types/ipc-types'
import { AppError } from '../../../shared/errors/app-error'
import { makeCtx, getHandler } from './_test-helpers'

const {
  handleMock,
  appRelaunchMock,
  appQuitMock,
  appGetVersionMock,
  collectGpuStatusMock,
  checkForUpdatesMock,
  downloadUpdateMock,
  quitAndInstallMock,
  getUpdateSourceMock,
  setUpdateSourceMock
} = vi.hoisted(() => ({
  handleMock: vi.fn(),
  appRelaunchMock: vi.fn(),
  appQuitMock: vi.fn(),
  appGetVersionMock: vi.fn(),
  collectGpuStatusMock: vi.fn(),
  checkForUpdatesMock: vi.fn(async () => undefined),
  downloadUpdateMock: vi.fn(async () => undefined),
  quitAndInstallMock: vi.fn(async () => undefined),
  getUpdateSourceMock: vi.fn(() => 'atomgit'),
  setUpdateSourceMock: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    relaunch: appRelaunchMock,
    quit: appQuitMock,
    getVersion: appGetVersionMock
  },
  ipcMain: { handle: handleMock, on: vi.fn() }
}))

vi.mock('../validator', async () => await import('../../../../tests/mocks/mock-validator'))

vi.mock('../../app/auto-update', () => ({
  checkForUpdates: checkForUpdatesMock,
  downloadUpdate: downloadUpdateMock,
  quitAndInstall: quitAndInstallMock,
  getUpdateSource: getUpdateSourceMock,
  setUpdateSource: setUpdateSourceMock
}))

vi.mock('../../app/gpu-status', () => ({
  collectGpuStatus: collectGpuStatusMock
}))

import { registerAppHandlers } from './app-handler'

describe('registerAppHandlers', () => {
  beforeEach(() => {
    handleMock.mockClear()
    appRelaunchMock.mockReset()
    appQuitMock.mockReset()
    appGetVersionMock.mockReset()
    collectGpuStatusMock.mockReset()
    checkForUpdatesMock.mockReset().mockResolvedValue(undefined)
    downloadUpdateMock.mockReset().mockResolvedValue(undefined)
    quitAndInstallMock.mockReset().mockResolvedValue(undefined)
    getUpdateSourceMock.mockReset().mockReturnValue('atomgit')
    setUpdateSourceMock.mockReset()
  })

  it('应注册 app:relaunch / app:getVersion channel', () => {
    registerAppHandlers(makeCtx({}))
    const channels = handleMock.mock.calls.map((c) => c[0])
    expect(channels).toContain('app:relaunch')
    expect(channels).toContain('app:getVersion')
  })

  it('app:gpu-status 注册并透传 collectGpuStatus 结果（只读探针）', async () => {
    const fakeStatus = {
      hardwareAcceleration: { enabled: true, reason: 'default' },
      fallback: { active: false, consecutiveFailures: 0, fallbackVersion: null },
      discretePreference: { mode: 'high-performance', registry: 'set' },
      featureStatus: null,
      gpus: null,
      activeGpu: null,
      electronVersion: '41.0.0',
      platform: 'win32'
    }
    collectGpuStatusMock.mockResolvedValue(fakeStatus)
    registerAppHandlers(makeCtx({}))
    const result = (await getHandler(handleMock, 'app:gpu-status')()) as {
      success: boolean
      data: typeof fakeStatus
    }
    expect(result.success).toBe(true)
    expect(result.data).toEqual(fakeStatus)
    expect(collectGpuStatusMock).toHaveBeenCalledTimes(1)
  })

  it('app:relaunch 调用 app.relaunch + app.quit', async () => {
    registerAppHandlers(makeCtx({}))
    const result = (await getHandler(handleMock, 'app:relaunch')()) as {
      success: true
      data: { relaunching: boolean }
    }
    expect(appRelaunchMock).toHaveBeenCalled()
    expect(appQuitMock).toHaveBeenCalled()
    expect(result.data.relaunching).toBe(true)
  })

  it('app:getVersion 返回 app.getVersion()', async () => {
    appGetVersionMock.mockReturnValue('2.3.0')
    registerAppHandlers(makeCtx({}))
    const result = (await getHandler(handleMock, 'app:getVersion')()) as {
      success: true
      data: string
    }
    expect(result.data).toBe('2.3.0')
  })

  it('更新器未初始化时 app:update:download 返回 IPC_PRECONDITION_FAILED（不再返回 downloading:true）', async () => {
    downloadUpdateMock.mockRejectedValueOnce(AppError.preconditionFailed('updater not initialized'))
    registerAppHandlers(makeCtx({}))
    const result = (await getHandler(handleMock, 'app:update:download')()) as {
      success: boolean
      data?: { downloading: boolean }
      error?: { code: string }
    }
    expect(result.success).toBe(false)
    expect(result.error?.code).toBe(IPC_ERROR_CODES.PRECONDITION_FAILED)
    expect(result.data?.downloading).toBeUndefined()
  })

  it('安装器启动失败时 app:update:install 不得返回 installing:true', async () => {
    quitAndInstallMock.mockRejectedValueOnce(new Error('spawn failed'))
    registerAppHandlers(makeCtx({}))
    const result = (await getHandler(handleMock, 'app:update:install')()) as {
      success: boolean
      data?: { installing: boolean }
      error?: { code: string; message: string }
    }
    expect(result.success).toBe(false)
    expect(result.data?.installing).toBeUndefined()
    expect(result.error?.message).toBe('spawn failed')
  })

  it('注册 app:getUpdateSource / app:setUpdateSource（更新源读写专用通道）', () => {
    registerAppHandlers(makeCtx({}))
    const channels = handleMock.mock.calls.map((c) => c[0])
    expect(channels).toContain('app:getUpdateSource')
    expect(channels).toContain('app:setUpdateSource')
  })

  it('app:getUpdateSource 透传当前源（默认 AtomGit 由主进程裁决，handler 不做默认值兜底）', async () => {
    registerAppHandlers(makeCtx({}))
    const result = (await getHandler(handleMock, 'app:getUpdateSource')()) as {
      success: boolean
      data?: { source: string }
    }
    expect(result.success).toBe(true)
    expect(result.data).toEqual({ source: 'atomgit' })
    expect(getUpdateSourceMock).toHaveBeenCalledTimes(1)
  })

  it('app:setUpdateSource 把入参交给 setUpdateSource，并回显落库结果', async () => {
    registerAppHandlers(makeCtx({}))
    const result = (await getHandler(handleMock, 'app:setUpdateSource')('github')) as {
      success: boolean
      data?: { saved: boolean; source: string }
    }
    expect(result.success).toBe(true)
    expect(result.data).toEqual({ saved: true, source: 'github' })
    expect(setUpdateSourceMock).toHaveBeenCalledWith('github')
  })

  it('落库失败时 app:setUpdateSource 不得返回 saved:true', async () => {
    setUpdateSourceMock.mockImplementationOnce(() => {
      throw AppError.internal('disk full')
    })
    registerAppHandlers(makeCtx({}))
    const result = (await getHandler(handleMock, 'app:setUpdateSource')('atomgit')) as {
      success: boolean
      data?: { saved: boolean }
      error?: { code: string }
    }
    expect(result.success).toBe(false)
    expect(result.data?.saved).toBeUndefined()
    expect(result.error?.code).toBe(IPC_ERROR_CODES.INTERNAL_ERROR)
  })
})
