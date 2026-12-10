/** 主窗口焦点/可见性状态快照，用于系统对话框结束后原样恢复 */
export interface FocusableWindow {
  isDestroyed(): boolean
  isAlwaysOnTop(): boolean
  isVisible(): boolean
  isMinimized(): boolean
  isFocused(): boolean
  setAlwaysOnTop(flag: boolean): void
  moveTop(): void
  focus(): void
  restore(): void
  show(): void
  hide(): void
  minimize(): void
  blur(): void
}

export interface ForegroundState {
  alwaysOnTop: boolean
  visible: boolean
  minimized: boolean
  focused: boolean
}

export function captureForegroundState(win: FocusableWindow): ForegroundState {
  return {
    alwaysOnTop: win.isAlwaysOnTop(),
    visible: win.isVisible(),
    minimized: win.isMinimized(),
    focused: win.isFocused()
  }
}

/**
 * 用户主动触发、但窗口可能在后台（例如网页经插件调用）的系统对话框：
 * 打开前把主窗口带到前台，绕开 Windows 前台锁；结束后恢复原本的置顶/可见/最小化/焦点状态。
 */
export async function runWithForegroundWindow<T>(
  win: FocusableWindow,
  task: () => Promise<T>
): Promise<T> {
  if (win.isDestroyed()) return task()
  const before = captureForegroundState(win)
  if (before.minimized) win.restore()
  if (!before.visible) win.show()
  win.setAlwaysOnTop(true)
  win.moveTop()
  win.focus()
  try {
    return await task()
  } finally {
    if (!win.isDestroyed()) {
      win.setAlwaysOnTop(before.alwaysOnTop)
      if (!before.visible) win.hide()
      else if (before.minimized) win.minimize()
      else if (!before.focused) win.blur()
    }
  }
}
