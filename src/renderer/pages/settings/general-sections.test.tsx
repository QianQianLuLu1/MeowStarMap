/**
 * @vitest-environment jsdom
 *
 * general-sections.tsx 的域内回归（文件名与源文件同 base，使 npm run verify /
 * .husky/pre-commit 能自动把本文件绑到 general-sections.tsx；此前该源文件无匹配套件）。
 *
 * 钉「批量操作阈值」滑动的提交时机。原实现是裸 `<input type="range">` + 只在 `onMouseUp`
 * 提交，于是**键盘方向键调出来的值永远不会落库**——用户看见数字变了、刷新就回到旧值。
 * 换用设计系统的 SliderControl 后 `onKeyUp` 也走 onCommit，该缺陷顺带修好。
 *
 * 运行：npx vitest run src/renderer/pages/settings/general-sections.test.tsx
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { GeneralFileOpsSection, GeneralStartupSection } from './general-sections'
import { GlobalToastContext } from './shared'

const mockShowMessage = vi.fn()

let settingsGet: ReturnType<typeof vi.fn>
let settingsSet: ReturnType<typeof vi.fn>
let store: Record<string, unknown>

function installElectronApi(persisted: Record<string, unknown> = {}) {
  store = { ...persisted }
  settingsGet = vi.fn((key: string, fallback: unknown) =>
    Promise.resolve(store[key] !== undefined ? store[key] : fallback)
  )
  settingsSet = vi.fn((key: string, value: unknown) => {
    store[key] = value
    // 对齐真实 preload call() 解包后的 handler 返回对象（此前返回 undefined，
    // 掩盖了「部分成功 {saved:false}」「dev skipped」等未检查返回值的缺陷）
    return Promise.resolve({ saved: true })
  })
  ;(window as unknown as { electronAPI: unknown }).electronAPI = {
    settings: { get: settingsGet, set: settingsSet }
  }
}

const getSlider = () => screen.getByRole('slider')

beforeEach(() => {
  installElectronApi()
  mockShowMessage.mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('GeneralFileOpsSection — 批量操作阈值', () => {
  it('(正常) 拖动后 pointerUp 提交当前值', async () => {
    installElectronApi({ 'fileOps.batchThreshold': 10 })
    render(
      <GlobalToastContext.Provider value={mockShowMessage}>
        <GeneralFileOpsSection />
      </GlobalToastContext.Provider>
    )
    await waitFor(() => expect(getSlider()).toBeInTheDocument())

    fireEvent.change(getSlider(), { target: { value: '25' } })
    fireEvent.pointerUp(getSlider())

    await waitFor(() => expect(settingsSet).toHaveBeenCalledWith('fileOps.batchThreshold', 25))
  })

  it('(缺陷回归) 键盘方向键调整后也必须落库——原裸 range 只在 mouseUp 提交，键盘值被静默丢弃', async () => {
    installElectronApi({ 'fileOps.batchThreshold': 10 })
    render(
      <GlobalToastContext.Provider value={mockShowMessage}>
        <GeneralFileOpsSection />
      </GlobalToastContext.Provider>
    )
    await waitFor(() => expect(getSlider()).toBeInTheDocument())

    fireEvent.change(getSlider(), { target: { value: '42' } })
    fireEvent.keyUp(getSlider())

    await waitFor(() => expect(settingsSet).toHaveBeenCalledWith('fileOps.batchThreshold', 42))
  })

  it('(边界) 双击数值不得把阈值重置为最小值 3', async () => {
    // SliderControl 的双击复位优先取 defaultValue，缺省会退到 min=3，
    // 误双击就会静默改掉用户阈值。这里传 defaultValue={当前值}，双击就退化成
    // 「重设同一个值」：既不改状态也不落库。
    // 诚实标注：本用例在换控件前是红的（裸 range 没有任何双击提交路径，waitFor 超时），
    // 但它红的原因是「断言写错了对象」——裸 range 上本就没有双击语义。
    // 因此它的定位是**新代码的边界守卫**（锁住 defaultValue 真的被传了），
    // 真正的红灯是上面 pointerUp / keyUp 两条。
    installElectronApi({ 'fileOps.batchThreshold': 30 })
    render(
      <GlobalToastContext.Provider value={mockShowMessage}>
        <GeneralFileOpsSection />
      </GlobalToastContext.Provider>
    )
    await waitFor(() => expect(getSlider()).toBeInTheDocument())

    fireEvent.doubleClick(getSlider())

    expect(settingsSet).not.toHaveBeenCalledWith('fileOps.batchThreshold', 3)
    // 值必须仍是 30——这条才是 defaultValue 真的传下去的证据
    expect(screen.getByText('30')).toBeInTheDocument()
  })

  it('(边界) 关闭「批量操作阈值」开关后滑动条不再挂载', async () => {
    installElectronApi({ 'fileOps.batchThresholdEnabled': false })
    render(
      <GlobalToastContext.Provider value={mockShowMessage}>
        <GeneralFileOpsSection />
      </GlobalToastContext.Provider>
    )
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: '批量操作阈值' })).toBeInTheDocument()
    )
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
  })
})

describe('GeneralStartupSection — 独显优先开关', () => {
  it('(正常) 读取 auto 偏好 → 关闭态；点击后提交 high-performance', async () => {
    installElectronApi({ 'gpu.discretePreference': 'auto' })
    render(
      <GlobalToastContext.Provider value={mockShowMessage}>
        <GeneralStartupSection />
      </GlobalToastContext.Provider>
    )
    const sw = await screen.findByRole('switch', { name: '优先使用独立显卡' })
    expect(sw).not.toBeChecked()
    fireEvent.click(sw)
    await waitFor(() =>
      expect(settingsSet).toHaveBeenCalledWith('gpu.discretePreference', 'high-performance')
    )
  })

  it('(边界) 无持久化值时默认开启（high-performance，点击切回 auto）', async () => {
    installElectronApi({})
    render(
      <GlobalToastContext.Provider value={mockShowMessage}>
        <GeneralStartupSection />
      </GlobalToastContext.Provider>
    )
    const sw = await screen.findByRole('switch', { name: '优先使用独立显卡' })
    expect(sw).toBeChecked()
    fireEvent.click(sw)
    await waitFor(() => expect(settingsSet).toHaveBeenCalledWith('gpu.discretePreference', 'auto'))
  })
})

describe('GeneralStartupSection — 保存失败回滚', () => {
  it('自动扫描 IPC reject 时回滚并显示错误，不产生未处理 rejection', async () => {
    installElectronApi({ autoScanOnStartup: true })
    settingsSet.mockRejectedValue(new Error('disk full'))
    render(
      <GlobalToastContext.Provider value={mockShowMessage}>
        <GeneralStartupSection />
      </GlobalToastContext.Provider>
    )
    const sw = await screen.findByRole('switch', { name: '启动时自动扫描' })
    fireEvent.click(sw)
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'))
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'))
    await waitFor(() => expect(mockShowMessage).toHaveBeenCalledWith('disk full', 'error'))
  })

  it('独显偏好 IPC reject 时回滚并显示错误', async () => {
    installElectronApi({ 'gpu.discretePreference': 'auto' })
    settingsSet.mockRejectedValue(new Error('registry denied'))
    render(
      <GlobalToastContext.Provider value={mockShowMessage}>
        <GeneralStartupSection />
      </GlobalToastContext.Provider>
    )
    const sw = await screen.findByRole('switch', { name: '优先使用独立显卡' })
    fireEvent.click(sw)
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'))
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'))
    await waitFor(() => expect(mockShowMessage).toHaveBeenCalledWith('registry denied', 'error'))
  })
})

// ===== 缺陷回归：连续两次失败后，回滚只认已确认持久化的值 =====
// 原实现回滚到 `previous`（本次乐观 set 之前的 state）。交错两次切换且两次保存
// 均失败时，第二次的 previous 是第一次切换的**未持久化乐观值**，回填它会让
// UI 显示与持久化状态不一致（持久化 true，UI 却停在 false）。
describe('GeneralStartupSection — 失败回滚只认已持久化值', () => {
  const renderStartup = () =>
    render(
      <GlobalToastContext.Provider value={mockShowMessage}>
        <GeneralStartupSection />
      </GlobalToastContext.Provider>
    )

  it('(缺陷回归) 交错两次点击且两次保存均失败 → 回滚到持久化值，不得回填第一次的乐观值', async () => {
    installElectronApi({ autoScanOnStartup: true })
    let rejectFirst!: (reason: Error) => void
    let rejectSecond!: (reason: Error) => void
    settingsSet
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectFirst = reject
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectSecond = reject
          })
      )
    renderStartup()
    const sw = await screen.findByRole('switch', { name: '启动时自动扫描' })
    await act(async () => {}) // 等 load 完成，confirmed 基线 = 持久化 true
    expect(sw).toBeChecked()

    fireEvent.click(sw) // 乐观 false（seq1），保存 1 挂起
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'))
    fireEvent.click(sw) // 乐观 true（seq2），此时 previous = 未持久化的 false
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'))

    rejectFirst(new Error('fail-1')) // seq1 已被超越：静默，不回滚
    rejectSecond(new Error('fail-2')) // seq2 最新：回滚——只许回到持久化 true
    await waitFor(() => expect(mockShowMessage).toHaveBeenCalledWith('fail-2', 'error'))
    expect(mockShowMessage).not.toHaveBeenCalledWith('fail-1', 'error')
    await act(async () => {}) // 冲刷回滚 setState
    // 修复前：回填第一次的乐观值 false（UI 与持久化不一致）；修复后：回到持久化 true
    expect(sw).toHaveAttribute('aria-checked', 'true')
  })

  it('(重试) 失败回滚后再拨一次成功 → UI 与持久化一致，不回滚', async () => {
    installElectronApi({ autoScanOnStartup: true })
    settingsSet.mockRejectedValueOnce(new Error('disk full')).mockResolvedValueOnce({ saved: true })
    renderStartup()
    const sw = await screen.findByRole('switch', { name: '启动时自动扫描' })
    await act(async () => {})

    fireEvent.click(sw) // 乐观 false → 保存失败 → 回滚 true
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'))
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'))
    await waitFor(() => expect(mockShowMessage).toHaveBeenCalledWith('disk full', 'error'))

    fireEvent.click(sw) // 重试：再拨到 false，这次保存成功
    await waitFor(() => expect(settingsSet).toHaveBeenCalledTimes(2))
    await act(async () => {})
    expect(sw).toHaveAttribute('aria-checked', 'false') // 最终成功：保持新值
  })

  it('(一致性) 交错点击：旧保存成功、新保存失败 → 回滚到旧保存已确认的值', async () => {
    installElectronApi({ autoScanOnStartup: true })
    let resolveFirst!: (v: unknown) => void
    let rejectSecond!: (reason: Error) => void
    settingsSet
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectSecond = reject
          })
      )
    renderStartup()
    const sw = await screen.findByRole('switch', { name: '启动时自动扫描' })
    await act(async () => {})

    fireEvent.click(sw) // 乐观 false（seq1）
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'))
    fireEvent.click(sw) // 乐观 true（seq2）
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'))

    resolveFirst({ saved: true }) // 保存 1 落盘 false → 已确认持久化值变为 false
    rejectSecond(new Error('fail-2')) // 保存 2 失败 → 回滚到已确认的 false
    await waitFor(() => expect(mockShowMessage).toHaveBeenCalledWith('fail-2', 'error'))
    await act(async () => {})
    // UI 与持久化（false）一致
    expect(sw).toHaveAttribute('aria-checked', 'false')
  })
})

// ===== 本次需求：设置板块「开机自启动」开关（默认开启）=====
describe('GeneralStartupSection — 开机自启动开关', () => {
  const renderStartup = () =>
    render(
      <GlobalToastContext.Provider value={mockShowMessage}>
        <GeneralStartupSection />
      </GlobalToastContext.Provider>
    )

  it('G1 回归：开关默认开，点击后写 launchAtLogin=false', async () => {
    renderStartup()
    const sw = await screen.findByRole('switch', { name: '开机自启动' })
    expect(sw).toBeChecked()
    fireEvent.click(sw)
    await waitFor(() => expect(settingsSet).toHaveBeenCalledWith('launchAtLogin', false))
  })

  it('G2 边界：无持久化值默认开启；持久化 false 时显示关闭', async () => {
    installElectronApi({})
    const first = renderStartup()
    expect(await screen.findByRole('switch', { name: '开机自启动' })).toBeChecked()
    first.unmount()

    installElectronApi({ launchAtLogin: false })
    renderStartup()
    const sw = await screen.findByRole('switch', { name: '开机自启动' })
    await waitFor(() => expect(sw).not.toBeChecked())
  })

  it('G3 异常：持久化失败回滚为开启态', async () => {
    installElectronApi()
    settingsSet.mockImplementation((key: string, value: unknown) => {
      if (key === 'launchAtLogin') {
        void value
        return Promise.reject(new Error('disk full'))
      }
      return Promise.resolve()
    })
    renderStartup()
    const sw = await screen.findByRole('switch', { name: '开机自启动' })
    fireEvent.click(sw)
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'))
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'))
    // F22：错误反馈走全局 Toast，文案取 AppError 口径的用户可读消息（非 "Error: …" 全串），
    // 且以 error 级别呈现（此前 String(err) 落成默认 success 绿 toast）
    await waitFor(() => expect(mockShowMessage).toHaveBeenCalledWith('disk full', 'error'))
  })

  it('G8 边界：旧保存失败不得回滚较新的成功保存', async () => {
    installElectronApi()
    let rejectOld!: (reason: Error) => void
    settingsSet
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            rejectOld = reject
          })
      )
      .mockResolvedValueOnce({ saved: true })
    renderStartup()
    const sw = await screen.findByRole('switch', { name: '开机自启动' })
    fireEvent.click(sw)
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'))
    fireEvent.click(sw)
    await waitFor(() => expect(settingsSet).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'))
    rejectOld(new Error('late failure'))
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'))
    expect(mockShowMessage).not.toHaveBeenCalledWith('late failure', 'error')
  })

  it('G4 边界：settings.get 返回 null 脏值时开关仍与默认值一致（开启）', async () => {
    installElectronApi({ launchAtLogin: null })
    renderStartup()
    const sw = await screen.findByRole('switch', { name: '开机自启动' })
    await waitFor(() => expect(sw).toBeChecked())
  })

  it('G5 异常：IPC 返回 {saved:false} 部分成功时必须回滚并给 error toast', async () => {
    installElectronApi()
    settingsSet.mockImplementation(() => Promise.resolve({ saved: false }))
    renderStartup()
    const sw = await screen.findByRole('switch', { name: '开机自启动' })
    fireEvent.click(sw)
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'))
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'))
    await waitFor(() =>
      expect(mockShowMessage).toHaveBeenCalledWith('开机自启动设置保存失败，请重试', 'error')
    )
  })

  it('G6 边界：dev skipped 态必须给专门 info 提示，不得显示成功或 error toast', async () => {
    installElectronApi()
    settingsSet.mockImplementation(() =>
      Promise.resolve({ saved: true, synced: false, skipped: 'dev' })
    )
    renderStartup()
    const sw = await screen.findByRole('switch', { name: '开机自启动' })
    fireEvent.click(sw)
    await waitFor(() => expect(settingsSet).toHaveBeenCalledWith('launchAtLogin', false))
    await waitFor(() =>
      expect(mockShowMessage).toHaveBeenCalledWith('开发模式不修改系统启动项，设置已保存', 'info')
    )
    const calls = mockShowMessage.mock.calls as unknown[][]
    expect(calls.some((c) => c.length === 1)).toBe(false)
    expect(calls.some((c) => c.length >= 2)).toBe(true)
    expect(calls.some((c) => c[1] === 'error')).toBe(false)
    expect(calls).toHaveLength(1)
  })

  it('G6b 边界（红测）：synced:false 但缺 skipped 属契约漂移，不得误报 dev 提示', async () => {
    installElectronApi()
    settingsSet.mockImplementation(() => Promise.resolve({ saved: true, synced: false }))
    renderStartup()
    const sw = await screen.findByRole('switch', { name: '开机自启动' })
    fireEvent.click(sw)
    await waitFor(() => expect(settingsSet).toHaveBeenCalledWith('launchAtLogin', false))
    await waitFor(() => expect(mockShowMessage).toHaveBeenCalled())
    const calls = mockShowMessage.mock.calls as unknown[][]
    expect(calls.some((c) => c[1] === 'error')).toBe(false)
    expect(mockShowMessage).not.toHaveBeenCalledWith('开发模式不修改系统启动项，设置已保存', 'info')
  })

  it('G7 异常：settings.get reject 不得产生未处理 rejection，四个开关保持默认态且卸载后不 setState', async () => {
    installElectronApi()
    settingsGet.mockImplementation(() => Promise.reject(new Error('IPC down')))
    const view = renderStartup()
    for (const name of ['开机自启动', '启动时自动扫描', 'GPU 硬件加速', '优先使用独立显卡']) {
      expect(await screen.findByRole('switch', { name })).toBeChecked()
    }
    await waitFor(() => expect(mockShowMessage).toHaveBeenCalledWith(expect.any(String), 'error'))
    const callCount = mockShowMessage.mock.calls.length
    view.unmount()
    await Promise.resolve()
    expect(mockShowMessage.mock.calls.length).toBe(callCount)
  })
})
