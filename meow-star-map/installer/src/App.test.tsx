import { fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

const mocks = vi.hoisted(() => ({
  closeInstaller: vi.fn(),
  detectState: vi.fn(),
  getInstallLog: vi.fn(),
  startInstall: vi.fn(),
  startUninstall: vi.fn()
}))

vi.mock('./api', () => mocks)
vi.mock('./steps/ProgressStep', () => ({ default: () => null }))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getInstallLog.mockResolvedValue([])
  mocks.detectState.mockResolvedValue({
    installed: false,
    version: null,
    installDir: null,
    appRunning: false,
    mode: 'install',
    payloadPath: 'payload.zip',
    defaultInstallDir: 'C:\\Apps\\MeowStarMap',
    silent: false,
    uninstall: false,
    appDataDir: null,
    appDataExists: false,
    certificateInstalled: false
  })
})

describe('App', () => {
  it('已安装的 Unicode 自定义目录必须被保留，不得回落到默认目录', async () => {
    mocks.detectState.mockResolvedValue({
      installed: true,
      version: '2.5.7',
      installDir: 'C:\\用户\\喵星图',
      appRunning: false,
      mode: 'upgrade',
      payloadPath: 'payload.zip',
      defaultInstallDir: 'C:\\Apps\\MeowStarMap',
      silent: false,
      uninstall: false,
      appDataDir: null,
      appDataExists: false,
      certificateInstalled: false
    })
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: '开始安装' }))

    expect(await screen.findByDisplayValue('C:\\用户\\喵星图')).toBeInTheDocument()
  })

  it('侧栏与欢迎页统一使用应用图标而非文字占位或旧副本', async () => {
    render(<App />)

    expect(await screen.findByAltText('喵星图')).toBeInTheDocument()
    const mark = document.querySelector('.brand-mark')
    expect(mark?.tagName).toBe('IMG')
    expect(mark?.getAttribute('src')).toContain('app-64')
  })

  it('提交点后的失败不得再声称已回滚到安装前状态', async () => {
    mocks.startInstall.mockRejectedValue(new Error('写入注册表失败'))
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: '开始安装' }))
    await screen.findByDisplayValue('C:\\Apps\\MeowStarMap')
    fireEvent.click(screen.getByRole('button', { name: '开始安装' }))

    await screen.findByText(/写入注册表失败/)
    expect(screen.queryByText(/已回滚到安装前状态/)).not.toBeInTheDocument()
  })

  it('安装失败后直接进入失败页，返回按钮可见且不再残留取消按钮', async () => {
    mocks.startInstall.mockRejectedValue(new Error('备份旧版本失败'))
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: '开始安装' }))
    await screen.findByDisplayValue('C:\\Apps\\MeowStarMap')
    fireEvent.click(screen.getByRole('button', { name: '开始安装' }))

    expect(await screen.findByRole('button', { name: '返回安装选项' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '取消安装' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '返回安装选项' }))
    expect(await screen.findByDisplayValue('C:\\Apps\\MeowStarMap')).toBeInTheDocument()
  })
})
