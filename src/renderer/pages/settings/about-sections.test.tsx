/**
 * @vitest-environment jsdom
 *
 * AboutInfoSection「检查更新」入口的错误分流、API 缺席兜底，以及 2026-12-03 新增的
 * 更新源选择控件（默认 AtomGit / 切换持久化 / 失败回滚 / 兜底跳转随源）。
 * 观测面：window.electronAPI.app.* / shell.openExternal 与 GlobalToastContext 的 showMessage。
 * i18n mock 让 t() 原样返回 key，断言直接落在既有 i18n key 上（不硬编码中文）。
 *
 * 运行：npx vitest run src/renderer/pages/settings/about-sections.test.tsx
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { AboutInfoSection, AboutLicenseSection } from './about-sections'
import { GlobalToastContext } from './shared'

// t 返回 key：文案值由 locale 文件与 i18n:guard 保证，本套件只钉「用了哪个 key」
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } })
}))

const ATOMGIT_RELEASES_URL = 'https://atomgit.com/gcw_UrA9sdDn/MeowStarMap/releases'
const GITHUB_RELEASES_URL = 'https://github.com/QianQianLuLu1/MeowStarMap/releases'
const FAIL_KEY = 'settings.about.updateSourceUnavailable'
const SWITCH_FAIL_KEY = 'settings.about.updateSourceSwitchFailed'

const openExternalMock = vi.fn(async () => undefined)
const showMessageMock = vi.fn()
let checkUpdateMock: ReturnType<typeof vi.fn>
let getUpdateSourceMock: ReturnType<typeof vi.fn>
let setUpdateSourceMock: ReturnType<typeof vi.fn>

/** 覆盖 setup.ts 注入的 Proxy 占位；withCheckUpdate/withSourceApi=false 复刻 API 缺席边界 */
function installApi(
  options: { withCheckUpdate?: boolean; withSourceApi?: boolean; source?: string } = {}
): void {
  const { withCheckUpdate = true, withSourceApi = true, source = 'atomgit' } = options
  checkUpdateMock = vi.fn(async () => ({ checking: true }))
  getUpdateSourceMock = vi.fn(async () => ({ source }))
  setUpdateSourceMock = vi.fn(async (next: string) => ({ saved: true, source: next }))
  const app: Record<string, unknown> = { getVersion: vi.fn(async () => '2.5.7-beta') }
  if (withCheckUpdate) app.checkUpdate = checkUpdateMock
  if (withSourceApi) {
    app.getUpdateSource = getUpdateSourceMock
    app.setUpdateSource = setUpdateSourceMock
  }
  ;(window as unknown as { electronAPI: unknown }).electronAPI = {
    app,
    shell: { openExternal: openExternalMock }
  }
}

function renderSection(): void {
  render(
    <GlobalToastContext.Provider value={showMessageMock}>
      <AboutInfoSection />
    </GlobalToastContext.Provider>
  )
}

function clickCheckUpdate(): void {
  fireEvent.click(screen.getByText('settings.about.checkUpdate'))
}

function clickSource(labelKey: string): void {
  fireEvent.click(screen.getByText(labelKey))
}

function ipcError(code: string): Error {
  return Object.assign(new Error('boom'), { code })
}

beforeEach(() => {
  openExternalMock.mockClear()
  showMessageMock.mockClear()
  installApi()
})

describe('AboutInfoSection —— 检查更新的错误分流与 API 缺席兜底', () => {
  it('(正常) checkUpdate 成功 ⇒ 不跳官网、不弹提示', async () => {
    renderSection()
    clickCheckUpdate()

    await waitFor(() => expect(checkUpdateMock).toHaveBeenCalledTimes(1))
    expect(openExternalMock).not.toHaveBeenCalled()
    expect(showMessageMock).not.toHaveBeenCalled()
  })

  it('(分流回归锁) IPC_PRECONDITION_FAILED ⇒ 兜底打开当前源的 releases 页（默认 AtomGit）', async () => {
    checkUpdateMock.mockRejectedValue(ipcError('IPC_PRECONDITION_FAILED'))
    renderSection()
    clickCheckUpdate()

    await waitFor(() => expect(openExternalMock).toHaveBeenCalledWith(ATOMGIT_RELEASES_URL))
    expect(showMessageMock).not.toHaveBeenCalled()
  })

  it('(分流) 选 GitHub 后 IPC_PRECONDITION_FAILED ⇒ 兜底改跳 GitHub releases 页', async () => {
    installApi({ source: 'github' })
    checkUpdateMock.mockRejectedValue(ipcError('IPC_PRECONDITION_FAILED'))
    renderSection()

    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'settings.about.updateSourceGithub' })).toBeChecked()
    )
    clickCheckUpdate()

    await waitFor(() => expect(openExternalMock).toHaveBeenCalledWith(GITHUB_RELEASES_URL))
  })

  it('(缺陷) IPC_INTERNAL_ERROR ⇒ 不跳官网，给可见错误提示', async () => {
    checkUpdateMock.mockRejectedValue(ipcError('IPC_INTERNAL_ERROR'))
    renderSection()
    clickCheckUpdate()

    await waitFor(() => expect(showMessageMock).toHaveBeenCalledWith(FAIL_KEY, 'error'))
    expect(openExternalMock).not.toHaveBeenCalled()
  })

  it('(边界) checkUpdate API 缺席 ⇒ 给可见兜底，不得静默无反应', async () => {
    installApi({ withCheckUpdate: false })
    renderSection()
    clickCheckUpdate()

    await waitFor(() => expect(showMessageMock).toHaveBeenCalledWith(FAIL_KEY, 'error'))
    expect(openExternalMock).not.toHaveBeenCalled()
  })
})

