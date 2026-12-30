import { useEffect, useState } from 'react'
import type { PluginNoticeEvent } from '@shared/contracts/events'
import { MotionPresence, MotionSurface } from '@plugins/core-ui/motion'

const NOTICE_DISMISS_MS = 4200

interface NoticeEntry extends PluginNoticeEvent {
  id: number
}

/** 插件瞬时通知浮层；长任务统一在侧栏「任务」页展示 */
export function NoticeOverlay() {
  const [notices, setNotices] = useState<NoticeEntry[]>([])

  useEffect(() => {
    const bridge = typeof window === 'undefined' ? undefined : window.msm
    if (!bridge?.on) return
    const timers = new Set<number>()
    let noticeSeq = 0
    const offNotice = bridge.on('plugins:notice', (payload) => {
      const notice = payload as PluginNoticeEvent
      if (!notice?.message) return
      const entry: NoticeEntry = {
        id: ++noticeSeq,
        plugin: notice.plugin,
        message: notice.message
      }
      setNotices((prev) => [...prev.slice(-2), entry])
      const timer = window.setTimeout(() => {
        timers.delete(timer)
        setNotices((prev) => prev.filter((item) => item.id !== entry.id))
      }, NOTICE_DISMISS_MS)
      timers.add(timer)
    })
    return () => {
      offNotice?.()
      for (const timer of timers) window.clearTimeout(timer)
    }
  }, [])

  return (
    <div className="app-no-drag fixed bottom-11 right-4 z-50 flex w-[300px] flex-col gap-2">
      <MotionPresence>
        {notices.map((notice) => (
          <MotionSurface group="feedback" preset="toast"
            key={`notice-${notice.id}`}
            className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-tertiary)] px-3.5 py-2.5 text-xs text-ink shadow-xl"
          >
            <div role="status" className="flex items-start gap-2 leading-relaxed text-ink">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
              <span className="min-w-0">{notice.message}</span>
            </div>
          </MotionSurface>
        ))}
      </MotionPresence>
    </div>
  )
}
