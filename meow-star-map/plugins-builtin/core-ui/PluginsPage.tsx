// @core-change: 仅管理页自带的清单参与补位，扩展卡片位于清单外。
import { Feedback, MotionPresence, useBriefNotice } from './motion'
import { useListMotion } from './motion/use-list-motion'
import { useEffect, useState } from 'react'
import type {
  NetworkProbeResult,
  NetworkState,
  PluginInfo
} from '@shared/contracts/domains/plugins'
import { AI_TASK_LABELS, type AiGrant } from '@shared/contracts/domains/ai'
import { invoke } from '@shared/plugin-sdk'
import { useShellChrome } from '@shared/plugin-ui/contexts'
import { Button, TextInput } from './components/ui'
import { ConfirmDialog } from './gallery/ConfirmDialog'

const INSTALL_BUSY = '__install__'

function PluginIcon({ icon }: { icon?: string }) {
  if (icon) {
    return (
      <img
        src={icon}
        alt=""
        className="h-11 w-11 shrink-0 rounded-xl object-cover"
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-hover-strong text-ink-3"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        className="h-5 w-5"
      >
        <rect
          x="4"
          y="4"
          width="6.5"
          height="6.5"
          rx="1.5"
        />
        <rect
          x="13.5"
          y="4"
          width="6.5"
          height="6.5"
          rx="1.5"
        />
        <rect
          x="4"
          y="13.5"
          width="6.5"
          height="6.5"
          rx="1.5"
        />
        <rect
          x="13.5"
          y="13.5"
          width="6.5"
          height="6.5"
          rx="1.5"
        />
      </svg>
    </span>
  )
}

export function PluginsPage() {
  const { pageWidgets } = useShellChrome()
  const widgets = pageWidgets.filter((widget) => widget.pageId === 'core:settings.plugins')
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null)
  const list = useListMotion<HTMLUListElement>(plugins)
  const [endpointError, setEndpointError] = useState<string | null>(null)
  const [saved, setSaved] = useBriefNotice()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [network, setNetwork] = useState<Record<string, NetworkState>>({})
  const [endpointInput, setEndpointInput] = useState<Record<string, string>>({})
  const [probes, setProbes] = useState<Record<string, NetworkProbeResult>>({})
  const [pendingUninstall, setPendingUninstall] = useState<PluginInfo | null>(null)
  const [aiGrants, setAiGrants] = useState<Record<string, AiGrant>>({})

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
    let cancelled = false
    invoke('ai:grants', undefined)
      .then((grants) => {
        if (cancelled) return
        const next: Record<string, AiGrant> = {}
        for (const grant of grants) next[grant.plugin] = grant
        setAiGrants(next)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!plugins) return
    let cancelled = false
    void Promise.all(
      plugins
        .filter((info) => !info.builtin)
        .map(async (info) => {
          try {
            return [info.name, await invoke('plugins:network-state', { name: info.name })] as const
          } catch {
            return null
          }
        })
    ).then((entries) => {
      if (cancelled) return
      const next: Record<string, NetworkState> = {}
      for (const entry of entries) if (entry) next[entry[0]] = entry[1]
      setNetwork(next)
    })
    return () => {
      cancelled = true
    }
  }, [plugins])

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

  const approveNetwork = async (info: PluginInfo): Promise<void> => {
    setBusy(info.name)
    setError(null)
    try {
      const state = await invoke('plugins:network-approve', { name: info.name })
      setNetwork((prev) => ({ ...prev, [info.name]: state }))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const testEndpoint = async (info: PluginInfo): Promise<void> => {
    setSaved()
    const url = (endpointInput[info.name] ?? '').trim()
    if (!url) {
      setEndpointError(info.name)
      return
    }
    setBusy(info.name)
    setError(null)
    try {
      const result = await invoke('plugins:network-probe', { name: info.name, url })
      setProbes((prev) => ({ ...prev, [info.name]: result }))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const saveEndpoint = async (info: PluginInfo): Promise<void> => {
    setSaved()
    const url = (endpointInput[info.name] ?? '').trim()
    if (!url) {
      setEndpointError(info.name)
      return
    }
    setBusy(info.name)
    setError(null)
    try {
      const state = await invoke('plugins:network-save-endpoint', { name: info.name, url })
      setNetwork((prev) => ({ ...prev, [info.name]: state }))
      setSaved(info.name)
      setProbes((prev) => {
        const next = { ...prev }
        delete next[info.name]
        return next
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const revokeAi = async (info: PluginInfo): Promise<void> => {
    setBusy(info.name)
    setError(null)
    try {
      await invoke('ai:grant-revoke', { plugin: info.name })
      setAiGrants((prev) => {
        const next = { ...prev }
        delete next[info.name]
        return next
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const uninstall = async (info: PluginInfo): Promise<void> => {
    setBusy(info.name)
    setError(null)
    try {
      await invoke('plugins:uninstall', { name: info.name })
      window.location.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(null)
      setPendingUninstall(null)
    }
  }

  return (
    <section className="h-full space-y-6 overflow-y-auto p-5">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">插件管理</h1>
          <p className="mt-1 text-sm text-ink-2">
            扩展插件可停启用，内置插件不可禁用；第三方插件须经安装注册后才会加载。
          </p>
          <p className="mt-1 text-sm text-ink-2">
            插件平台：
            <a
              href="https://plugin.qianqianlulu.cn"
              target="_blank"
              rel="noreferrer"
              className="text-accent-deep underline-offset-2 hover:underline"
            >
              plugin.qianqianlulu.cn
            </a>
            ，可在线浏览、下载并安装第三方插件。
          </p>
        </div>
        <Button variant="primary" disabled={busy !== null} onClick={() => void install()}>
          {busy === INSTALL_BUSY ? '安装中…' : '安装插件'}
        </Button>
      </header>
      {error && <Feedback kind="error">{error}</Feedback>}
      {plugins === null ? (
        <p role="status" data-msm-motion="feedback" className="msm-loading text-sm text-ink-2">加载插件列表…</p>
      ) : (
        <ul ref={list} className="relative space-y-3">
          {plugins.map((info) => (
            <li
              key={info.name}
              aria-busy={busy === info.name}
              className="flex items-center justify-between gap-3 msm-panel p-4"
            >
              <PluginIcon icon={info.icon} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-medium">
                  {info.name}
                  {busy === info.name && (
                    <span role="status" data-msm-motion="feedback" className="msm-loading text-xs text-ink-2">处理中…</span>
                  )}
                  <span className="rounded bg-hover-strong px-2 py-0.5 text-xs text-ink-2">
                    {info.kind === 'core-ui' ? '默认 UI' : '扩展'}
                  </span>
                  {info.builtin && info.kind !== 'core-ui' && (
                    <span className="rounded bg-hover-strong px-2 py-0.5 text-xs text-ink-2">
                      内置
                    </span>
                  )}
                  {!info.builtin && (
                    <span className="rounded bg-hover-strong px-2 py-0.5 text-xs text-ink-2">
                      第三方
                    </span>
                  )}
                  {info.type === 'main-process' && (
                    <span className="rounded bg-hover-strong px-2 py-0.5 text-xs text-ink-2">
                      主进程
                    </span>
                  )}
                  {info.signature?.author === 'valid' && (
                    <span className="rounded bg-accent-soft px-2 py-0.5 text-xs text-accent-deep">
                      已签名
                    </span>
                  )}
                  {info.signature?.marketplace === 'valid' && (
                    <span className="rounded bg-accent-soft px-2 py-0.5 text-xs text-accent-deep">
                      市场认证
                    </span>
                  )}
                  {!info.builtin && info.signature?.author !== 'valid' && (
                    <span className="rounded bg-hover-strong px-2 py-0.5 text-xs text-ink-3">
                      未签名
                    </span>
                  )}
                </div>
                {info.description && (
                  <div className="mt-1 text-xs text-ink-2">{info.description}</div>
                )}
                {info.ai && info.ai.tasks.length > 0 && (() => {
                  const grant = aiGrants[info.name]
                  const effective = grant && grant.version === info.version ? grant : null
                  return (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-3">
                      <span>
                        本机 AI：{info.ai.tasks.map((task) => AI_TASK_LABELS[task]).join(' / ')}
                        {effective?.status === 'approved'
                          ? ' · 已授权'
                          : effective?.status === 'denied'
                            ? ' · 已拒绝'
                            : ' · 未授权（首次使用时询问）'}
                      </span>
                      {effective && (
                        <Button
                          variant="outline"
                          size="xs"
                          disabled={busy !== null}
                          onClick={() => void revokeAi(info)}
                        >
                          {effective.status === 'approved' ? '撤回 AI 授权' : '重置 AI 授权'}
                        </Button>
                      )}
                    </div>
                  )
                })()}
                <div className="mt-1 text-xs text-ink-3">
                  v{info.version}
                  {info.author ? ` · ${info.author}` : ''} · {info.slots.join(' / ')}
                </div>
                {info.disabledReason && (
                  <div className="mt-1 text-xs text-warning-text">{info.disabledReason}</div>
                )}
                {(() => {
                  const net = network[info.name]
                  if (!net || (net.hosts.length === 0 && !net.userEndpoint)) return null
                  const pending = net.hosts.filter(
                    (host) => !net.approvedHosts.includes(host)
                  )
                  const probe = probes[info.name]
                  return (
                    <div className="mt-2 space-y-2">
                      {net.hosts.length > 0 && (
                        <div className="text-xs text-ink-3">
                          网络域名：
                          {net.hosts
                            .map(
                              (host) =>
                                `${host}${net.approvedHosts.includes(host) ? '' : '（未授权）'}`
                            )
                            .join('、')}
                          {pending.length > 0 && (
                            <Button
                              variant="outline"
                              size="xs"
                              disabled={busy !== null}
                              onClick={() => void approveNetwork(info)}
                              className="ml-2 text-accent"
                            >
                              授权
                            </Button>
                          )}
                        </div>
                      )}
                      {net.userEndpoint && (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-ink-3">{net.userEndpoint.label}</span>
                          <TextInput
                            size="sm"
                            aria-label={net.userEndpoint.label}
                            aria-invalid={endpointError === info.name || probe?.ok === false}
                            value={endpointInput[info.name] ?? ''}
                            disabled={busy !== null}
                            onChange={(event) => {
                              const value = event.currentTarget.value
                              setEndpointError(null)
                              setSaved()
                              if (probe) setProbes(prev => {
                                const next = { ...prev }
                                delete next[info.name]
                                return next
                              })
                              setEndpointInput(prev => ({ ...prev, [info.name]: value }))
                            }}
                            placeholder="https://example.com"
                            className="min-w-[220px]"
                          />
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy !== null}
                            onClick={() => void testEndpoint(info)}
                          >
                            测试连接
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={busy !== null}
                            onClick={() => void saveEndpoint(info)}
                          >
                            保存端点
                          </Button>
                          {endpointError === info.name && <Feedback kind="error">请先填写端点地址</Feedback>}
                          {saved === info.name && <Feedback kind="success">端点已保存</Feedback>}
                          {probe && (
                            <Feedback kind={probe.ok ? 'success' : 'error'}>{probe.message}</Feedback>
                          )}
                        </div>
                      )}
                      {net.endpoints.length > 0 && (
                        <div className="text-xs text-ink-3">
                          已配置端点：{net.endpoints.map((endpoint) => endpoint.origin).join('、')}
                        </div>
                      )}
                    </div>
                  )
                })()}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {!info.builtin && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => setPendingUninstall(info)}
                    className="text-danger hover:text-danger"
                  >
                    卸载
                  </Button>
                )}
                {info.builtin ? (
                  <span className="text-xs text-ink-3">不可禁用</span>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => void toggle(info)}
                  >
                    {info.enabled ? '禁用' : '启用'}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {widgets.length > 0 && (
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">插件更新源</h2>
            <p className="mt-1 text-sm text-ink-2">
              由第三方插件提供；下载完成后仍由宿主校验签名并弹窗确认，插件本身不能写入插件目录。
            </p>
          </div>
          {widgets.map((widget) => {
            const WidgetComponent = widget.component
            return (
              <div key={widget.id} data-msm-extension="" className="msm-panel p-4">
                <WidgetComponent />
              </div>
            )
          })}
        </section>
      )}
      <MotionPresence>
        {pendingUninstall && (
          <ConfirmDialog
            title="卸载插件"
            description={`确定卸载 ${pendingUninstall.name}？插件文件、网络授权与密钥会一并删除。`}
            confirmLabel="卸载"
            busy={busy === pendingUninstall.name}
            onConfirm={() => void uninstall(pendingUninstall)}
            onCancel={() => setPendingUninstall(null)}
          />
        )}
      </MotionPresence>
    </section>
  )
}
