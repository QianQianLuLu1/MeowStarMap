import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MotionPresence, MotionSurface } from './presence.jsx'
import { getLayerController, getPortalHost, PortalScope } from './modal.jsx'
import { useMotion, useMotionTokens } from './react.jsx'
import { followAnchor } from './anchor.js'

/**
 * Delegated non-interactive tooltip for [data-tip] elements (icon buttons and
 * disabled-reason wrappers). Shows on mouse hover after a short delay and
 * immediately on keyboard focus; never captures pointer events, never traps
 * focus. Motion follows overlays fade (full 180/150ms, reduced 100ms, off instant).
 */
export function TooltipRoot() {
  const tokens = useMotionTokens()
  const {owns} = useMotion()
  const tooltipId = useId()
  const [tip, setTip] = useState(null)
  const timerRef = useRef(0)
  const onMeasured = useCallback((pos) => {
    setTip(prev => !prev || (prev.ready && prev.top === pos.top && prev.left === pos.left && prev.maxWidth === pos.maxWidth)
      ? prev : { ...prev, ...pos, ready: true })
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    let anchor = null
    let observer = null
    const clearTimer = () => { clearTimeout(timerRef.current); timerRef.current = 0 }
    const detach = () => {
      clearTimer()
      observer?.disconnect()
      if (anchor) {
        const ids = (anchor.getAttribute('aria-describedby') || '').split(/\s+/).filter(id => id && id !== tooltipId)
        if (ids.length) anchor.setAttribute('aria-describedby', ids.join(' '))
        else anchor.removeAttribute('aria-describedby')
      }
      anchor = null
    }
    const hide = () => { detach(); setTip(null) }
    const show = (target) => {
      const text = target?.getAttribute('data-tip')
      if (!text || !target.isConnected || !owns(target) || target.closest('[hidden],[inert]')) return
      detach()
      anchor = target
      if (text !== target.getAttribute('aria-label')) {
        target.setAttribute('aria-describedby', [target.getAttribute('aria-describedby'), tooltipId].filter(Boolean).join(' '))
      }
      observer = new MutationObserver(() => {
        if (!target.isConnected || target.closest('[hidden],[inert]') || text !== target.getAttribute('data-tip')) hide()
      })
      observer.observe(target.closest('[data-me-motion]'), {
        childList: true, subtree: true, attributeFilter: ['data-tip','hidden','inert']
      })
      setTip({ text, anchor: target, ready: false })
    }
    const findAnchor = (target) => {
      if (!(target instanceof Element)) return null
      const el = target.closest('[data-tip]')
      if (!el || el.getAttribute('data-tip-disabled') === 'true') return null
      if (!owns(el)) return null
      return el
    }
    const onOver = (event) => {
      const el = findAnchor(event.target)
      if (!el || el === anchor) return
      clearTimer()
      timerRef.current = setTimeout(() => { if (!document.hidden) show(el) }, tokens.timers.tooltip)
    }
    const onOut = (event) => {
      if (!anchor && !timerRef.current) return
      const from = findAnchor(event.target)
      const to = findAnchor(event.relatedTarget)
      if (from && from === to) return
      hide()
    }
    const onFocusIn = (event) => {
      const el = findAnchor(event.target)
      if (el?.matches(':focus-visible')) { clearTimer(); show(el) }
      else hide()
    }
    const onFocusOut = (event) => {
      if (anchor && event.relatedTarget && anchor.contains(event.relatedTarget)) return
      if (event.relatedTarget && findAnchor(event.relatedTarget)) return
      hide()
    }
    const onKeyDown = (event) => { if (event.key === 'Escape') hide() }
    const controller = getLayerController(document)
    const unsubscribeLayers = controller?.subscribe(() => {
      const top = controller.top()
      if (top?.kind === 'modal' && anchor && top.getNode() && !top.getNode().contains(anchor)) hide()
    })

    document.addEventListener('pointerover', onOver, true)
    document.addEventListener('pointerout', onOut, true)
    document.addEventListener('pointerdown', hide, true)
    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('focusout', onFocusOut, true)
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      detach()
      unsubscribeLayers?.()
      document.removeEventListener('pointerover', onOver, true)
      document.removeEventListener('pointerout', onOut, true)
      document.removeEventListener('pointerdown', hide, true)
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('focusout', onFocusOut, true)
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [tokens.timers.tooltip, tooltipId, owns])

  const host = getPortalHost()
  if (!host) return null
  return createPortal(
    <PortalScope>
      <MotionPresence>
        {tip && <TooltipBubble key="me-tooltip" id={tooltipId} tip={tip} onMeasured={onMeasured} />}
      </MotionPresence>
    </PortalScope>,
    host
  )
}

function TooltipBubble({ id, tip, onMeasured }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    return followAnchor(tip.anchor, el, r => {
      const w = el.offsetWidth || 160, h = el.offsetHeight || 28
      const vw = window.innerWidth || 1024, vh = window.innerHeight || 768
      const margin = 8, gap = 7
      let left = r.left + r.width / 2 - w / 2
      left = Math.round(Math.min(Math.max(margin, left), Math.max(margin, vw - w - margin)))
      let top = Math.round(r.top - h - gap)
      if (top < margin) top = Math.round(r.bottom + gap)
      top = Math.max(margin, Math.min(top, vh - h - margin))
      onMeasured({ left, top, maxWidth: Math.min(320, vw - margin * 2) })
    })
  }, [tip.anchor, tip.text, onMeasured])
  return (
    <MotionSurface
      ref={ref}
      group="overlays"
      preset="fade"
      role="tooltip"
      id={id}
      className="me-tooltip"
      style={{
        position: 'fixed',
        left: tip.left ?? 0,
        top: tip.top ?? 0,
        maxWidth: tip.maxWidth ?? 320,
        visibility: tip.ready ? 'visible' : 'hidden',
        pointerEvents: 'none',
        zIndex: 5000
      }}
    >
      {tip.text}
    </MotionSurface>
  )
}
