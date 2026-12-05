import { useEffect, type RefObject } from 'react'

/**
 * 惯性滚动：接管滚轮增量，用逐帧缓动逼近目标位置。
 * 只影响滚轮，不改变滚动条拖拽、键盘与程序化滚动；低动态偏好下不接管。
 */
export function useInertialScroll(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) return

    let target = element.scrollTop
    let frame: number | null = null

    const maxScroll = (): number => Math.max(0, element.scrollHeight - element.clientHeight)
    const clamp = (value: number): number => Math.min(Math.max(value, 0), maxScroll())

    const tick = (): void => {
      const diff = target - element.scrollTop
      if (Math.abs(diff) < 0.5) {
        element.scrollTop = target
        frame = null
        return
      }
      element.scrollTop += diff * 0.18
      frame = requestAnimationFrame(tick)
    }

    const stop = (): void => {
      if (frame !== null) cancelAnimationFrame(frame)
      frame = null
      target = element.scrollTop
    }

    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey) return
      event.preventDefault()
      const unit =
        event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? element.clientHeight
            : 1
      if (frame === null) target = element.scrollTop
      target = clamp(target + event.deltaY * unit)
      if (frame === null) frame = requestAnimationFrame(tick)
    }

    element.addEventListener('wheel', onWheel, { passive: false })
    element.addEventListener('pointerdown', stop)
    return () => {
      element.removeEventListener('wheel', onWheel)
      element.removeEventListener('pointerdown', stop)
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [ref])
}
