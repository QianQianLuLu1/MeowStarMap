import { useEffect, useState } from 'react'
import { HOST_TASK_SOURCE, type PluginTaskEvent } from '@shared/contracts/domains/tasks'
import { invoke } from '@shared/plugin-sdk'
import { IconAlert } from '@shared/plugin-ui/icons'
import { Button } from './components/ui'
import { Feedback, MotionPresence, MotionSurface } from './motion'

function taskMessage(task: PluginTaskEvent): string {
  if (task.message) return task.message
  if (task.state === 'error') return '任务失败'
  return task.percent == null ? '进行中…' : `已完成 ${Math.round(task.percent)}%`
}

export function TasksPage() {
  const [tasks, setTasks] = useState<Record<string, PluginTaskEvent> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    let off: (() => void) | undefined
    const bridge = typeof window === 'undefined' ? undefined : window.msm
    invoke('tasks:list', undefined)
      .then((list) => {
        if (cancelled) return
        const next: Record<string, PluginTaskEvent> = {}
        for (const task of list) {
          if (task.state === 'running' || task.state === 'error') next[task.plugin] = task
        }
        setTasks(next)
        off = bridge?.on?.('plugins:task', (payload) => {
          const task = payload as PluginTaskEvent
          setTasks((prev) => {
            const updated = { ...(prev ?? {}) }
            if (task.state === 'running' || task.state === 'error') updated[task.plugin] = task
            else delete updated[task.plugin]
            return updated
          })
        })
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
      off?.()
    }
  }, [])

  const act = async (
    plugin: string,
    action: 'cancel' | 'dismiss'
  ): Promise<void> => {
    setBusy(plugin)
    setError(null)
    try {
      if (action === 'cancel') await invoke('tasks:cancel', { plugin })
      else await invoke('tasks:dismiss', { plugin })
      setTasks((prev) => {
        if (!prev) return prev
        const next = { ...prev }
        delete next[plugin]
        return next
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const entries = tasks ? Object.values(tasks) : []

  return (
    <section className="flex h-full flex-col gap-4 overflow-y-auto p-5">
      <header>
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold text-ink">任务</h1>
          {entries.length > 0 && (
            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] text-accent-deep">
              {entries.length} 项
            </span>
          )}
        </div>
        <p className="mt-1 text-xs text-ink-2">
          查看当前正在执行的长任务与进度；插件后台可通过 ctx.task.report 申报各自的长任务。
        </p>
      </header>

      {error && (
        <Feedback kind="error" className="rounded-md bg-[var(--danger-bg)] px-3 py-2">
          {error}
        </Feedback>
      )}

      {!tasks && !error && (
        <Feedback kind="info">正在读取任务…</Feedback>
      )}

      {tasks && entries.length === 0 && (
        <div role="status" className="msm-empty msm-panel p-5 text-sm text-ink-2">
          当前没有正在执行的长任务。
        </div>
      )}

      {entries.length > 0 && (
        <div className="space-y-3">
          <MotionPresence>
            {entries.map((task) => {
              const running = task.state === 'running'
              const pending = busy === task.plugin
              const percent = running && task.percent != null
                ? Math.min(100, Math.max(0, task.percent))
                : null
              return (
                <MotionSurface
                  key={task.plugin}
                  group="feedback"
                  preset="fade"
                  className="rounded-xl border border-line bg-surface p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-ink">{task.label}</span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] ${
                            running
                              ? 'bg-accent-soft text-accent-deep'
                              : 'bg-[var(--danger-bg)] text-danger'
                          }`}
                        >
                          {running ? '进行中' : '任务失败'}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-ink-3">
                        {task.plugin === HOST_TASK_SOURCE ? '喵星图' : task.plugin}
                      </p>
                    </div>
                    {running ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() => void act(task.plugin, 'cancel')}
                      >
                        {pending ? '取消中…' : '取消'}
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() => void act(task.plugin, 'dismiss')}
                      >
                        关闭
                      </Button>
                    )}
                  </div>

                  <div
                    className="mt-3 h-1.5 overflow-hidden rounded-full bg-hover-strong"
                    role="progressbar"
                    aria-label={task.label}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent == null ? undefined : Math.round(percent)}
                  >
                    <div
                      data-msm-motion="feedback"
                      data-indeterminate={running && percent == null ? '' : undefined}
                      className={`msm-progress h-full rounded-full ${
                        running ? 'bg-accent' : 'bg-danger'
                      }`}
                      style={percent == null ? undefined : { transform: `scaleX(${percent / 100})` }}
                    />
                  </div>

                  <div
                    role={running ? 'status' : 'alert'}
                    data-msm-motion="feedback"
                    className={`mt-2 flex items-center gap-1.5 text-xs ${
                      running ? 'text-ink-2' : 'text-danger'
                    }`}
                  >
                    {!running && <IconAlert size={12} />}
                    <span className="min-w-0 flex-1 truncate">{taskMessage(task)}</span>
                    {percent != null && (
                      <span className="shrink-0 tabular-nums text-ink-3">{Math.round(percent)}%</span>
                    )}
                  </div>
                </MotionSurface>
              )
            })}
          </MotionPresence>
        </div>
      )}
    </section>
  )
}
