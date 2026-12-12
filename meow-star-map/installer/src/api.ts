import { invoke } from '@tauri-apps/api/core'
import type {
  InstallOptions,
  InstallSummary,
  InstallerState,
  UninstallOptions,
  UninstallSummary
} from './types'

/** 读取当前安装状态（是否已安装、版本、目录、应用是否在运行、推断模式）。 */
export function detectState(): Promise<InstallerState> {
  return invoke<InstallerState>('detect_state')
}

/** 读取安装进度的最新快照（事件通道不可用时的兜底轮询）。 */
export function getInstallProgress(): Promise<{
  percent: number
  message: string
  cancellable?: boolean
}> {
  return invoke<{ percent: number; message: string; cancellable?: boolean }>('get_install_progress')
}

/** 读取本次安装的日志（逐行）。 */
export function getInstallLog(): Promise<string[]> {
  return invoke<string[]>('get_install_log')
}

/** 执行安装/覆盖升级；返回执行日志。 */
export function startInstall(options: InstallOptions): Promise<InstallSummary> {
  return invoke<InstallSummary>('start_install', { options })
}

/** 取消当前安装任务（协作式）。 */
export function cancelInstall(): Promise<void> {
  return invoke<void>('cancel_install')
}

/** 执行卸载；返回执行记录与警告。 */
export function startUninstall(options: UninstallOptions): Promise<UninstallSummary> {
  return invoke<UninstallSummary>('start_uninstall', { options })
}

/** 关闭安装器进程（避免只关 WebView 留下白屏窗口）。 */
export function closeInstaller(): Promise<void> {
  return invoke<void>('close_installer')
}

/** 安装完成后启动应用。 */
export function launchApp(): Promise<void> {
  return invoke<void>('launch_app')
}

/** 打开系统目录选择器，返回选中的安装目录（取消时为 null）。 */
export async function pickInstallDir(current: string): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog')
  const selected = await open({
    directory: true,
    multiple: false,
    defaultPath: current.trim() === '' ? undefined : current
  })
  return typeof selected === 'string' ? selected : null
}
