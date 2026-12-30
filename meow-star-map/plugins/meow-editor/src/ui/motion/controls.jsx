import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useMotionLevel, useMotionTokens } from './react.jsx'
import { applyIndicatorStyle, planNavIndicator } from './transition.js'
import { activity } from './pressure.js'

/**
 * Self-drawn jelly switch following host jelly-switch.css mechanics:
 * - Thumb position transitions via independent CSS `translate` property
 *   (browser continues from current computed value on rapid toggles).
 * - Stretch animates independent `scale` keyframes only, guarded by a
 *   jellyRunning ref so rapid clicks NEVER replay the stretch sequence.
 * - Initial mount never stretches and never slides in (base translate CSS).
 * - Reduced: thumb jumps directly, track color 100ms. Off: instant final state.
 * No <m.span>, no will-change, keyboard Space/Enter and focus ring intact.
 */
export function Switch(props) {
  const { checked, onChange, disabled = false, size = 'md', label = null, id = undefined, className = '', ...rest } = props
  const level = useMotionLevel('controls')
  const isChecked = checked === true
  const animate = level === 'full'
  const [jellyDir, setJellyDir] = useState(null)
  const previousChecked = useRef(isChecked)
  const jellyRunning = useRef(false)
  const knobRef = useRef(null)

  const finishJelly = useCallback(() => {
    jellyRunning.current = false
    setJellyDir(null)
  }, [])

  useLayoutEffect(() => {
    const changed = previousChecked.current !== isChecked
    previousChecked.current = isChecked
    if (!animate || disabled) {
      jellyRunning.current = false
      if (jellyDir !== null) setJellyDir(null)
      return
    }
    if (changed) {
      if (jellyRunning.current) return
      jellyRunning.current = true
      setJellyDir(isChecked ? 'on' : 'off')
    }
  }, [animate, disabled, isChecked, jellyDir])

  useEffect(() => {
    const knob = knobRef.current
    if (!knob) return undefined
    knob.addEventListener('animationcancel', finishJelly)
    return () => knob.removeEventListener('animationcancel', finishJelly)
  }, [finishJelly])

  return (
    <button
      {...rest}
      type="button"
      id={id}
      role="switch"
      data-msm-motion="controls"
      data-size={size}
      aria-checked={isChecked}
      aria-label={label || rest['aria-label']}
      disabled={disabled}
      data-jelly-dir={animate && jellyDir ? jellyDir : undefined}
      onClick={() => { if (!disabled) onChange?.(!isChecked) }}
      className={'me-switch ' + className}
    >
      <span
        ref={knobRef}
        className="me-switch-thumb"
        aria-hidden="true"
        onAnimationEnd={finishJelly}
      />
    </button>
  )
}

function startIndicatorAnim(el, keyframes, duration, easing, onDone) {
  if (!el?.animate) return null
  const animation = el.animate(keyframes, { duration, easing, fill: 'none' })
  const release = activity.begin()
  let done = false
  const finish = (completed) => {
    if (done) return
    done = true
    release()
    onDone?.(completed, animation)
  }
  animation.onfinish = () => finish(true)
  animation.oncancel = () => finish(false)
  return {
    animation,
    cancel() {
      try { animation.cancel() } catch { /* idle */ }
      finish(false)
    },
    isRunning() { return !done }
  }
}

function relativeRect(r, navBox, nav) {
  return {
    left: r.left - navBox.left + (nav.scrollLeft || 0) - (nav.clientLeft || 0),
    top: r.top - navBox.top + (nav.scrollTop || 0) - (nav.clientTop || 0),
    width: r.width,
    height: r.height
  }
}

/**
 * Sliding selection pill for tab rows and tool rails.
 * - Renders only in navigation full mode; reduced/off rely on static
 *   aria-current / aria-pressed highlight of the buttons.
 * - Writes final inline geometry (left:0/top:0 + width/height + translate +
 *   scale) and plays WAAPI with fill:none, reading visual rect before cancel.
 * - Position retargets immediately on rapid clicks; an in-flight scale stretch
 *   continues rather than restarting its keyframe sequence.
 */
