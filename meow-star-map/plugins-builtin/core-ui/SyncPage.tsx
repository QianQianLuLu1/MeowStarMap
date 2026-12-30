// @core-change: 同步页改为响应式卡片流，支持协议方卡片声明整行占用并自动回流。
import { useBriefNotice, Feedback, MotionPresence } from './motion'
import { useEffect, useState } from 'react'
import type { PluginBackgroundState, PluginInfo } from '@shared/contracts/domains/plugins'
import { invoke, type MenuNode } from '@shared/plugin-sdk'
import { Button } from './components/ui'
import { ConfirmDialog } from './gallery/ConfirmDialog'
import { useShellChrome } from '@shared/plugin-ui/contexts'

const PERMISSION_LABEL: Record<string, string> = {
  approved: '已授权',
  denied: '已拒绝',
  unknown: '未询问'
}

function findPluginPage(
  nodes: MenuNode[],
  plugin: string
): { pageId: string; label: string } | null {
  for (const node of nodes) {
    if (node.pageId && node.plugin === plugin) return { pageId: node.pageId, label: node.label }
    if (node.children) {
      const nested = findPluginPage(node.children, plugin)
      if (nested) return nested
    }
  }
  return null
}

export function SyncPage() {
  const { pageWidgets, menu, openPage } = useShellChrome()
  const widgets = pageWidgets.filter((widget) => widget.pageId === 'core:sync')
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null)
  const [states, setStates] = useState<Record<string, PluginBackgroundState>>({})
  const [statesReady, setStatesReady] = useState(false)
  const [notice, setNotice] = useBriefNotice()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [resetTarget, setResetTarget] = useState<PluginInfo | null>(null)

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
    if (hybrids.length === 0) {
      if (plugins !== null) setStatesReady(true)
      return
    }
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
      setStatesReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [plugins])

  const refresh = async (name: string, reset = false): Promise<void> => {
    setBusy(name)
    setError(null)
    setNotice()
    try {
      if (reset) await invoke('plugins:listen-reset', { name })
      const state = await invoke('plugins:background-state', { name })
      setStates((prev) => ({ ...prev, [name]: state }))
      setNotice(reset ? '已重置授权' : '已刷新状态')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
      setResetTarget(null)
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
  // 同步页只展示声明了协议、监听或注册了同步页组件的提供方，普通后台插件不在此列
  const syncProviders = hybrids.filter((info) => {
    const state = states[info.name]
    return Boolean(
      state?.protocol ||
        state?.listenDeclared ||
        (state?.listeners?.length ?? 0) > 0 ||
        widgets.some((widget) => widget.plugin === info.name)
    )
  })
  const orphans = widgets.filter((widget) => !claimed.has(widget.id))
  const empty = syncProviders.length === 0 && widgets.length === 0

  return (
    <section className="h-full space-y-4 overflow-y-auto p-5">
      <header>
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold text-ink">同步</h1>
          {notice && !error && <Feedback kind="success">{notice}</Feedback>}
        </div>
        <p className="mt-1 text-sm text-ink-2">
          同步能力按协议支持，相同协议的对端可直接配对使用。
        </p>
      </header>

      {error && <Feedback kind="error">{error}</Feedback>}

      {plugins === null || !statesReady ? (
        <p role="status" data-msm-motion="feedback" className="msm-loading text-sm text-ink-2">加载插件状态…</p>
      ) : empty ? (
        <div role="status" className="msm-empty msm-panel p-5 text-sm text-ink-2">
          当前没有启用的同步提供方。可在「设置 → 插件管理」安装同步类插件。
        </div>
      ) : (
        <div
          className="grid grid-cols-1 items-start gap-3 [grid-auto-flow:dense]"
          style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 320px), 1fr))' }}
        >
          {syncProviders.map((info) => {
            const state = states[info.name]
            const own = widgetsFor(info.name)
            const fullWidth = own.some((widget) => widget.size === 'full')
            const listeners = state?.listeners?.length
              ? state.listeners
              : state?.listening
                ? [
                    {
                      listenerId: 'default',
                      transport: 'https' as const,
                      tls: 'sync' as const,
                      ...state.listening
                    }
                  ]
                : []
            const splitColumns = fullWidth && own.length > 0
            const pluginPage = findPluginPage(menu, info.name)
            return (
              <section
                key={info.name}
                className="msm-panel min-w-0 p-4"
                style={fullWidth ? { gridColumn: '1 / -1' } : undefined}
              >
                <div
                  className={
                    splitColumns
                      ? 'grid items-start gap-3 lg:grid-cols-[minmax(250px,300px)_minmax(0,1fr)]'
                      : 'space-y-3'
                  }
                >
                  <div className="min-w-0 space-y-3">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                      {info.name}
                      {state?.protocol && (
                        <span className="rounded bg-hover-strong px-2 py-0.5 text-xs text-ink-2">
                          协议 {state.protocol}
                        </span>
                      )}
                      {/* @core-change: 状态变化只更新内置徽标，保留扩展卡片与其焦点。 */}
                      <span key={String(state?.running)} role="status" data-msm-motion="feedback"
                        className="msm-feedback rounded bg-hover-strong px-2 py-0.5 text-xs text-ink-2">
                        {state?.running ? '运行中' : '未运行'}
                      </span>
                      {state?.listenDeclared && (
                        <span className="rounded bg-hover-strong px-2 py-0.5 text-xs text-ink-2">
                          监听{PERMISSION_LABEL[state.listenPermission] ?? state.listenPermission}
                        </span>
                      )}
                    </div>

                    {own.length === 0 && info.description && (
                      <p className="text-xs leading-relaxed text-ink-2">{info.description}</p>
                    )}

                    {listeners.length > 0 ? (
                      <div className="min-w-0 space-y-2 rounded-lg border border-line bg-[var(--hover-bg)] px-3 py-2.5 text-[11px] leading-relaxed text-ink-3">
                        {listeners.map((listener) => (
                          <div key={listener.listenerId} className="space-y-1">
                            <div className="font-medium text-ink-2">
                              {listener.listenerId} · {listener.tls === 'browser' ? '浏览器证书' : '同步证书'}
                            </div>
                            {listener.addresses.length > 0 ? (
                              <div className="space-y-0.5">
                                {listener.addresses.map((address) => (
                                  <div key={address} className="break-all font-mono text-ink-2">
                                    https://{address}:{listener.port}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div>未检测到监听地址</div>
                            )}
                            <div className="break-all">
                              指纹 <span className="font-mono">{listener.fingerprintSha256}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : state?.listenDeclared ? (
                      <div className="text-xs text-ink-3">尚未开始监听</div>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2">
                      {pluginPage && (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => openPage(pluginPage.pageId)}
                        >
                          打开「{pluginPage.label}」
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy !== null}
                        aria-busy={busy === info.name}
                        onClick={() => void refresh(info.name)}
                      >
                        刷新状态
                      </Button>
                      {state?.listenDeclared && state.listenPermission !== 'unknown' && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy !== null}
                          onClick={() => setResetTarget(info)}
                          className="text-danger hover:text-danger"
                        >
                          重新授权
                        </Button>
                      )}
                    </div>
                  </div>

                  {own.length > 0 && (
                    <div
                      data-msm-extension=""
                      className={
                        splitColumns
                          ? 'min-w-0 space-y-3 border-t border-line pt-3 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0'
                          : 'space-y-3 border-t border-line pt-3'
                      }
                    >
                      {own.map((widget) => {
                        const Widget = widget.component
                        return <Widget key={widget.id} />
                      })}
                    </div>
                  )}
                </div>
              </section>
            )
          })}

          {orphans.map((widget) => {
            const Widget = widget.component
            return (
              <section
                key={widget.id}
                data-msm-extension=""
                className="msm-panel min-w-0 space-y-3 p-4"
                style={widget.size === 'full' ? { gridColumn: '1 / -1' } : undefined}
              >
                <div className="text-xs font-medium text-ink-3">{widget.plugin}</div>
                <Widget />
              </section>
            )
          })}
        </div>
      )}
      <MotionPresence>
        {resetTarget && (
          <ConfirmDialog
            title="重置同步监听授权"
            description={`重置插件 ${resetTarget.name} 的同步监听授权？插件会重启，并在需要监听时重新征求你的同意。`}
            confirmLabel="重置"
            busy={busy === resetTarget.name}
            onConfirm={() => void refresh(resetTarget.name, true)}
            onCancel={() => setResetTarget(null)}
          />
        )}
      </MotionPresence>
    </section>
  )
}
