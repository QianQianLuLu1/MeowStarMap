import { useEffect, useRef, useState } from 'react'
import { closeInstaller, detectState, startInstall, startUninstall } from './api'
import type {
  InstallOptions,
  InstallSummary,
  InstallerState,
  UninstallOptions,
  UninstallSummary
} from './types'
import WelcomeStep from './steps/WelcomeStep'
import OptionsStep, { isUsablePath } from './steps/OptionsStep'
import ProgressStep from './steps/ProgressStep'
import FailureStep from './steps/FailureStep'
import FinishStep from './steps/FinishStep'
import UninstallStep from './steps/UninstallStep'
import UninstallFinishStep from './steps/UninstallFinishStep'

export const STEP_TITLES = ['欢迎', '安装选项', '正在安装', '完成'] as const
const UNINSTALL_STEP_TITLES = ['确认卸载', '正在卸载', '完成'] as const

const DEFAULT_OPTIONS: InstallOptions = {
  installDir: '',
  createDesktopShortcut: true,
  importCertificate: true
}

const DEFAULT_UNINSTALL_OPTIONS: UninstallOptions = {
  removeCertificate: true,
  removeUserData: false
}

const App = (): React.JSX.Element => {
  const [step, setStep] = useState(0)
  const [state, setState] = useState<InstallerState | null>(null)
  const [options, setOptions] = useState<InstallOptions>(DEFAULT_OPTIONS)
  const [uninstallOptions, setUninstallOptions] =
    useState<UninstallOptions>(DEFAULT_UNINSTALL_OPTIONS)
  const [summary, setSummary] = useState<InstallSummary | null>(null)
  const [uninstallSummary, setUninstallSummary] = useState<UninstallSummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const silentStarted = useRef(false)

  const uninstallMode = state?.uninstall ?? false

  const runInstall = async (opts: InstallOptions): Promise<void> => {
    setOptions(opts)
    setStep(2)
    setError(null)
    try {
      const result = await startInstall(opts)
      setSummary(result)
      setStep(3)
    } catch (err: unknown) {
      setError(String(err))
    }
  }

  const runUninstall = async (opts: UninstallOptions): Promise<void> => {
    setUninstallOptions(opts)
    setStep(1)
    setError(null)
    try {
      const result = await startUninstall(opts)
      setUninstallSummary(result)
      setStep(2)
    } catch (err: unknown) {
      setError(String(err))
    }
  }

  useEffect(() => {
    detectState()
      .then((s) => {
        setState(s)
        const usableDir = s.installDir !== null && isUsablePath(s.installDir) ? s.installDir : null
        setOptions((prev) => ({
          ...prev,
          installDir: usableDir ?? s.defaultInstallDir ?? ''
        }))
        setUninstallOptions({
          removeCertificate: s.certificateInstalled,
          removeUserData: false
        })
      })
      .catch((err: unknown) => setError(String(err)))
  }, [])

  useEffect(() => {
    if (state === null || state.uninstall || !state.silent || silentStarted.current) {
      return
    }
    silentStarted.current = true
    void runInstall({
      installDir: state.installDir ?? state.defaultInstallDir ?? '',
      createDesktopShortcut: true,
      importCertificate: true
    })
  }, [state])

  const modeLabel = uninstallMode
    ? '卸载'
    : state?.mode === 'upgrade'
      ? '覆盖安装'
      : state?.mode === 'repair'
        ? '修复安装'
        : '全新安装'
  const stepTitles = uninstallMode ? UNINSTALL_STEP_TITLES : STEP_TITLES

  const handleBack = (): void => {
    setError(null)
    setStep(0)
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">喵</div>
          <div>
            <div className="brand-title">喵星图</div>
            <div className="brand-sub">MeowStarMap</div>
          </div>
        </div>
        {state !== null && <div className="mode-pill">{modeLabel}</div>}
        {state !== null && (
          <ol className="steps">
            {stepTitles.map((title, index) => (
              <li key={title} className={index === step ? 'active' : index < step ? 'done' : ''}>
                <span className="dot">{index < step ? '✓' : index + 1}</span>
                <span>{title}</span>
              </li>
            ))}
          </ol>
        )}
        {state !== null && (
          <div className="sidebar-foot">
            {state.installed ? `当前版本 ${state.version ?? '未知'}` : '尚未安装'}
          </div>
        )}
      </aside>

      <main className="panel">
        {state === null && error === null && <p className="lead">正在读取安装信息…</p>}
        {state === null && error !== null && (
          <div>
            <h1>无法读取安装信息</h1>
            <div className="failure-error">{error}</div>
            <div className="actions">
              <button type="button" className="ghost" onClick={() => void closeInstaller()}>
                关闭
              </button>
            </div>
          </div>
        )}

        {state !== null && !uninstallMode && (
          <>
            {step === 0 && <WelcomeStep state={state} error={error} onNext={() => setStep(1)} />}
            {step === 1 && (
              <OptionsStep
                state={state}
                options={options}
                onBack={() => setStep(0)}
                onInstall={(opts) => void runInstall(opts)}
              />
            )}
            {step === 2 && error === null && <ProgressStep />}
            {step === 2 && error !== null && <FailureStep error={error} onBack={() => setStep(1)} />}
            {step === 3 && summary !== null && (
              <FinishStep
                summary={summary}
                silent={state.silent}
                onClose={() => void closeInstaller()}
              />
            )}
          </>
        )}

        {state !== null && uninstallMode && (
          <>
            {step === 0 && (
              <UninstallStep
                state={state}
                options={uninstallOptions}
                onCancel={() => void closeInstaller()}
                onUninstall={(opts) => void runUninstall(opts)}
              />
            )}
            {step === 1 && error === null && <ProgressStep mode="uninstall" />}
            {step === 1 && error !== null && (
              <FailureStep error={error} mode="uninstall" onBack={handleBack} />
            )}
            {step === 2 && uninstallSummary !== null && (
              <UninstallFinishStep
                summary={uninstallSummary}
                onClose={() => void closeInstaller()}
              />
            )}
          </>
        )}
      </main>
    </div>
  )
}

export default App
