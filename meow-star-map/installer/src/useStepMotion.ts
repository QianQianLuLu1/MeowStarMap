import { useLayoutEffect, useRef } from 'react'

/** 保留玻璃面板与一个内容层。切换时旧页面立即卸载，避免两个进度页同时订阅事件。 */
export function useStepMotion(view: string, step: number) {
  const panel = useRef<HTMLElement>(null)
  const previous = useRef(step)
  const active = useRef<Animation | null>(null)

  useLayoutEffect(() => {
    if (typeof matchMedia !== 'function') return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const settle = () => {
      active.current?.cancel()
      active.current = null
    }
    reduced.addEventListener('change', settle)
    document.addEventListener('visibilitychange', settle)
    return () => {
      reduced.removeEventListener('change', settle)
      document.removeEventListener('visibilitychange', settle)
      settle()
    }
  }, [])

  useLayoutEffect(() => {
    const node = panel.current
    const body = node?.firstElementChild
    if (!node || !body) return
    const direction = Math.sign(step - previous.current)
    previous.current = step
    node.dataset.direction = direction < 0 ? 'back' : 'forward'
    node.scrollTop = 0
    const heading = body.querySelector('h1')
    if (heading) {
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
    }

    if (view === 'loading' || !body.animate || typeof matchMedia !== 'function') return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const moving = direction !== 0 && !reduced
    let opacity = moving ? 0.56 : 0.8
    let transform = moving ? `translateX(${direction * 14}px)` : 'none'
    // 快速返回时从屏幕上的位置继续，避免二次降亮度或瞬移到另一边。
    if (active.current) {
      const style = getComputedStyle(body)
      opacity = Number(style.opacity)
      if (moving) transform = style.transform
      active.current.cancel()
    }
    const animation = body.animate(
      [{ opacity, transform }, { opacity: 1, transform: 'none' }],
      { duration: reduced ? 100 : moving ? 240 : 160, easing: 'cubic-bezier(.2,0,0,1)' }
    )
    active.current = animation
    animation.onfinish = () => {
      if (active.current === animation) active.current = null
    }
  }, [view, step])

  return panel
}
