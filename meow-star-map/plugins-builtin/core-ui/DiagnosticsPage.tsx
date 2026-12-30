// @core-change: 诊断页承接宿主检查增强插件，并把本机数据入口合并到同一页。
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { PluginInfo } from '@shared/contracts/domains/plugins'
import { invoke } from '@shared/plugin-sdk'
import { useShellChrome } from '@shared/plugin-ui/contexts'
import { useBriefNotice, Feedback } from './motion'
import { Button } from './components/ui'

interface DiagnosticsPaths {
  logsDir: string
  crashDir: string
  userDataDir: string
}

export function DiagnosticsPage() {
  const { pageWidgets } = useShellChrome()
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [paths, setPaths] = useState<DiagnosticsPaths | null>(null)
  const [notice, setNotice] = useBriefNotice()
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    invoke('diagnostics:get', undefined)
      .then(setPaths)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [])

  useEffect(() => {
    invoke('plugins:list', undefined)
      .then(setPlugins)
      .catch(() => {})
  }, [])

  const groups = useMemo(() => {
    const grouped = new Map<string, typeof pageWidgets>()
    for (const widget of pageWidgets) {
      if (widget.pageId !== 'core:settings.diagnostics') continue
      const list = grouped.get(widget.plugin) ?? []
      list.push(widget)
      grouped.set(widget.plugin, list)
    }
    const infos = new Map((plugins ?? []).map((plugin) => [plugin.name, plugin]))
    return [...grouped.entries()].map(([plugin, items]) => {
      const info = infos.get(plugin)
      return {
        plugin,
        title: info?.settings?.title ?? plugin,
        version: info?.version,
        items
      }
    })
  }, [pageWidgets, plugins])

  const toggle = (plugin: string): void => {
    setExpanded((prev) => ({ ...prev, [plugin]: prev[plugin] !== true }))
  }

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
    <div className="flex items-center justify-between gap-4 border-b border-line py-3 last:border-b-0">
      <div className="min-w-0">
        <p className="text-xs text-ink">{label}</p>
        <p className="mt-0.5 break-all text-[11px] text-ink-3">{value}</p>
      </div>
      <Button variant="outline" size="sm" onClick={() => void open(target)}>
        打开
      </Button>
    </div>
  )

  return (
    <section className="flex h-full flex-col gap-5 overflow-y-auto p-5">
      <header>
        <h1 className="text-lg font-semibold text-ink">诊断</h1>
        <p className="mt-1 text-xs text-ink-2">
          检查宿主环境与界面状态，管理本机日志、崩溃转储与用户数据；检查只读，不会修改配置。
        </p>
      </header>

      {groups.length > 0 && (
        <div className="space-y-2">
          {groups.map((group) => {
            const open = expanded[group.plugin] === true
            const bodyId = `diagnostics-plugin-${group.plugin}`
            return (
              <section key={group.plugin} className="rounded-xl border border-line bg-surface">
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={bodyId}
                  onClick={() => toggle(group.plugin)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      aria-hidden="true"
                      className={`h-3.5 w-3.5 shrink-0 text-ink-3 transition-transform ${open ? 'rotate-90' : ''}`}
                    >
                      <path d="M9 6l6 6-6 6" />
                    </svg>
                    <span className="truncate text-xs font-medium text-ink">{group.title}</span>
                    {group.version && (
                      <span className="shrink-0 text-[10px] text-ink-3">v{group.version}</span>
                    )}
                  </span>
                  <span className="shrink-0 text-[11px] text-ink-3">
                    {open ? '收起' : '展开'}
                  </span>
                </button>
                <div
                  id={bodyId}
                  hidden={!open}
                  className="border-t border-line px-4 py-4"
                >
                  {group.items.map((widget) => {
                    const WidgetComponent = widget.component
                    return (
                      <div
                        key={widget.id}
                        data-msm-extension=""
                      >
                        <WidgetComponent />
                      </div>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>
      )}

      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">本机数据</h2>
          <p className="mt-0.5 text-[11px] text-ink-3">
            日志与崩溃转储只保存在本机；崩溃转储不会自动上传。
          </p>
        </div>

        {error && (
          <Feedback kind="error" className="rounded-md bg-[var(--danger-bg)] px-3 py-2">{error}</Feedback>
        )}

        {!paths && !error && <Feedback kind="info">正在读取诊断路径…</Feedback>}
        {paths && (
          <div className="rounded-xl border border-line bg-surface px-4">
            {row('主进程日志', paths.logsDir, 'logs')}
            {row('崩溃转储', paths.crashDir, 'crashes')}
            {row('用户数据', paths.userDataDir, 'userData')}
          </div>
        )}

        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={() => void clearCrashes()} className="hover:text-danger">
            清空崩溃转储
          </Button>
          {notice && !error && <Feedback kind="success">{notice}</Feedback>}
        </div>
      </section>
    </section>
  )
}
