import { useLayoutEffect, useRef, type RefObject } from 'react'
import { cancelFrame, cubicBezier, frame } from 'motion'
import { useMotionSettings } from '../motion/settings'
import { isWheelStep, scrollImpulse } from './scroll-motion'

const ease = cubicBezier(0.2, 0, 0, 1)

interface Navigation {
  navigating: boolean
  go(gallery: boolean): void
}

// 滚轮和菜单共用一个写入者。位置保留小数，避免对浏览器取整后的 scrollTop 反复积分。
export function useWheelScroll(ref: RefObject<HTMLElement | null>) {
  const motion = useMotionSettings()
  const smoothWheel = motion.level('gallery') === 'full'
  const smoothNav = smoothWheel && motion.level('navigation') === 'full'
  const controller = useRef<Navigation | null>(null)

  useLayoutEffect(() => {
    if (!ref.current) return
    const element = ref.current
    let pending = 0
    let inputTime = 0
    let nativeUntil = 0
    let wheel: ReturnType<typeof scrollImpulse> | null = null
    let origin = 0
    let position = element.scrollTop
    let offset = 0
    let started = 0
    let duration = 0
    let gallery = false
    let max = 0
    let height = 0
    let done = false

    const navigation: Navigation = {
      navigating: false,
      go(next) {
        stop()
        gallery = next
        origin = element.scrollTop
        const target = gallery ? element.clientHeight : 0
        const distance = Math.abs(target - origin)
        if (!smoothNav || distance < 2) {
          element.scrollTop = target
          return
        }
        duration = Math.min(340, 100 + Math.sqrt(distance) * 6)
        navigation.navigating = true
        started = performance.now()
        frame.read(read)
      }
    }
    controller.current = navigation

    function read() {
      height = element.clientHeight
      max = Math.max(0, element.scrollHeight - height)
      if (pending) {
        if (!wheel) position = element.scrollTop
        wheel = scrollImpulse(position, (wheel?.target ?? position) + offset, pending, max)
        offset = pending = 0
        started = inputTime
      }
      frame.update(update)
    }

    function update({ timestamp }: { timestamp: number }) {
      const elapsed = Math.max(0, timestamp - started)
      if (navigation.navigating) {
        const p = Math.min(1, elapsed / duration)
        position = origin + ((gallery ? height : 0) - origin) * ease(p)
        done = p === 1
      } else if (wheel) {
        const state = wheel.curve.next(elapsed)
        position = state.value + offset
        done = state.done || position < 0 || position > max
      } else return
      frame.render(render)
    }

    function render() {
      element.scrollTop = Math.min(max, Math.max(0, position))
      if (done) stop()
      else frame.read(read)
    }

    function stop() {
      cancelFrame(read)
      cancelFrame(update)
      cancelFrame(render)
      navigation.navigating = false
      offset = pending = 0
      wheel = null
    }

    const anchor = (event: Event) => {
      const delta = (event as CustomEvent<number>).detail
      if (!wheel || !Number.isFinite(delta)) return
      position += delta
      offset += delta
    }
    const interrupt = () => {
      const wasNavigating = navigation.navigating
      stop()
      if (wasNavigating) element.dispatchEvent(new Event('scroll'))
    }
    const interruptKey = (event: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
        interrupt()
      }
    }
    const onWheel = (event: WheelEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.shiftKey) return
      const now = performance.now()
      if (!isWheelStep(event.deltaY, event.deltaMode, event.deltaX)) nativeUntil = now + 160
      if (!smoothWheel || !event.cancelable || now < nativeUntil ||
          (event.target instanceof Element && event.target.closest('[data-msm-extension]'))) {
        interrupt()
        return
      }
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1
      const distance = event.deltaY * unit * 0.5
      if (!Number.isFinite(distance)) return
      event.preventDefault()
      if (navigation.navigating) interrupt()
      if (pending * distance <= 0) {
        inputTime = now
        pending = 0
      }
      pending += distance
      frame.read(read)
    }

    element.addEventListener('msm:anchor', anchor)
    if (smoothWheel) element.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('pointerdown', interrupt, true)
    window.addEventListener('keydown', interruptKey, true)
    document.addEventListener('visibilitychange', interrupt)
    return () => {
      controller.current = null
      if (navigation.navigating) element.scrollTop = gallery ? element.clientHeight : 0
      stop()
      element.removeEventListener('msm:anchor', anchor)
      element.removeEventListener('wheel', onWheel)
      window.removeEventListener('pointerdown', interrupt, true)
      window.removeEventListener('keydown', interruptKey, true)
      document.removeEventListener('visibilitychange', interrupt)
    }
  }, [ref, smoothWheel, smoothNav])
  return controller
}
