import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { AnimatePresence, usePresence, useMotionValue, animate } from 'motion/react'
import { useMotionLevel, useMotionTokens } from './react.jsx'
import { EASE_POINTS, REDUCED_MS, surfaceSpec } from './tokens.js'
import { activity } from './pressure.js'

/**
 * Official Motion AnimatePresence: retains conditional children through exit,
 * provides real PresenceContext (so useIsPresent / usePresence work for Story
 * and DialogLayer) and never blocks new content with mode="wait".
 */
export function MotionPresence({ children = null, onExitComplete = undefined, initial = true }) {
  return (
    <AnimatePresence initial={initial} onExitComplete={onExitComplete}>
      {children}
    </AnimatePresence>
  )
}

function setRef(target, value) {
  if (!target) return
  try {
    if (typeof target === 'function') target(value)
    else target.current = value
  } catch { /* read-only external ref should not break surface */ }
}

const clamp01 = (n) => Math.max(0, Math.min(1, n))
const round3 = (n) => Math.round(n * 1000) / 1000
const mix = (from, to, t) => from + (to - from) * t

/**
 * Single animated surface driven by a Motion MotionValue (`progress`) writing
 * plain DOM styles. Does NOT use m.* / motion.* so Motion never injects a
 * permanent inline will-change. Uses independent CSS `translate` / `scale`
 * properties so layout `transform` (e.g. centering buttons) is never clobbered.
 * Temporary will-change is applied only while an animation runs and cleared on
 * finish, interruption, hidden document, off mode and unmount.
 */
export function MotionSurface(props) {
  const {
    as: Comp = 'div', preset = 'panel', group = 'overlays', menuSide = 'below',
    children = null, className = '', style = null, onExitComplete = null,
    ref: forwardedRef = null, ...rest
  } = props
  const level = useMotionLevel(group)
  const tokens = useMotionTokens()
  const [present, safeToRemove] = usePresence()
  const spec = useMemo(() => surfaceSpec(preset, menuSide, tokens), [preset, menuSide, tokens])
  const move = level === 'full' && spec.spatial

  const localRef = useRef(null)
  const attachRef = useCallback((node) => {
    localRef.current = node
    setRef(forwardedRef, node)
  }, [forwardedRef])

  // Start immediately at final state in off mode; in animated modes useLayoutEffect
  // below writes progress=0 (or current progress) before the browser paints.
  const progress = useMotionValue(level === 'off' ? 1 : 0)
  const removeRef = useRef(safeToRemove)
  removeRef.current = safeToRemove
  const onExitCompleteRef = useRef(onExitComplete)
  onExitCompleteRef.current = onExitComplete

  // Continuous style projection from progress. Clears translate/scale whenever
  // movement is disabled so switching full -> reduced/off mid-flight never
  // leaves residual offsets on the element.
  useLayoutEffect(() => {
    const el = localRef.current
    if (!el) return
    const hidden = spec.hidden
    const apply = (raw) => {
      const p = Number.isFinite(raw) ? raw : 1
      const opacity = clamp01(mix(hidden.opacity, 1, p))
      el.style.opacity = String(round3(opacity))
      if (move) {
        el.style.translate = `${round3(mix(hidden.x, 0, p))}px ${round3(mix(hidden.y, 0, p))}px`
        el.style.scale = `${round3(mix(hidden.scale, 1, p))}`
      } else {
        if (el.style.translate) el.style.translate = ''
        if (el.style.scale) el.style.scale = ''
      }
    }
    apply(progress.get())
    const unsubscribe = progress.on('change', apply)
    return () => {
      unsubscribe()
      if (el.style.willChange) el.style.willChange = ''
    }
  }, [progress, move, spec])

  useLayoutEffect(() => {
    const el = localRef.current
    const target = present ? 1 : 0
    let cancelled = false
    let released = false
    let lease = null
    const clearWillChange = () => { if (el && el.style.willChange) el.style.willChange = '' }
    const releaseActivity = () => {
      if (released) return
      released = true
      lease?.()
    }
    const complete = () => {
      if (cancelled) return
      clearWillChange()
      if (!present) {
        const remove = removeRef.current
        remove?.()
        onExitCompleteRef.current?.()
      }
    }

    const distance = Math.abs(target - progress.get())
    if (level === 'off' || el?.ownerDocument.hidden || distance < 0.001) {
      progress.jump(target)
      clearWillChange()
      if (!present) queueMicrotask(complete)
      return () => { cancelled = true }
    }

    if (el) el.style.willChange = move && present ? 'opacity, translate, scale' : 'opacity'
    lease = activity.begin()

    const ms = level === 'reduced' ? REDUCED_MS : (present ? spec.enterMs : tokens.ms.exit)
    const direction = present ? 1 : -1
    const speed = Math.max(0, direction * progress.getVelocity())
    const seconds = (ms / 1000) * Math.max(0.32, Math.sqrt(distance)) / (1 + Math.min(speed, 8) * 0.025)
    const handleComplete = () => { releaseActivity(); complete() }
    const animation = move && present
      ? animate(progress, target, {
        type: 'spring', bounce: spec.bounce, duration: seconds,
        velocity: direction * Math.min(speed, distance / seconds),
        onComplete: handleComplete
      })
      : animate(progress, target, {
        duration: seconds, ease: EASE_POINTS.standard, onComplete: handleComplete
      })

    // If the window is hidden mid-animation, settle to the target state and
    // release layers/exit cleanly instead of resuming stale half-open motion.
    const onVisibility = () => {
      if (!document.hidden || cancelled) return
      animation.stop()
      progress.jump(target)
      releaseActivity()
      clearWillChange()
      if (!present) queueMicrotask(complete)
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelled = true
      animation.stop()
      releaseActivity()
      clearWillChange()
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [present, level, move, progress, spec, tokens])

  const mergedStyle = {
    ...style,
    ...(menuSide && preset === 'menu' ? { transformOrigin: spec.origin } : null),
    ...(!present ? { pointerEvents: 'none' } : null)
  }
  return (
    <Comp
      {...rest}
      ref={attachRef}
      className={className}
      style={mergedStyle}
      data-msm-surface=""
      data-msm-motion={group}
      data-me-preset={preset}
      inert={!present || props.inert ? true : undefined}
      aria-hidden={!present ? true : props['aria-hidden']}
    >
      {children}
    </Comp>
  )
}
