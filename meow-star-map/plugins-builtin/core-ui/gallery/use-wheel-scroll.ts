import { useEffect, type RefObject } from 'react'

/** 离散滚轮（鼠标）判定阈值：delta 大于该值按鼠标处理 */
const DISCRETE_MIN = 60
/** 单格目标位移比例：鼠标 0.5，触控板接近原生 */
const MOUSE_SCALE = 0.5
const TRACKPAD_SCALE = 0.9
/** 每帧速度衰减；与冲量系数配合，单格总位移 ≈ delta * scale */
const FRICTION = 0.86
const STOP_EPSILON = 0.2

/**
 * 速度累积滚轮：事件只给速度加冲量，帧循环按摩擦衰减并直接位移。
 * 与逐格目标缓动不同，连续滚轮会叠加速度并保持连续移动，不会每格减速到停。
 * 只接管滚轮，不改变滚动条拖拽与键盘；低动态偏好下不接管。
 */
export function useWheelScroll(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = ref.current
    if (!element) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    let velocity = 0
    let frame: number | null = null

    const tick = (): void => {
      // NaN 进入速度后 DOM 赋值被忽略、停止判定也永不为真，会让 rAF 无限空转
      if (!Number.isFinite(velocity)) {
        velocity = 0
        frame = null
        return
      }
      const max = Math.max(0, element.scrollHeight - element.clientHeight)
      const next = Math.min(Math.max(element.scrollTop + velocity, 0), max)
      const moved = next - element.scrollTop
      element.scrollTop = next
      velocity *= FRICTION
      if (moved === 0 || Math.abs(velocity) < STOP_EPSILON) {
        velocity = 0
        frame = null
        return
      }
      frame = requestAnimationFrame(tick)
    }

    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey || event.defaultPrevented || event.deltaY === 0) return
      event.preventDefault()
      const unit =
        event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1
      const delta = event.deltaY * unit
      if (!Number.isFinite(delta)) return
      const scale = Math.abs(delta) >= DISCRETE_MIN ? MOUSE_SCALE : TRACKPAD_SCALE
      velocity += delta * scale * (1 - FRICTION)
      if (frame === null) frame = requestAnimationFrame(tick)
    }

    const stop = (): void => {
      velocity = 0
      if (frame !== null) cancelAnimationFrame(frame)
      frame = null
    }

    element.addEventListener('wheel', onWheel, { passive: false })
    // 菜单在滚动容器外：点击任何位置都要停住惯性，避免和程序化平滑滚动抢滚动
    window.addEventListener('pointerdown', stop)
    return () => {
      element.removeEventListener('wheel', onWheel)
      window.removeEventListener('pointerdown', stop)
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [ref])
}
