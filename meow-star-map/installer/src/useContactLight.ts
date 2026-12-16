import { useLayoutEffect, type RefObject } from 'react'

/** 向导是独立的 WebView。每个页面只保留一个按触高光，切步时同步清理。 */
export function useContactLight(panel: RefObject<HTMLElement | null>, view: string) {
  useLayoutEffect(() => {
    const node = panel.current
    if (!node || typeof matchMedia !== 'function' || !node.animate) return
    const opaque = matchMedia('(prefers-reduced-transparency: reduce), (forced-colors: active)')
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let stop: (() => void) | undefined
    const clear = () => stop?.()
    const press = (event: PointerEvent | KeyboardEvent) => {
      if (opaque.matches || document.hidden) return
      const { target } = event
      if (!(target instanceof Element) || target.matches(':disabled')) return
      if (event instanceof KeyboardEvent) {
        if (event.repeat || event.isComposing || ![' ', 'Enter'].includes(event.key) || target.matches('input[type=text]')) return
      } else if (event.button !== 0 || !event.isPrimary) return
      const control = target.closest<HTMLElement>('button, .check, .path-row')
      if (!control || control.querySelector('input:disabled')) return
      const rect = control.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const x = event instanceof PointerEvent ? (event.clientX - rect.x) / rect.width : .5
      const y = event instanceof PointerEvent ? (event.clientY - rect.y) / rect.height : .5
      clear()
      control.style.setProperty('--contact', `${x * 100}% ${y * 100}%`)
      const animation = control.animate(
        reduced.matches
          ? [{ opacity: 0.45 }, { opacity: 0 }]
          : [{ opacity: 0.55, '--glow': '15px' }, { opacity: 1, '--glow': '44px', offset: .2 }, { opacity: 0, '--glow': '90px' }],
        { pseudoElement: '::after', duration: reduced.matches ? 100 : 340, easing: 'ease-out' }
      )
      stop = animation.onfinish = animation.oncancel = () => {
        animation.onfinish = animation.oncancel = null
        animation.cancel()
        control.style.removeProperty('--contact')
        stop = undefined
      }
    }
    node.addEventListener('pointerdown', press, { passive: true })
    node.addEventListener('keydown', press)
    node.addEventListener('pointercancel', clear)
    document.addEventListener('visibilitychange', clear)
    opaque.addEventListener('change', clear)
    reduced.addEventListener('change', clear)
    return () => {
      node.removeEventListener('pointerdown', press)
      node.removeEventListener('keydown', press)
      node.removeEventListener('pointercancel', clear)
      document.removeEventListener('visibilitychange', clear)
      opaque.removeEventListener('change', clear)
      reduced.removeEventListener('change', clear)
      clear()
    }
  }, [panel, view])
}
