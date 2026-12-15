import { useEffect, useState } from 'react'
import type { PluginTaskEvent } from '@shared/contracts/events'
import { invoke } from '@shared/plugin-sdk'
import { MotionPresence, MotionSurface } from '@plugins/core-ui/motion'
import { IconAlert, IconCheck, IconClose } from '@shared/plugin-ui/icons'

const AUTO_DISMISS_MS = 1800

/** 插件长任务进度浮层：宿主统一展示进度与取消入口 */
export function TaskOverlay() {
  const [tasks, setTasks] = useState<Record<string, PluginTaskEvent>>({})

  useEffect(() => {
    const bridge = typeof window === 'undefined' ? undefined : window.msm
    if (!bridge?.on) return
    const timers = new Set<number>()
    const off = bridge.on('plugins:task', (payload) => {
      const task = payload as PluginTaskEvent
      setTasks((prev) => ({ ...prev, [task.plugin]: task }))
      if (task.state === 'done' || task.state === 'cancelled') {
        const timer = window.setTimeout(() => {
          timers.delete(timer)
          setTasks((prev) => {
            if (prev[task.plugin] !== task) return prev
            const next = { ...prev }
            delete next[task.plugin]
            return next
          })
        }, AUTO_DISMISS_MS)
        timers.add(timer)
      }
    })
    return () => {
      off()
      for (const timer of timers) window.clearTimeout(timer)
    }
  }, [])

  const entries = Object.values(tasks)

  return (
    <div className="app-no-drag fixed bottom-11 right-4 z-50 flex w-[300px] flex-col gap-2">
      <MotionPresence>
        {entries.map((task) => (
          <MotionSurface group="feedback" preset="toast"
            key={task.plugin}
            className="rounded-xl border border-line bg-surface p-3 text-xs shadow-xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-medium text-ink">{task.label}</div>
                <div className="mt-0.5 truncate text-ink-3">{task.plugin}</div>
              </div>
              {task.state === 'error' ? (
                <button
                  type="button"
                  title="关闭"
                  onClick={() =>
                    setTasks((prev) => {
                      const next = { ...prev }
                      delete next[task.plugin]
                      return next
                    })
                  }
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-3 hover:bg-hover hover:text-ink"
                >
                  <IconClose size={12} />
                </button>
              ) : task.state === 'running' ? (
                <button
                  type="button"
                  onClick={() => void invoke('plugins:task-cancel', { name: task.plugin })}
                  className="shrink-0 rounded-full px-2.5 py-1 text-[11px] text-ink-2 transition-colors hover:bg-hover hover:text-ink"
                >
                  取消
                </button>
              ) : task.state === 'done' ? <IconCheck className="text-success" size={14} /> : null}
            </div>
            <div className="mt-2 h-1 overflow-hidden rounded-full bg-hover-strong"
              role="progressbar" aria-label={task.label}
              aria-valuenow={task.state === 'running' ? task.percent ?? undefined : undefined}>
              <div
                data-msm-motion="feedback"
                data-indeterminate={task.state === 'running' && task.percent == null ? '' : undefined}
                className={`msm-progress h-full rounded-full ${
                  task.state === 'error' ? 'bg-danger' : 'bg-accent'
                }`}
                style={{
                  transform: `scaleX(${task.state === 'running'
                    ? Math.min(1, Math.max(0, (task.percent ?? 35) / 100))
                    : 1})`
                }}
              />
            </div>
            <div key={task.state} data-msm-motion="feedback"
              role={task.state === 'error' ? 'alert' : task.state === 'running' ? undefined : 'status'}
              className="msm-feedback mt-1 flex items-center gap-1 text-[11px] text-ink-2">
              {task.state === 'error' && <IconAlert size={11} />}
              <span className="truncate">
                {task.message ??
                  (task.state === 'running'
                    ? task.percent == null
                      ? '进行中…'
                      : `${Math.round(task.percent)}%`
                    : task.state === 'error'
                      ? '任务失败'
                      : task.state === 'cancelled' ? '已取消' : '已完成')}
              </span>
            </div>
          </MotionSurface>
        ))}
      </MotionPresence>
    </div>
  )
}