export function NavIndicator({ containerRef, activeKey, axis = 'x', className = '', group = 'navigation', visible = true }) {
  const level = useMotionLevel(group)
  const tokens = useMotionTokens()
  const ref = useRef(null)
  const stateRef = useRef({
    initialized: false, translateHandle: null, scaleHandle: null,
    resizePending: false, activeKey: null
  })

  const alignFinal = useCallback(() => {
    const nav = containerRef.current
    const el = ref.current
    if (!nav || !el) return false
    const target = nav.querySelector(`[data-nav-key="${CSS.escape(String(activeKey))}"]`)
    if (!target) { el.style.opacity = '0'; return false }
    el.style.opacity = ''
    const navBox = nav.getBoundingClientRect()
    const to = relativeRect(target.getBoundingClientRect(), navBox, nav)
    applyIndicatorStyle(el, { ...planNavIndicator({ to, container: { width: nav.clientWidth || navBox.width, height: nav.clientHeight || navBox.height } }).style })
    stateRef.current.initialized = true
    return true
  }, [activeKey, containerRef])

  useLayoutEffect(() => {
    if (level !== 'full' || !visible) return undefined
    const nav = containerRef.current
    const el = ref.current
    if (!nav || !el) return undefined
    const st = stateRef.current
    const target = nav.querySelector(`[data-nav-key="${CSS.escape(String(activeKey))}"]`)
    if (!target) return undefined

    const navBox = nav.getBoundingClientRect()
    const container = { width: nav.clientWidth || navBox.width, height: nav.clientHeight || navBox.height }
    const to = relativeRect(target.getBoundingClientRect(), navBox, nav)
    const initializedForLayout = st.initialized
    const from = initializedForLayout ? relativeRect(el.getBoundingClientRect(), navBox, nav) : null

    const plan = planNavIndicator({
      from, to, container, axis,
      animate: st.initialized || false,
      duration: tokens.ms.indicator
    })
    if (plan.kind === 'hide') return undefined

    // Cancel only our previous handles after from has been measured.
    st.translateHandle?.cancel()
    st.translateHandle = null
    st.initialized = true
    st.activeKey = String(activeKey)
    applyIndicatorStyle(el, plan.style)
    el.style.opacity = ''

    if (plan.kind !== 'animate') {
      st.resizePending = false
      return undefined
    }

    const animation = plan.animation
    st.translateHandle = startIndicatorAnim(el, animation.translateKeyframes, animation.duration, animation.easing, (completed) => {
      if (completed) st.translateHandle = null
      if (st.resizePending && !st.translateHandle && !st.scaleHandle?.isRunning()) {
        st.resizePending = false
        alignFinal()
      }
    })

    // Scale stretch continues if already running; rapid clicks only retarget position.
    const scaleRunning = !!st.scaleHandle?.isRunning()
    if (!scaleRunning) {
      st.scaleHandle = startIndicatorAnim(el, animation.scaleKeyframes, animation.duration, animation.easing, (completed) => {
        if (completed) st.scaleHandle = null
        if (st.resizePending && !st.scaleHandle && !st.translateHandle) {
          st.resizePending = false
          alignFinal()
        }
      })
    }
  }, [activeKey, level, visible, axis, containerRef, tokens, alignFinal])

  const alignRef = useRef(alignFinal)
  alignRef.current = alignFinal

  useEffect(() => {
    if (level !== 'full' || !visible) return undefined
    const st = stateRef.current
    const nav = containerRef.current
    if (!nav) return undefined
    // Child layout effects run BEFORE ancestor host refs (containerRef) attach;
    // passive effects run after the whole commit, so guarantee first paint state
    // here even before the async ResizeObserver first notification arrives.
    if (!st.initialized) alignRef.current()
    const onScroll = () => {
      st.translateHandle?.cancel()
      st.scaleHandle?.cancel()
      st.scaleHandle = null
      st.translateHandle = null
      st.resizePending = false
      alignRef.current()
    }
    const onResize = () => {
      if (st.translateHandle?.isRunning() || st.scaleHandle?.isRunning()) {
        st.resizePending = true
        return
      }
      alignRef.current()
    }
    let observer
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(onResize)
      observer.observe(nav)
      for (const button of nav.querySelectorAll('[data-nav-key]')) observer.observe(button)
    }
    nav.addEventListener('scroll', onScroll, { passive: true })
    document.addEventListener('visibilitychange', onScroll)
    return () => {
      observer?.disconnect()
      nav.removeEventListener('scroll', onScroll)
      document.removeEventListener('visibilitychange', onScroll)
    }
  }, [containerRef, level, visible])

  // Cancel WAAPI only on unmount or leaving full; never on routine activeKey
  // switches, so rapid clicks do not cancel/restart the scale stretch sequence.
  useLayoutEffect(() => () => {
    const st = stateRef.current
    st.translateHandle?.cancel()
    st.scaleHandle?.cancel()
    st.translateHandle = null
    st.scaleHandle = null
    st.initialized = false
    st.resizePending = false
  }, [level, visible])

  if (level !== 'full') return null
  return <span ref={ref} className={'me-nav-indicator ' + className} aria-hidden="true" />
}

export function Skeleton({ width = null, height = null, radius = 8, className = '' }) {
  return <span className={'me-skeleton ' + className} aria-hidden="true"
    style={{ width, height, borderRadius: radius }} />
}

export const SPIN_CLASS = 'me-spin'
