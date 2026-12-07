import { useEffect, useState } from 'react'
import type { PluginTaskEvent } from '@shared/contracts/events'
import { invoke } from '@shared/plugin-sdk'
import { IconAlert, IconClose } from '@shared/plugin-ui/icons'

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
            if (prev[task.plugin]?.state !== task.state) return prev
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
  if (entries.length === 0) return null

  return (
    <div className="app-no-drag fixed bottom-11 right-4 z-50 flex w-[300px] flex-col gap-2">
      {entries.map((task) => (
        <div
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
            ) : (
              <button
                type="button"
                onClick={() => void invoke('plugins:task-cancel', { name: task.plugin })}
                className="shrink-0 rounded-full px-2.5 py-1 text-[11px] text-ink-2 transition-colors hover:bg-hover hover:text-ink"
              >
                取消
              </button>
            )}
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-hover-strong">
            <div
              className={`h-full rounded-full transition-[width] duration-200 ${
                task.state === 'error' ? 'bg-danger' : 'bg-accent'
              }`}
              style={{ width: `${task.state === 'running' ? (task.percent ?? 0) : 100}%` }}
            />
          </div>
          <div className="mt-1 flex items-center gap-1 text-[11px] text-ink-3">
            {task.state === 'error' && <IconAlert size={11} />}
            <span className="truncate">
              {task.message ??
                (task.state === 'running'
                  ? task.percent == null
                    ? '进行中…'
                    : `${Math.round(task.percent)}%`
                  : task.state === 'error'
                    ? '任务失败'
                    : '已完成')}
            </span>
          </div>
        </div>
      ))}
    </div>
  )
}
