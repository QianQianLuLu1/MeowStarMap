import { useEffect, useRef } from 'react'

const IDLE_MS = 2000
const THICKNESS = 5
const INSET = 4
const MIN_LENGTH = 32

/**
 * 全局悬浮滚动指示条：任何滚动容器滚动时出现，静止 2s 淡出。
 * 直接写样式而不是 setState——滚动时逐帧 re-render 会占用主线程，
 * 让滚动本身变钝。原生滚动条在 tokens.css 中整体隐藏。
 */
export function ScrollIndicator() {
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    let frame = 0
    let idle = 0
    let scroller: HTMLElement | null = null
    const sync = (): void => {
      frame = 0
      const target = scroller
      if (!target?.isConnected) return
      const { scrollTop, scrollHeight, clientHeight } = target
      if (scrollHeight <= clientHeight + 1) {
        el.style.opacity = '0'
        return
      }
      const rect = target.getBoundingClientRect()
      const track = clientHeight - INSET * 2
      const height = Math.max(MIN_LENGTH, Math.round((clientHeight / scrollHeight) * track))
      const progress = scrollTop / (scrollHeight - clientHeight)
      el.style.transform = `translateY(${Math.round(rect.top + INSET + progress * (track - height))}px)`
      el.style.height = `${height}px`
      el.style.right = `${Math.max(2, Math.round(window.innerWidth - rect.right) + 3)}px`
      el.style.opacity = '1'
      window.clearTimeout(idle)
      idle = window.setTimeout(() => {
        el.style.opacity = '0'
      }, IDLE_MS)
    }
    const onScroll = (event: Event): void => {
      scroller =
        event.target instanceof HTMLElement
          ? event.target
          : (document.scrollingElement as HTMLElement | null)
      if (!frame) frame = requestAnimationFrame(sync)
    }
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      if (frame) cancelAnimationFrame(frame)
      window.clearTimeout(idle)
    }
  }, [])

  return (
    <div
      ref={ref}
      aria-hidden
      className="pointer-events-none fixed right-1.5 top-0 z-40 rounded-full bg-[rgba(20,20,23,0.22)] transition-opacity duration-200"
      style={{ width: THICKNESS, height: 0, opacity: 0 }}
    />
  )
}