describe('AboutInfoSection —— 更新源选择控件（2026-12-03）', () => {
  it('(正常) 默认选中 AtomGit，并回显主进程的当前源', async () => {
    renderSection()

    await waitFor(() => expect(getUpdateSourceMock).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('radio', { name: 'settings.about.updateSourceAtomgit' })).toBeChecked()
    expect(
      screen.getByRole('radio', { name: 'settings.about.updateSourceGithub' })
    ).not.toBeChecked()
  })

  it('(正常) 切到 GitHub ⇒ 通知主进程 + 成功 toast（文案带源名）', async () => {
    renderSection()
    await waitFor(() =>
      expect(
        screen.getByRole('radio', { name: 'settings.about.updateSourceAtomgit' })
      ).toBeChecked()
    )

    clickSource('settings.about.updateSourceGithub')

    await waitFor(() => expect(setUpdateSourceMock).toHaveBeenCalledWith('github'))
    // t 被 mock 成「原样返回 key」，故插值参数（{{source}}）不在断言面；文案值由 locale 保证
    expect(showMessageMock).toHaveBeenCalledWith('settings.about.updateSourceSwitched', 'success')
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'settings.about.updateSourceGithub' })).toBeChecked()
    )
  })

  it('(异常) 切换失败 ⇒ 错误 toast，且选中态回滚到原值（不得显示已切换）', async () => {
    setUpdateSourceMock.mockRejectedValueOnce(ipcError('IPC_INTERNAL_ERROR'))
    renderSection()
    await waitFor(() =>
      expect(
        screen.getByRole('radio', { name: 'settings.about.updateSourceAtomgit' })
      ).toBeChecked()
    )

    clickSource('settings.about.updateSourceGithub')

    await waitFor(() => expect(showMessageMock).toHaveBeenCalledWith(SWITCH_FAIL_KEY, 'error'))
    expect(screen.getByRole('radio', { name: 'settings.about.updateSourceAtomgit' })).toBeChecked()
    expect(
      screen.getByRole('radio', { name: 'settings.about.updateSourceGithub' })
    ).not.toBeChecked()
  })

  it('(边界) 源 API 缺席 ⇒ 仍显示 AtomGit 默认选中，点切换给可见错误提示', async () => {
    installApi({ withSourceApi: false })
    renderSection()

    const atomgit = screen.getByRole('radio', { name: 'settings.about.updateSourceAtomgit' })
    expect(atomgit).toBeChecked()

    clickSource('settings.about.updateSourceGithub')

    await waitFor(() => expect(showMessageMock).toHaveBeenCalledWith(FAIL_KEY, 'error'))
  })
})

describe('AboutLicenseSection 上游署名与版权声明回归', () => {
  beforeEach(() => {
    installApi()
  })

  it('「致谢与开源协议」页列出 nikki_albums 条目并展示上游版权原文键', async () => {
    render(
      <GlobalToastContext.Provider value={showMessageMock}>
        <AboutLicenseSection />
      </GlobalToastContext.Provider>
    )
    // t() 返回 key：断言落在 i18n 键上，文案值由 locale 文件与值守卫保证。
    // waitFor 同时吸收 getVersion() 的异步 setState，避免 act(...) 警告。
    await waitFor(() => expect(screen.getByText('nikki_albums')).toBeInTheDocument())
    expect(screen.getByText('settings.about.upstreamCopyright')).toBeInTheDocument()
    expect(screen.getByText('settings.about.upstreamCopyrightNote')).toBeInTheDocument()
  })

  it('展开 nikki_albums 条目时显示描述键与仓库回链', async () => {
    render(
      <GlobalToastContext.Provider value={showMessageMock}>
        <AboutLicenseSection />
      </GlobalToastContext.Provider>
    )
    await waitFor(() => expect(screen.getByText('nikki_albums')).toBeInTheDocument())
    fireEvent.click(screen.getByText('nikki_albums'))
    expect(screen.getByText('settings.about.depDesc.nikkiAlbums')).toBeInTheDocument()
    expect(screen.getByText('https://github.com/RanAxro/nikki_albums')).toBeInTheDocument()
  })

  // 审查修复（2026-11-11）：本轮新增运行时依赖 Leaflet / protobufjs 须入致谢表
  it('运行时依赖表列出 leaflet 与 protobufjs 条目并可展开描述', async () => {
    render(
      <GlobalToastContext.Provider value={showMessageMock}>
        <AboutLicenseSection />
      </GlobalToastContext.Provider>
    )
    await waitFor(() => expect(screen.getByText('leaflet')).toBeInTheDocument())
    expect(screen.getByText('protobufjs')).toBeInTheDocument()
    fireEvent.click(screen.getByText('leaflet'))
    expect(screen.getByText('settings.about.depDesc.leaflet')).toBeInTheDocument()
    fireEvent.click(screen.getByText('protobufjs'))
    expect(screen.getByText('settings.about.depDesc.protobufjs')).toBeInTheDocument()
  })
})
