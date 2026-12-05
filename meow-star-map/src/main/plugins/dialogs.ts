import { dialog, type BrowserWindow } from 'electron'
import type { HealthDecision, HealthTarget } from './health'

/**
 * 主进程弹窗判定：插件超时未响应时询问用户。
 * - 30s 内无确认 → 默认「异常」（插件回滚/禁用）
 * - 弹窗须在主进程执行：此时渲染进程可能已经不可用
 */
export function createDialogTimeoutResolver(
  getWindow: () => BrowserWindow | null,
  decisionTimeoutMs: number
): (target: HealthTarget) => Promise<HealthDecision> {
  return async (target: HealthTarget): Promise<HealthDecision> => {
    const win = getWindow()
    const options = {
      type: 'warning' as const,
      title: '插件无响应',
      message: `插件「${target.name}」启动后未响应`,
      detail:
        target.kind === 'core-ui'
          ? '若判定为异常，将回滚到内置默认界面。30 秒内未确认将按异常处理。'
          : '若判定为异常，将自动禁用该插件。30 秒内未确认将按异常处理。',
      buttons: ['标记为异常', '继续等待'],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    }
    const messageBox = win
      ? dialog.showMessageBox(win, options)
      : dialog.showMessageBox(options)

    const TIMEOUT = Symbol('timeout')
    const timeout = new Promise<typeof TIMEOUT>((resolve) => {
      setTimeout(() => resolve(TIMEOUT), decisionTimeoutMs)
    })

    const winner = await Promise.race([messageBox, timeout])
    if (winner === TIMEOUT) return 'plugin-abnormal'
    return winner.response === 0 ? 'plugin-abnormal' : 'plugin-healthy'
  }
}
