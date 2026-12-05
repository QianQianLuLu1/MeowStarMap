import { useEffect, useState } from 'react'
import type { PluginBackgroundState, PluginInfo } from '@shared/contracts/domains/plugins'
import { invoke } from '@shared/plugin-sdk'
import { useShellChrome } from '@shared/plugin-ui/contexts'

const MODE_LABEL: Record<string, string> = {
  service: '常驻服务',
  scheduled: '定时任务',
  job: '一次性任务'
}

const PERMISSION_LABEL: Record<string, string> = {
  approved: '已授权',
  denied: '已拒绝',
  unknown: '未询问'
}

export function SyncPage() {
  const { pageWidgets } = useShellChrome()
  const widgets = pageWidgets.filter((widget) => widget.pageId === 'core:sync')
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null)
  const [states, setStates] = useState<Record<string, PluginBackgroundState>>({})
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

  useEffect(() => {
    const hybrids = (plugins ?? []).filter((info) => info.type === 'hybrid')
    if (hybrids.length === 0) return
    let cancelled = false
    void Promise.all(
      hybrids.map(async (info) => {
        try {
          const state = await invoke('plugins:background-state', { name: info.name })
          return [info.name, state] as const
        } catch {
          return null
        }
      })
    ).then((entries) => {
      if (cancelled) return
      const next: Record<string, PluginBackgroundState> = {}
      for (const entry of entries) if (entry) next[entry[0]] = entry[1]
      setStates(next)
    })
    return () => {
      cancelled = true
    }
  }, [plugins])

  const refresh = async (name: string): Promise<void> => {
    const state = await invoke('plugins:background-state', { name })
    setStates((prev) => ({ ...prev, [name]: state }))
  }

  const resetListen = async (info: PluginInfo): Promise<void> => {
    if (
      !window.confirm(
        `重置插件 ${info.name} 的同步监听授权？插件会重启，并在需要监听时重新征求你的同意。`
      )
    ) {
      return
    }
    setBusy(info.name)
    setError(null)
    try {
      await invoke('plugins:listen-reset', { name: info.name })
      await refresh(info.name)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const hybrids = (plugins ?? []).filter((info) => info.type === 'hybrid')
  const claimed = new Set<string>()
  for (const info of hybrids) {
    for (const widget of widgets) {
      if (widget.plugin === info.name) claimed.add(widget.id)
    }
  }
  const widgetsFor = (plugin: string): typeof widgets =>
    widgets.filter((widget) => widget.plugin === plugin)
  const orphans = widgets.filter((widget) => !claimed.has(widget.id))
  const empty = hybrids.length === 0 && widgets.length === 0

  return (
    <section className="h-full space-y-4 overflow-y-auto p-5">
      <header>
        <h1 className="text-2xl font-semibold text-ink">同步</h1>
        <p className="mt-1 text-sm text-ink-2">
          同步能力按协议支持，相同协议的对端可直接配对使用。
        </p>
      </header>

      {error && <p className="text-sm text-danger">{error}</p>}

      {plugins === null ? (
        <p className="text-sm text-ink-2">加载插件状态…</p>
      ) : empty ? (
        <div className="msm-panel p-5 text-sm text-ink-2">
          当前没有启用的同步提供方。可在「设置 → 插件管理」安装同步类插件。
        </div>
      ) : (
        <div className="grid items-start gap-3 md:grid-cols-2">
          {hybrids.map((info) => {
            const state = states[info.name]
            const own = widgetsFor(info.name)
            return (
              <section key={info.name} className="msm-panel space-y-3 p-4">
                <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                  {info.name}
                  {state?.protocol && (
                    <span className="rounded bg-hover-strong px-2 py-0.5 text-xs text-ink-2">
                      协议 {state.protocol}
                    </span>
                  )}
                  {state?.mode && (
                    <span className="rounded bg-hover-strong px-2 py-0.5 text-xs text-ink-2">
                      {MODE_LABEL[state.mode] ?? state.mode}
                    </span>
                  )}
                  <span className="rounded bg-hover-strong px-2 py-0.5 text-xs text-ink-2">
                    {state?.running ? '运行中' : '未运行'}
                  </span>
                  {state?.listenDeclared && (
                    <span className="rounded bg-hover-strong px-2 py-0.5 text-xs text-ink-2">
                      监听{PERMISSION_LABEL[state.listenPermission] ?? state.listenPermission}
                    </span>
                  )}
                </div>

                {state?.listening ? (
                  <div className="space-y-1.5 text-xs text-ink-3">
                    {state.listening.addresses.length > 0 ? (
                      state.listening.addresses.map((address) => (
                        <div key={address} className="font-mono text-ink-2">
                          https://{address}:{state.listening?.port}
                        </div>
                      ))
                    ) : (
                      <div>未检测到局域网地址（请检查网络连接）</div>
                    )}
                    <div className="break-all">
                      指纹 <span className="font-mono">{state.listening.fingerprintSha256}</span>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-ink-3">
                    {state?.listenDeclared ? '尚未开始监听' : '该插件未声明局域网监听'}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => {
                      void refresh(info.name).catch((err: unknown) =>
                        setError(err instanceof Error ? err.message : String(err))
                      )
                    }}
                    className="rounded border border-[var(--border-strong)] px-2 py-1 text-xs text-ink-2 hover:bg-hover-strong disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    刷新状态
                  </button>
                  {state?.listenDeclared && state.listenPermission !== 'unknown' && (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void resetListen(info)}
                      className="rounded border border-[var(--border-strong)] px-2 py-1 text-xs text-danger hover:bg-hover-strong disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      重新授权
                    </button>
                  )}
                </div>

                {own.length > 0 && (
                  <div className="space-y-3 border-t border-line pt-3">
                    {own.map((widget) => {
                      const Widget = widget.component
                      return <Widget key={widget.id} />
                    })}
                  </div>
                )}
              </section>
            )
          })}

          {orphans.map((widget) => {
            const Widget = widget.component
            return (
              <section key={widget.id} className="msm-panel space-y-3 p-4">
                <div className="text-xs font-medium text-ink-3">{widget.plugin}</div>
                <Widget />
              </section>
            )
          })}
        </div>
      )}
    </section>
  )
}
