import { useEffect, useState } from 'react'
import type { PluginInfo } from '@shared/contracts/domains/plugins'
import { invoke } from '@shared/plugin-sdk'

const INSTALL_BUSY = '__install__'

export function PluginsPage() {
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    invoke('plugins:list', undefined)
      .then((list) => {
        if (!cancelled) setPlugins(list)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [])

  const toggle = async (info: PluginInfo): Promise<void> => {
    setBusy(info.name)
    setError(null)
    try {
      await invoke('plugins:set-enabled', { name: info.name, enabled: !info.enabled })
      // 第一批采用整窗重载完成插件增删（无运行时热卸载）
      window.location.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(null)
    }
  }

  const install = async (): Promise<void> => {
    setBusy(INSTALL_BUSY)
    setError(null)
    try {
      const result = await invoke('plugins:install', undefined)
      if (result.status === 'installed') {
        window.location.reload()
      } else {
        setBusy(null)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(null)
    }
  }

  const uninstall = async (info: PluginInfo): Promise<void> => {
    if (!window.confirm(`确定卸载插件 ${info.name}？`)) return
    setBusy(info.name)
    setError(null)
    try {
      await invoke('plugins:uninstall', { name: info.name })
      window.location.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(null)
    }
  }

  return (
    <section className="space-y-6">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">插件管理</h1>
          <p className="mt-1 text-sm text-neutral-400">
            扩展插件可停启用，核心 UI 插件保底不可禁用；第三方插件须经安装注册后才会加载。
          </p>
        </div>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void install()}
          className="shrink-0 rounded bg-neutral-700 px-3 py-1.5 text-xs text-neutral-100 hover:bg-neutral-600 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy === INSTALL_BUSY ? '安装中…' : '安装插件'}
        </button>
      </header>
      {error && <p className="text-sm text-red-400">{error}</p>}
      {plugins === null ? (
        <p className="text-sm text-neutral-400">加载插件列表…</p>
      ) : (
        <ul className="space-y-3">
          {plugins.map((info) => (
            <li
              key={info.name}
              className="flex items-center justify-between rounded-lg border border-neutral-800 bg-neutral-900 p-4"
            >
              <div>
                <div className="flex items-center gap-2 text-sm font-medium">
                  {info.name}
                  <span className="rounded bg-neutral-800 px-2 py-0.5 text-xs text-neutral-400">
                    {info.kind === 'core-ui' ? '核心 UI' : '扩展'}
                  </span>
                  {!info.builtin && (
                    <span className="rounded bg-neutral-800 px-2 py-0.5 text-xs text-neutral-400">
                      第三方
                    </span>
                  )}
                </div>
                {info.description && (
                  <div className="mt-1 text-xs text-neutral-400">{info.description}</div>
                )}
                <div className="mt-1 text-xs text-neutral-500">
                  v{info.version}
                  {info.author ? ` · ${info.author}` : ''} · {info.slots.join(' / ')}
                </div>
                {info.disabledReason && (
                  <div className="mt-1 text-xs text-amber-400">{info.disabledReason}</div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {!info.builtin && (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void uninstall(info)}
                    className="rounded border border-neutral-700 px-3 py-1.5 text-xs text-red-300 hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    卸载
                  </button>
                )}
                {info.kind === 'core-ui' ? (
                  <span className="text-xs text-neutral-500">保底启用</span>
                ) : (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void toggle(info)}
                    className="rounded bg-neutral-700 px-3 py-1.5 text-xs text-neutral-100 hover:bg-neutral-600 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {info.enabled ? '禁用' : '启用'}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
