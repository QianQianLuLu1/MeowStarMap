import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { describe, expect, it, vi } from 'vitest'
import OptionsStep from './OptionsStep'
import type { InstallerState } from '../types'

const state = (overrides: Partial<InstallerState> = {}): InstallerState => ({
  installed: true,
  version: '2.5.6',
  installDir: 'C:\\Users\\u\\AppData\\Local\\Programs\\meow-star-map',
  appRunning: false,
  mode: 'upgrade',
  payloadPath: null,
  defaultInstallDir: 'C:\\Users\\u\\AppData\\Local\\Programs\\MeowStarMap',
  silent: false,
  uninstall: false,
  appDataDir: null,
  appDataExists: false,
  certificateInstalled: false,
  ...overrides
})

const renderStep = (overrides: Partial<InstallerState> = {}): void => {
  render(
    <OptionsStep
      state={state(overrides)}
      options={{
        installDir: 'C:\\Users\\u\\AppData\\Local\\Programs\\meow-star-map',
        createDesktopShortcut: true,
        importCertificate: false
      }}
      onBack={vi.fn()}
      onInstall={vi.fn()}
    />
  )
}

describe('OptionsStep 旧代安装提示', () => {
  it('B 代（NSIS 喵星图）默认目录命中时说明迁移与清理动作', () => {
    renderStep({
      installDir: 'C:\\Users\\u\\AppData\\Local\\Programs\\MeowStarMap',
      legacyInstallDir: 'C:\\Users\\u\\AppData\\Local\\Programs\\meow-star-map',
      legacyGeneration: 'nsis'
    })
    expect(screen.getByText(/检测到旧版「喵星图」安装/)).toBeInTheDocument()
    expect(screen.getByText(/meow-star-map/)).toBeInTheDocument()
    expect(screen.getByText(/迁移到/)).toBeInTheDocument()
    expect(screen.getByText(/清理旧目录与卸载项/)).toBeInTheDocument()
  })

  it('旧代装在自定义目录时保持原目录覆盖升级', () => {
    renderStep({
      installDir: 'D:\\Games\\Miao',
      legacyInstallDir: 'D:\\Games\\Miao',
      legacyGeneration: 'nsis'
    })
    expect(screen.getByText(/将在原目录覆盖升级/)).toBeInTheDocument()
  })

  it('A 代（无限暖暖相册管理工具）命中时点名旧产品名', () => {
    renderStep({
      legacyInstallDir: 'C:\\Users\\u\\AppData\\Local\\Programs\\wxnn-photo-manager',
      legacyGeneration: 'wxnn'
    })
    expect(screen.getByText(/无限暖暖相册管理工具/)).toBeInTheDocument()
    expect(screen.getByText(/wxnn-photo-manager/)).toBeInTheDocument()
  })

  it('现役安装（无旧代字段）沿用原有升级文案', () => {
    renderStep({ legacyInstallDir: null, legacyGeneration: null })
    expect(screen.getByText('检测到已有安装，将覆盖升级到新版本；安装目录保持不变。')).toBeInTheDocument()
  })
})
