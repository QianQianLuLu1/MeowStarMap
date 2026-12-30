import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { buildTokens, GROUPS } from './tokens.js'
import { getMotionSource } from './settings.js'
import { activity, createPressureModel, detectHardwarePressure } from './pressure.js'
import { enterTransition } from './transition.js'

/** @type {import('react').Context<any>} */
const PreferenceContext = createContext(null)
/** @type {import('react').Context<number>} */
const PressureContext = createContext(0)
/** @type {import('react').Context<any>} */
const TokensContext = createContext(null)

/**
 * Plugin-owned root attributes. Never writes data-motion* (reserved for host
 * root per PLUGIN-DEVELOPMENT.md:396). Also used as the marker for plugin frame
 * sampling and CSS hooks on .me-root and portal scope roots.
 */
export function motionAttributes(snap) {
  const attrs = { 'data-me-motion': snap.effective }
  for (const group of GROUPS) attrs['data-me-motion-' + group] = snap.levels[group]
  return attrs
}

/** Inline CSS custom properties so JS tokens and CSS share host durations. */
export function motionDurationStyle(durations) {
  /** @type {Record<string, string>} */
  const style = {}
  for (const [key, value] of Object.entries(durations || {})) style['--me-' + key] = value + 'ms'
  style['--me-jelly'] = '300ms'
  return /** @type {import('react').CSSProperties} */ (style)
}

function createPressureStore(initial = 0) {
  let value = initial
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
    set(next) {
      if (next === value) return
      value = next
      for (const fn of [...listeners]) fn()
    }
  }
}

function defaultMedia() {
  try {
    const mql = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : typeof globalThis.matchMedia === 'function'
        ? globalThis.matchMedia('(prefers-reduced-motion: reduce)')
        : null
    return mql
  } catch { return null }
}

export function MotionProvider({ ctx, children }) {
  const hostMotion = ctx?.ui?.motion || null
  const media = useMemo(defaultMedia, [])
  const source = useMemo(() => getMotionSource(hostMotion, media), [hostMotion, media])
  const snap = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot)
  const tokens = useMemo(() => buildTokens(snap.durations), [snap.durations])
  const level = useMemo(() => (group) => source.getSnapshot().levels[group] ?? source.getSnapshot().effective, [source])

  const minimum = useState(() => detectHardwarePressure())[0]
  const pressureStore = useMemo(() => createPressureStore(minimum), [minimum])
  const pressure = useSyncExternalStore(pressureStore.subscribe, pressureStore.getSnapshot, pressureStore.getSnapshot)
  const roots = useMemo(() => new Set(), [])
  const applyScope = useCallback((el) => {
    el.setAttribute('data-me-pressure', String(pressureStore.getSnapshot()))
    el.setAttribute('data-page-hidden', String(!!el.ownerDocument.hidden))
  }, [pressureStore])
  const register = useCallback((el) => {
    roots.add(el)
    applyScope(el)
    return () => { roots.delete(el) }
  }, [roots, applyScope])
  const owns = useCallback(target => roots.has(target?.closest?.('[data-me-motion]')), [roots])

  // Write data-me-pressure imperatively on plugin roots/portals without causing
  // React re-renders of Workbench or grids when scheduling pressure changes.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const apply = () => roots.forEach(applyScope)
    apply()
    document.addEventListener('visibilitychange', apply)
    const unsubscribe = pressureStore.subscribe(apply)
    return () => {
      document.removeEventListener('visibilitychange', apply)
      unsubscribe()
    }
  }, [pressureStore, roots, applyScope])

  const effectiveRef = useRef(snap.effective)
  effectiveRef.current = snap.effective

  // Frame-pressure sampler: runs only during plugin animations or active
  // plugin interactions/scroll/resize, never when hidden or global motion off.
  // Host explicitly excludes [data-msm-extension] from its own sampler, so the
  // plugin measures its own DOM. Pressure never mutates visual mode/levels.
  useEffect(() => {
    if (typeof document === 'undefined' || typeof requestAnimationFrame !== 'function') return
    const model = createPressureModel({ minimumPressure: minimum })
    let raf = 0, last = 0, start = 0, extendSample = false, intervals = []
    const publishPressure = () => pressureStore.set(model.pressure)
    const stop = () => {
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      last = 0
      intervals = []
      extendSample = false
    }
    const measure = (now) => {
      raf = 0
      if (document.hidden || effectiveRef.current === 'off') { stop(); return }
      if (last) intervals.push(now - last)
      else { start = now; extendSample = false }
      last = now
      if (now - start >= 200 && intervals.length >= 4) {
        const keep = extendSample
        extendSample = false
        model.sample(intervals)
        publishPressure()
        if (!keep && !activity.active) { intervals = []; last = 0; return }
        intervals = []
        start = now
      }
      raf = requestAnimationFrame(measure)
    }
    const ensure = () => {
      if (!raf && !document.hidden && effectiveRef.current !== 'off') raf = requestAnimationFrame(measure)
    }
    const poke = (event) => {
      if (!owns(event.target)) return
      extendSample = true
      ensure()
    }
    const onResize = () => { extendSample = true; ensure() }
    const onVisibility = () => { if (document.hidden) stop(); else ensure() }
    const onActivity = (active) => {
      if (active) { extendSample = true; ensure() }
    }
    const unActivity = activity.subscribe(onActivity)
    document.addEventListener('scroll', poke, true)
    document.addEventListener('pointerdown', poke, true)
    document.addEventListener('keydown', poke, true)
    document.addEventListener('animationstart', poke, true)
    document.addEventListener('transitionstart', poke, true)
    window.addEventListener('resize', onResize)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      unActivity()
      document.removeEventListener('scroll', poke, true)
      document.removeEventListener('pointerdown', poke, true)
      document.removeEventListener('keydown', poke, true)
      document.removeEventListener('animationstart', poke, true)
      document.removeEventListener('transitionstart', poke, true)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('visibilitychange', onVisibility)
      stop()
    }
  }, [minimum, pressureStore, owns, snap.effective, snap.mode])

  // Host resets its FrameBudget whenever preferences publish; do the same for
  // local effective switches (especially leaving 'off') so stale windows do not
  // count toward the new period.
  useEffect(() => {
    pressureStore.set(minimum)
  }, [minimum, pressureStore, snap.effective, snap.mode])

  const prefValue = useMemo(() => ({
    ...snap, level, tokens, durations: snap.durations, subscribe: source.subscribe, register, owns
  }), [snap, level, tokens, source, register, owns])

  return (
    <PreferenceContext.Provider value={prefValue}>
      <TokensContext.Provider value={tokens}>
        <PressureContext.Provider value={pressure}>
          {children}
        </PressureContext.Provider>
      </TokensContext.Provider>
    </PreferenceContext.Provider>
  )
}

