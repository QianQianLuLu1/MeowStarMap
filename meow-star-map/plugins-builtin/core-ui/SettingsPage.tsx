import { useEffect, useState } from 'react'
import type { PluginInfo } from '@shared/contracts/domains/plugins'
import { invoke } from '@shared/plugin-sdk'

export function SettingsPage() {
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

  return (
    <section className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold">设置</h1>
        <p className="mt-1 text-sm text-neutral-400">
          插件管理：扩展插件可停启用，核心 UI 插件保底不可禁用。
        </p>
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
                </div>
                <div className="mt-1 text-xs text-neutral-500">
                  v{info.version} · {info.slots.join(' / ')}
                </div>
                {info.disabledReason && (
                  <div className="mt-1 text-xs text-amber-400">{info.disabledReason}</div>
                )}
              </div>
              {info.kind === 'core-ui' ? (
                <span className="text-xs text-neutral-500">保底启用</span>
              ) : (
                <button
                  type="button"
                  disabled={busy === info.name}
                  onClick={() => void toggle(info)}
                  className="rounded bg-neutral-700 px-3 py-1.5 text-xs text-neutral-100 hover:bg-neutral-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {info.enabled ? '禁用' : '启用'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
