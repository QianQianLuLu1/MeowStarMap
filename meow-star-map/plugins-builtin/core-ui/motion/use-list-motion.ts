// @core-change: 仅在普通列表换数据时测量行位置，虚拟图库继续由各视图调度。
import { useLayoutEffect, useRef } from 'react'
import { motionMs } from './policy'
import { useMotionSettings } from './settings'

type Position = { x: number; y: number }

export function useListMotion<T extends HTMLElement>(items: readonly unknown[] | null, visible?: boolean) {
  const list = useRef<T>(null)
  const positions = useRef(new Map<HTMLElement, Position>())
  const running = useRef(new Map<HTMLElement, Animation>())
  const width = useRef(0)
  const level = useMotionSettings().level('feedback')

  useLayoutEffect(() => {
    const active = running.current
    return () => {
      for (const animation of active.values()) animation.cancel()
      active.clear()
    }
  }, [level])

  useLayoutEffect(() => {
    const container = list.current
    const previous = positions.current
    const next = new Map<HTMLElement, Position>()
    positions.current = next
    const active = running.current
    if (!container || !items || level === 'off') {
      for (const animation of active.values()) animation.cancel()
      active.clear()
      return
    }
    const bounds = container.getBoundingClientRect()
    const updating = previous.size > 0 && bounds.width === width.current
    width.current = bounds.width
    const pending: [HTMLElement, Keyframe[], number][] = []
    for (const row of container.children) {
      if (!(row instanceof HTMLElement)) continue
      const x = row.offsetLeft
      const y = row.offsetTop
      next.set(row, { x, y })
      if (!updating || bounds.top + y > window.innerHeight || bounds.top + y + row.offsetHeight < 0) continue
      const from = previous.get(row)
      if (!from) {
        pending.push([row, [{ opacity: 0 }, { opacity: 1 }], level === 'full' ? motionMs.load : 100])
      } else if (level === 'full') {
        // 上次补位未结束时，将当前可见偏移加回原坐标，反向操作无需先跳到终点。
        const transform = active.has(row) ? getComputedStyle(row).transform : 'none'
        const offset = transform === 'none' ? null : new DOMMatrixReadOnly(transform)
        const dx = from.x - x + (offset?.e ?? 0)
        const dy = from.y - y + (offset?.f ?? 0)
        if (Math.abs(dx) + Math.abs(dy) > 0.5) {
          pending.push([row, [
            { transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }
          ], motionMs.switch])
        }
      }
    }
    for (const animation of active.values()) animation.cancel()
    active.clear()
    for (const [row, frames, duration] of pending) {
      const animation = row.animate(frames, { duration, easing: 'cubic-bezier(.2,0,0,1)' })
      active.set(row, animation)
      animation.onfinish = () => {
        if (active.get(row) === animation) active.delete(row)
      }
    }
  }, [items, visible, level])

  return list
}
