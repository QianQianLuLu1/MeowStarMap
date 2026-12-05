import { useEffect, useState, type ReactNode } from 'react'
import { invoke } from '@shared/plugin-sdk'

interface DiagnosticsPaths {
  logsDir: string
  crashDir: string
  userDataDir: string
}

export function DiagnosticsPage() {
  const [paths, setPaths] = useState<DiagnosticsPaths | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    invoke('diagnostics:get', undefined)
      .then(setPaths)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [])

  const open = async (target: 'logs' | 'crashes' | 'userData'): Promise<void> => {
    try {
      await invoke('diagnostics:open', { target })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const clearCrashes = async (): Promise<void> => {
    setError(null)
    try {
      const result = await invoke('diagnostics:clear-crashes', undefined)
      setNotice(`已清理崩溃转储 ${result.cleared} 项`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const row = (label: string, value: string, target: 'logs' | 'crashes' | 'userData'): ReactNode => (
    <div className="flex items-start justify-between gap-4 border-b border-line py-3 last:border-b-0">
      <div className="min-w-0">
        <p className="text-xs text-ink">{label}</p>
        <p className="mt-0.5 break-all text-[11px] text-ink-3">{value}</p>
      </div>
      <button
        type="button"
        onClick={() => void open(target)}
        className="h-7 shrink-0 rounded-md border border-[var(--border-strong)] px-2 text-[11px] text-ink-2 hover:bg-hover"
      >
        打开
      </button>
    </div>
  )

  return (
    <section className="flex h-full flex-col gap-4 overflow-y-auto p-5">
      <header>
        <h1 className="text-lg font-semibold text-ink">诊断</h1>
        <p className="mt-1 text-xs text-ink-2">
          日志与崩溃转储只保存在本机；崩溃转储不会自动上传。
        </p>
      </header>

      {error && (
        <div className="rounded-md border border-danger/40 bg-[var(--danger-bg)] px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}
      {notice && <p className="text-[11px] text-accent-deep">{notice}</p>}

      {paths && (
        <div className="rounded-xl border border-line bg-surface px-4">
          {row('主进程日志', paths.logsDir, 'logs')}
          {row('崩溃转储', paths.crashDir, 'crashes')}
          {row('用户数据', paths.userDataDir, 'userData')}
        </div>
      )}

      <div>
        <button
          type="button"
          onClick={() => void clearCrashes()}
          className="h-7 rounded-md border border-[var(--border-strong)] px-2 text-[11px] text-ink-2 hover:bg-hover hover:text-danger"
        >
          清空崩溃转储
        </button>
      </div>
    </section>
  )
}
