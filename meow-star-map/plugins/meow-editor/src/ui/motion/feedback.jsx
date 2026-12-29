import { Check, CircleAlert, X } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { MotionSurface } from './presence.jsx'
import { useContentTransition, useMotionBudget, useMotionLevel, useMotionTokens } from './react.jsx'
import { parseTranslateScale, playOwned } from './transition.js'

// Only move surviving items after the stack changes size. Their MotionSurface
// owns translate and opacity, so use transform for this independent offset.
export function useStackMotion(selector, active = true, revision = undefined) {
  const ref = useRef(null)
  const measureNow = useRef(null)
  const level = useMotionLevel('feedback')
  const tokens = useMotionTokens()
  const { pressure } = useMotionBudget()
  useLayoutEffect(() => {
    const stack = ref.current
    if (!stack || !active || level !== 'full' || pressure >= 2 || typeof ResizeObserver === 'undefined') return
    const items = new Map()
    const measure = () => {
      const nodes = new Set(stack.querySelectorAll(selector))
      for (const [el, item] of items) {
        if (nodes.has(el)) continue
        item.handle?.cancel()
        items.delete(el)
      }
      const base = stack.offsetTop
      const changes = []
      for (const el of nodes) {
        const y = base + el.offsetTop
        const prev = items.get(el)
        if (prev?.y === y) continue
        const moving = prev?.handle && parseTranslateScale(getComputedStyle(el).transform)
        const delta = prev ? prev.y + (moving?.y || 0) - y : 0
        changes.push({el, y, prev, delta})
      }
      // Read every live offset before cancelling any in-flight animation.
      for (const {el, y, prev, delta} of changes) {
        prev?.handle?.cancel()
        const handle = Math.abs(delta) >= .5 && !el.inert && playOwned(el, [
          { transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }
        ], { duration: tokens.ms.release, easing: tokens.ease.standard }, { decorative: true, pressure })
        items.set(el, { y, handle: handle || null })
      }
    }
    const observer = new ResizeObserver(measure)
    observer.observe(stack)
    measureNow.current = measure
    measure()
    return () => {
      measureNow.current = null
      observer.disconnect()
      for (const item of items.values()) item.handle?.cancel()
    }
  }, [selector, active, level, tokens, pressure])
  useLayoutEffect(() => { if (revision !== undefined) measureNow.current?.() }, [revision])
  return ref
}

export function feedbackRole(kind) {
  return kind === 'alert' || kind === 'error' ? 'alert' : 'status'
}

/**
 * Result feedback shown near the action. Callers render success only after the
 * request actually succeeded. Standalone Feedback is safe outside
 * MotionPresence (Motion's usePresence returns isPresent=true when unwrapped),
 * and never traps action buttons inside an inert subtree by itself. Prefer
 * placing interactive buttons in a sibling container outside the live region.
 */
export function Feedback(props) {
  const { kind = 'status', preset = 'rise', children = null, className = '', ...rest } = props
  const role = feedbackRole(kind)
  return (
    <MotionSurface
      {...rest}
      group="feedback"
      preset={preset}
      className={'me-feedback ' + (role === 'alert' ? 'me-feedback-alert ' : '') + className}
      role={role}
    >
      {children}
    </MotionSurface>
  )
}

/**
 * Single transient notice item. Outer wrapper is neutral; the message span owns
 * role="alert" (error) or role="status" (normal), and the close button is a
 * sibling OUTSIDE the live region so it stays accessible and clickable.
 */
export function Toast(props) {
  const { message, kind = 'status', onClose = null, className = '', ...rest } = props
  const role = kind === 'error' || kind === 'alert' ? 'alert' : 'status'
  const visualKind = role === 'alert' ? 'error' : kind
  const Icon = role === 'alert' ? CircleAlert : kind === 'success' ? Check : null
  const copy = useRef(null)
  const symbol = useRef(null)
  useContentTransition(copy, message, { group: 'feedback', axis: 'none', ms: useMotionTokens().ms.quick })
  useContentTransition(symbol, visualKind, { group: 'feedback', axis: 'none', decorative: true })
  return (
    <MotionSurface {...rest} group="feedback" preset="toast" className={'me-notice me-toast me-toast-' + visualKind + ' ' + className}>
      {Icon && <Icon ref={symbol} size={16} aria-hidden="true" className="me-toast-icon"/>}
      <span ref={copy} className="me-toast-msg" role={role}>{message}</span>
      {onClose && (
        <button type="button" className="me-toast-close" aria-label="关闭提示" onClick={onClose}>
          <X size={14} />
        </button>
      )}
    </MotionSurface>
  )
}

/**
 * Determinate progress uses independent CSS `scale` transition (interruptible
 * from current computed value, zero JS frame loop, no will-change). Reduced and
 * off update the bar immediately to the true ratio while numeric ARIA values
 * and visible text remain accurate. Indeterminate shows a clearly non-numeric
 * track; callers display accompanying status text.
 */
export function ProgressBar(props) {
  const { value, max = 100, label = null, className = '' } = props
  const maxNum = Number.isFinite(Number(max)) && Number(max) > 0 ? Number(max) : 0
  const num = value == null ? NaN : Number(value)
  const determinate = Number.isFinite(num) && maxNum > 0
  const clamped = determinate ? Math.max(0, Math.min(maxNum, num)) : 0
  const ratio = determinate ? clamped / maxNum : null
  const ariaNow = determinate ? Math.round(clamped * 100) / 100 : undefined
  return (
    <div
      className={'me-bar-track ' + className}
      role="progressbar"
      aria-label={label || undefined}
      aria-valuemin={0}
      aria-valuemax={maxNum > 0 ? maxNum : undefined}
      aria-valuenow={ariaNow}
      data-indeterminate={determinate ? undefined : 'true'}
    >
      {determinate
        ? <span className="me-bar-fill" style={{ scale: `${ratio} 1` }} />
        : <span className="me-bar-indeterminate" aria-hidden="true" />}
    </div>
  )
}
