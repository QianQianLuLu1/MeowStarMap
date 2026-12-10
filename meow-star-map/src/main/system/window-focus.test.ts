import { describe, expect, it, vi } from 'vitest'
import { runWithForegroundWindow, type FocusableWindow } from './window-focus'

function fakeWindow(
  overrides: Partial<FocusableWindow> & {
    destroyed?: boolean
    alwaysOnTop?: boolean
    visible?: boolean
    minimized?: boolean
    focused?: boolean
  } = {}
) {
  const win = {
    destroyed: overrides.destroyed ?? false,
    alwaysOnTop: overrides.alwaysOnTop ?? false,
    visible: overrides.visible ?? true,
    minimized: overrides.minimized ?? false,
    focused: overrides.focused ?? true,
    isDestroyed: vi.fn(() => win.destroyed),
    isAlwaysOnTop: vi.fn(() => win.alwaysOnTop),
    isVisible: vi.fn(() => win.visible),
    isMinimized: vi.fn(() => win.minimized),
    isFocused: vi.fn(() => win.focused),
    setAlwaysOnTop: vi.fn((flag: boolean) => {
      win.alwaysOnTop = flag
    }),
    moveTop: vi.fn(),
    focus: vi.fn(() => {
      win.focused = true
    }),
    restore: vi.fn(() => {
      win.minimized = false
    }),
    show: vi.fn(() => {
      win.visible = true
    }),
    hide: vi.fn(() => {
      win.visible = false
    }),
    minimize: vi.fn(() => {
      win.minimized = true
    }),
    blur: vi.fn(() => {
      win.focused = false
    })
  }
  return win
}

describe('runWithForegroundWindow', () => {
  it('前台可见窗口：只临时置顶，结束后不改变状态', async () => {
    const win = fakeWindow()
    const result = await runWithForegroundWindow(win, async () => 'ok')
    expect(result).toBe('ok')
    expect(win.show).not.toHaveBeenCalled()
    expect(win.restore).not.toHaveBeenCalled()
    expect(win.blur).not.toHaveBeenCalled()
    expect(win.hide).not.toHaveBeenCalled()
    expect(win.setAlwaysOnTop.mock.calls).toEqual([[true], [false]])
    expect(win.moveTop).toHaveBeenCalled()
    expect(win.focus).toHaveBeenCalled()
  })

  it('原本隐藏：结束后重新隐藏', async () => {
    const win = fakeWindow({ visible: false, focused: false })
    await runWithForegroundWindow(win, async () => null)
    expect(win.show).toHaveBeenCalled()
    expect(win.hide).toHaveBeenCalled()
    expect(win.blur).not.toHaveBeenCalled()
  })

  it('原本最小化：结束后恢复最小化', async () => {
    const win = fakeWindow({ minimized: true, focused: false })
    await runWithForegroundWindow(win, async () => null)
    expect(win.restore).toHaveBeenCalled()
    expect(win.minimize).toHaveBeenCalled()
    expect(win.hide).not.toHaveBeenCalled()
  })

  it('原本在后台：结束后交还焦点', async () => {
    const win = fakeWindow({ focused: false })
    await runWithForegroundWindow(win, async () => null)
    expect(win.blur).toHaveBeenCalled()
  })

  it('保留原本的置顶状态', async () => {
    const win = fakeWindow({ alwaysOnTop: true })
    await runWithForegroundWindow(win, async () => null)
    expect(win.alwaysOnTop).toBe(true)
    expect(win.setAlwaysOnTop.mock.calls).toEqual([[true], [true]])
  })

  it('任务抛错也恢复窗口状态并向外抛出', async () => {
    const win = fakeWindow({ focused: false })
    await expect(
      runWithForegroundWindow(win, async () => {
        throw new Error('dialog failed')
      })
    ).rejects.toThrow('dialog failed')
    expect(win.setAlwaysOnTop).toHaveBeenLastCalledWith(false)
    expect(win.blur).toHaveBeenCalled()
  })

  it('窗口已销毁时直接执行任务', async () => {
    const win = fakeWindow({ destroyed: true })
    await runWithForegroundWindow(win, async () => null)
    expect(win.setAlwaysOnTop).not.toHaveBeenCalled()
    expect(win.focus).not.toHaveBeenCalled()
  })
})
