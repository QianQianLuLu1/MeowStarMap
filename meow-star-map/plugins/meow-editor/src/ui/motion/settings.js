// Read-only host motion bridge adapter.
// The host owns the 4-level global mode, the 5 group switches, localStorage
// persistence ('msm.ui.motion.v1') and prefers-reduced-motion resolution. This
// module NEVER writes host preferences or localStorage; it only normalizes
// motion.get() into a stable snapshot for useSyncExternalStore.
import { BASE_DURATIONS, DEFAULT_GROUPS, GROUPS, normalizeDurations } from './tokens.js'

/** @param {any} media */
export function createFallbackMotionApi(media = null) {
  const listeners = new Set()
  let prefs = { mode: 'auto', groups: { ...DEFAULT_GROUPS } }
  let systemReduced = !!media?.matches
  let snapshot = makeState()
  function makeState() {
    const effective = prefs.mode === 'auto'
      ? (systemReduced ? 'reduced' : 'full')
      : prefs.mode
    const reason = prefs.mode === 'auto' && systemReduced ? '系统已开启减少动态效果' : ''
    const groups = { ...prefs.groups }
    return {
      mode: prefs.mode, effective, reason, groups,
      durations: { ...BASE_DURATIONS },
      level: (group) => groups[group] === false ? 'off' : effective
    }
  }
  const publish = () => {
    snapshot = makeState()
    for (const fn of [...listeners]) {
      try { fn() } catch { /* isolate listener failures */ }
    }
  }
  const onMedia = () => {
    const next = !!media?.matches
    if (next === systemReduced) return
    systemReduced = next
    if (prefs.mode === 'auto') publish()
  }
  return {
    durations: { ...BASE_DURATIONS },
    get: () => ({ ...snapshot, groups: { ...snapshot.groups }, level: snapshot.level }),
    subscribe(fn) {
      const wasEmpty = listeners.size === 0
      listeners.add(fn)
      if (wasEmpty) {
        media?.addEventListener?.('change', onMedia)
        onMedia()
      }
      return () => {
        if (listeners.delete(fn) && listeners.size === 0) media?.removeEventListener?.('change', onMedia)
      }
    },
    // Test-only helper to emulate host settings without touching localStorage.
    setPreferences(next) {
      prefs = {
        mode: ['auto', 'full', 'reduced', 'off'].includes(next?.mode) ? next.mode : prefs.mode,
        groups: { ...prefs.groups, ...(next?.groups || {}) }
      }
      publish()
    }
  }
}

/**
 * Convert one host snapshot into a fresh plain object with per-group levels and
 * durations. Safe if a partial test double omits level() or groups.
 */
export function snapshotFromMotion(hostApi, media = null) {
  const durations = normalizeDurations(hostApi?.durations || BASE_DURATIONS)
  if (!hostApi || typeof hostApi.get !== 'function') {
    const reduced = !!media?.matches
    const effective = reduced ? 'reduced' : 'full'
    const groups = { ...DEFAULT_GROUPS }
    return snapshotFromState({
      mode: 'auto', effective,
      reason: reduced ? '系统已开启减少动态效果' : '',
      groups, level: group => groups[group] ? effective : 'off'
    }, durations)
  }
  const state = hostApi.get()
  return snapshotFromState(state, durations)
}

function snapshotFromState(state, durations) {
  const groups = { ...DEFAULT_GROUPS, ...(state?.groups || {}) }
  const effective = ['full', 'reduced', 'off'].includes(state?.effective) ? state.effective : 'full'
  const mode = ['auto', 'full', 'reduced', 'off'].includes(state?.mode) ? state.mode : effective
  const levels = {}
  for (const group of GROUPS) {
    let value
    try { value = typeof state?.level === 'function' ? state.level(group) : undefined } catch { value = undefined }
    levels[group] = ['full', 'reduced', 'off'].includes(value)
      ? value
      : (groups[group] === false ? 'off' : effective)
  }
  return {
    mode, effective, levels,
    reason: typeof state?.reason === 'string' ? state.reason : '',
    groups,
    durations
  }
}

export function sameMotionSnapshot(a, b) {
  if (a === b) return true
  if (!a || !b) return false
  if (a.mode !== b.mode || a.effective !== b.effective || a.reason !== b.reason) return false
  for (const group of GROUPS) {
    if (a.groups[group] !== b.groups[group] || a.levels[group] !== b.levels[group]) return false
  }
  for (const key of Object.keys(BASE_DURATIONS)) {
    if (a.durations[key] !== b.durations[key]) return false
  }
  return true
}

const sourceCache = new WeakMap()
const fallbackSources = new WeakMap()

/**
 * Shared external-store source per host motion API (and per document media
 * query in fallback mode). Multiple MotionProviders in one window share one
 * host subscription and always read the same snapshot reference until values
 * actually change. Host callbacks never throw back into host publish loops.
 */
export function getMotionSource(hostApi = null, media = null) {
  if (hostApi && (typeof hostApi === 'object' || typeof hostApi === 'function')) {
    const cached = sourceCache.get(hostApi)
    if (cached) return cached
    const source = buildSource(hostApi)
    sourceCache.set(hostApi, source)
    return source
  }
  if (media && (typeof media === 'object' || typeof media === 'function')) {
    const cached = fallbackSources.get(media)
    if (cached) return cached
    const source = buildFallbackSource(media)
    fallbackSources.set(media, source)
    return source
  }
  if (!globalFallbackSource) globalFallbackSource = buildFallbackSource(null)
  return globalFallbackSource
}
let globalFallbackSource = null

function buildSource(bridge) {
  let snapshot = snapshotFromMotion(bridge)
  const listeners = new Set()
  let unsubscribeHost = null
  const refresh = () => {
    try {
      const next = snapshotFromMotion(bridge)
      if (sameMotionSnapshot(snapshot, next)) return
      snapshot = next
      for (const fn of [...listeners]) {
        try { fn() } catch { /* isolate React/external listener errors */ }
      }
    } catch { /* malformed host state keeps the last known snapshot */ }
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(fn) {
      listeners.add(fn)
      if (listeners.size === 1 && typeof bridge.subscribe === 'function') {
        try { unsubscribeHost = bridge.subscribe(refresh) } catch { unsubscribeHost = null }
        // A page may have been closed while the host preference changed.
        refresh()
      }
      return () => {
        listeners.delete(fn)
        if (!listeners.size && unsubscribeHost) {
          try { unsubscribeHost() } catch { /* already unsubscribed */ }
          unsubscribeHost = null
        }
      }
    }
  }
}

function buildFallbackSource(media) {
  const bridge = createFallbackMotionApi(media)
  const source = buildSource(bridge)
  return { ...source, bridge }
}