export function useMotion() {
  const value = useContext(PreferenceContext)
  if (!value) throw Error('组件需要位于 MotionProvider 内')
  return value
}

/** React 19 callback ref. Each provider owns its own workbench and portals. */
export function useMotionRoot(target = null) {
  const { register } = useMotion()
  return useCallback(node => {
    if (!node) return
    if (target) target.current = node
    const unregister = register(node)
    return () => {
      if (target?.current === node) target.current = null
      unregister()
    }
  }, [target, register])
}

export function useMotionLevel(group) {
  const pref = useContext(PreferenceContext)
  if (!pref) throw Error('组件需要位于 MotionProvider 内')
  const read = () => pref.levels[group]
  // Selecting one primitive level lets React skip re-renders when an unrelated
  // group toggles (snapshot identity in settings.js only changes on real change).
  return useSyncExternalStore(pref.subscribe, read, read)
}

export function useMotionTokens() {
  return useContext(TokensContext) || buildTokens()
}

export function useMotionBudget() {
  const pressure = useContext(PressureContext)
  return { pressure, decorative: pressure === 0, hover: pressure === 0 }
}

/**
 * Animate a content change, never a render, preference update or resize.
 * Cleanup is deliberately separate: cancelling in a keyed effect's cleanup
 * would reset computed styles before the next layout effect can sample them.
 */
export function useContentTransition(ref, key, {
  group = 'navigation', visible = true, axis = 'y', direction = 1,
  opacity = 0.68, ms = undefined, initial = false, distance = undefined,
  decorative = false
} = {}) {
  const level = useMotionLevel(group)
  const tokens = useMotionTokens()
  const { pressure } = useMotionBudget()
  const state = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    const prev = state.current
    const changed = prev ? !Object.is(key, prev.key) : initial
    const active = visible && level !== 'off' && el && !el.ownerDocument?.hidden
    if (prev && (!active || prev.el !== el || prev.level !== level || (decorative && pressure === 2))) {
      prev.handle?.cancel()
      prev.handle = null
    }
    const next = { el, key, level, handle: prev?.handle }
    state.current = next
    if (!active || !changed || el.closest?.('[hidden]')) return
    const shift = Math.sign(direction) * (distance ?? tokens.amplitude.pageShift)
    next.handle = enterTransition(el, {
      level, tokens, ms: ms ?? tokens.ms.switch, opacity, decorative, pressure,
      opacityOnly: axis === 'none', x: axis === 'x' ? shift : 0, y: axis === 'y' ? shift : 0
    })
  })
  useLayoutEffect(() => () => { state.current?.handle?.cancel() }, [])
}
