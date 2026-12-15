import { cancelFrame, frame } from 'motion'
import { useEffect, useRef } from 'react'

const IDLE_MS = 2000
const THICKNESS = 8
const INSET = 4
const MIN_LENGTH = 32

interface ScrollState {
  scroller: HTMLElement | null
  trackHeight: number
  thumbHeight: number
  dragging: boolean
  startY: number
  startScrollTop: number
  idle: number
}

/**
 * 全局悬浮滚动条：任何滚动容器滚动时出现在右侧，可拖动；
 * 静止 2s 淡出，拖动期间常显。直接写样式而不用 setState，避免滚动时逐帧渲染。
 */
export function ScrollIndicator() {
  const ref = useRef<HTMLDivElement | null>(null)
  const state = useRef<ScrollState>({
    scroller: null,
    trackHeight: 0,
    thumbHeight: 0,
    dragging: false,
    startY: 0,
    startScrollTop: 0,
    idle: 0
  })

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const s = state.current

    const hide = (): void => {
      if (s.dragging) return
      el.style.opacity = '0'
      el.style.pointerEvents = 'none'
    }

    const show = (): void => {
      el.style.opacity = '1'
      el.style.pointerEvents = 'auto'
    }

    const scheduleHide = (): void => {
      window.clearTimeout(s.idle)
      s.idle = window.setTimeout(hide, IDLE_MS)
    }

    const sync = (): void => {
      const target = s.scroller
      if (!target?.isConnected) {
        hide()
        return
      }
      const { scrollTop, scrollHeight, clientHeight } = target
      if (scrollHeight <= clientHeight + 1) {
        hide()
        return
      }
      const rect = target.getBoundingClientRect()
      const track = clientHeight - INSET * 2
      const height = Math.max(MIN_LENGTH, Math.round((clientHeight / scrollHeight) * track))
      const progress = Math.min(1, Math.max(0, scrollTop / (scrollHeight - clientHeight)))
      s.trackHeight = track
      s.thumbHeight = height
      const y = rect.top + INSET + progress * (track - height)
      const right = Math.max(2, Math.round(window.innerWidth - rect.right) + 2)
      frame.render(() => {
        if (!el.isConnected || target !== s.scroller) return
        el.style.transform = `translateY(${y}px)`
        el.style.height = `${height}px`
        el.style.right = `${right}px`
        show()
        scheduleHide()
      })
    }

    const onScroll = (event: Event): void => {
      if (s.dragging && s.scroller !== event.target) return
      s.scroller =
        event.target instanceof HTMLElement
          ? event.target
          : (document.scrollingElement as HTMLElement | null)
      frame.read(sync)
    }

    const onPointerDown = (event: PointerEvent): void => {
      if (!s.scroller || event.button !== 0) return
      event.preventDefault()
      s.startY = event.clientY
      s.startScrollTop = s.scroller.scrollTop
      try {
        el.setPointerCapture(event.pointerId)
      } catch {
        // capture 失败时指针事件不会路由到本元素，必须不进入拖拽态，避免滚动条常显并拦截指针
        return
      }
      s.dragging = true
      el.style.cursor = 'grabbing'
      show()
      window.clearTimeout(s.idle)
    }

    const onPointerMove = (event: PointerEvent): void => {
      if (!s.dragging || !s.scroller) return
      const delta = event.clientY - s.startY
      const scrollable = s.scroller.scrollHeight - s.scroller.clientHeight
      const trackScrollable = Math.max(1, s.trackHeight - s.thumbHeight)
      s.scroller.scrollTop = s.startScrollTop + (delta / trackScrollable) * scrollable
      show()
    }

    const onPointerUp = (): void => {
      if (!s.dragging) return
      s.dragging = false
      el.style.cursor = 'grab'
      scheduleHide()
    }

    window.addEventListener('scroll', onScroll, true)
    el.addEventListener('pointerdown', onPointerDown)
    el.addEventListener('pointermove', onPointerMove)
    el.addEventListener('pointerup', onPointerUp)
    el.addEventListener('pointercancel', onPointerUp)
    el.addEventListener('lostpointercapture', onPointerUp)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      el.removeEventListener('pointerdown', onPointerDown)
      el.removeEventListener('pointermove', onPointerMove)
      el.removeEventListener('pointerup', onPointerUp)
      el.removeEventListener('pointercancel', onPointerUp)
      el.removeEventListener('lostpointercapture', onPointerUp)
      cancelFrame(sync)
      window.clearTimeout(s.idle)
    }
  }, [])

  return (
    <div
      ref={ref}
      data-msm-motion="navigation"
      aria-hidden
      className="fixed right-1 top-0 z-[45] rounded-full transition-opacity duration-150"
      style={{
        width: THICKNESS,
        height: 0,
        opacity: 0,
        pointerEvents: 'none',
        cursor: 'grab',
        touchAction: 'none',
        background: 'color-mix(in srgb, var(--text-secondary) 62%, transparent)'
      }}
    />
  )
}
