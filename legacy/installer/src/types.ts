export type InstallerMode = 'install' | 'upgrade' | 'repair' | 'uninstall'

export interface InstallerState {
  installed: boolean
  version: string | null
  installDir: string | null
  appRunning: boolean
  mode: InstallerMode
  payloadPath: string | null
  /** 默认安装目录（输入框兜底） */
  defaultInstallDir: string
  /** 检测到的旧代安装目录（A/B 代）；现役 C 代或未安装时为 null */
  legacyInstallDir?: string | null
  /** 旧代代际：wxnn（无限暖暖相册管理工具）/ nsis（2.5.0–2.5.6） */
  legacyGeneration?: string | null
  /** 是否由更新流程/命令行以静默模式启动（/S、--silent、-s、--updated） */
  silent: boolean
}

export interface InstallOptions {
  installDir: string
  createDesktopShortcut: boolean
  importCertificate: boolean
}

export interface InstallSummary {
  ok: boolean
  mode: InstallerMode
  installDir: string
  version: string
  steps: string[]
  warnings: string[]
}
