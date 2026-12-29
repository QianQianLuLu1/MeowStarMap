// Frame-pressure model and non-essential concurrency budgets.
// Mirrors host policy.ts FrameBudget and settings.ts sampling semantics from
// docs/UI-MOTION.md. Scheduling pressure never mutates visual motion levels.

export const MIN_WINDOW_MS = 200
export const MIN_INTERVALS = 4
const MIN_PERIOD = 1000 / 240
const MAX_PERIOD = 1000 / 60

/** Host 20th-percentile typical period, clamped to [4.1667, 16.6667] ms. */
export function percentile20(intervals) {
  if (!Array.isArray(intervals) || !intervals.length) return MAX_PERIOD
  const sorted = [...intervals].sort((a, b) => a - b)
  const typical = sorted[Math.floor(sorted.length / 5)]
  return Math.max(MIN_PERIOD, Math.min(MAX_PERIOD, typical))
}

/** More than a quarter of intervals exceed 1.65x the reference period. */
export function slowSample(intervals, period = MAX_PERIOD) {
  return intervals.length >= MIN_INTERVALS &&
    intervals.filter(ms => ms > period * 1.65).length > intervals.length / 4
}

/**
 * Pure frame budget model. `base` pressure (0..2) adapts from slow frames;
 * `minimumPressure` (hardware constraint) is a floor returned by `pressure`
 * without being confused with adaptive pressure. `sample()` accepts one
 * completed window of frame intervals (>= 4 intervals and >= 200ms span).
 */
export function createPressureModel({ now = () => performance.now(), minimumPressure = 0 } = {}) {
  let periods = []
  let slow = 0, stable = 0
  let base = 0
  let changedAt = -Infinity
  let floor = Math.max(0, Math.min(2, Math.round(minimumPressure) || 0))
  const effective = () => Math.max(floor, base)
  return {
    get pressure() { return effective() },
    get basePressure() { return base },
    get minimumPressure() { return floor },
    setMinimumPressure(value) {
      floor = Math.max(0, Math.min(2, Math.round(value) || 0))
    },
    reset() {
      periods = []
      slow = stable = 0
      base = 0
      changedAt = -Infinity
      return effective()
    },
    sample(intervals) {
      if (!Array.isArray(intervals) || intervals.length < MIN_INTERVALS) return effective()
      const total = intervals.reduce((sum, n) => sum + (Number.isFinite(n) ? n : 0), 0)
      if (total < MIN_WINDOW_MS) return effective()
      periods.push(percentile20(intervals))
      if (periods.length > 8) periods.shift()
      const reference = Math.min(...periods)
      const isSlow = slowSample(intervals, reference)
      slow = isSlow ? slow + 1 : 0
      stable = isSlow ? 0 : stable + 1
      if (slow >= 2 && base < 2) {
        base++
      } else if (stable >= 5 && base > 0 && now() - changedAt >= 3000) {
        base--
      } else {
        return effective()
      }
      changedAt = now()
      stable = slow = 0
      return effective()
    }
  }
}

/** Host hardware minimum pressure rule: software GL or 1–4 cores => 1. */
export function minimumHardwarePressure({ cores = 0, accelerated = true } = {}) {
  return !accelerated || (cores > 0 && cores <= 4) ? 1 : 0
}

/** Browser helper with safe WebGL fallback; always releases its probe context. */
export function detectHardwarePressure(doc = typeof document !== 'undefined' ? document : null) {
  const cores = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 0) : 0
  let accelerated = true
  try {
    // Skip WebGL probe only when the environment does not expose WebGL at all
    // (e.g. jsdom, which logs a canvas error for getContext and has no GPU).
    const supportsWebGLApi = !!doc?.defaultView?.WebGLRenderingContext
    if (doc && supportsWebGLApi) {
      const canvas = doc.createElement('canvas')
      const gl = /** @type {WebGLRenderingContext | null} */ (
        canvas.getContext('webgl', { failIfMajorPerformanceCaveat: true }) ||
        canvas.getContext('experimental-webgl', { failIfMajorPerformanceCaveat: true })
      )
      if (!gl) accelerated = false
      else {
        const ext = gl.getExtension?.('WEBGL_debug_renderer_info')
        const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : ''
        if (/swiftshader|llvmpipe|software|basic render/i.test(renderer)) accelerated = false
        gl.getExtension?.('WEBGL_lose_context')?.loseContext?.()
      }
    }
  } catch { accelerated = false }
  return minimumHardwarePressure({ cores, accelerated })
}

// Ref-counted activity tracker. begin() returns an idempotent release closure
// bound to THAT lease, so double-finishing one animation can never decrement
// another animation's count. end() remains for direct paired callers.
export function createActivity() {
  let count = 0
  const listeners = new Set()
  const emit = () => {
    for (const fn of [...listeners]) {
      try { fn(count > 0) } catch { /* isolate */ }
    }
  }
  const releaseOne = () => {
    if (count === 0) return
    count--
    if (count === 0) emit()
  }
  return {
    get active() { return count > 0 },
    get count() { return count },
    begin() {
      count++
      if (count === 1) emit()
      let released = false
      return () => {
        if (released) return
        released = true
        releaseOne()
      }
    },
    end: releaseOne,
    subscribe(fn) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    }
  }
}

export const activity = createActivity()

/**
 * Admission gate for non-essential decorative animations. Essential UI
 * surfaces are never gated. When the active decorative count reaches the cap
 * for the current pressure, callers get null and must render final state
 * immediately (never queue delayed entrances).
 */
export function createBudgetGate(capacities = [16, 8, 0]) {
  let active = 0
  return {
    get active() { return active },
    limitFor(pressure = 0) {
      const index = Math.max(0, Math.min(capacities.length - 1, Math.round(pressure) || 0))
      return capacities[index] ?? 0
    },
    tryAcquire(pressure = 0, priority = 'decorative') {
      if (priority !== 'decorative') return () => {}
      const limit = this.limitFor(pressure)
      if (active >= limit) return null
      active++
      let released = false
      return () => {
        if (released) return
        released = true
        active = Math.max(0, active - 1)
      }
    }
  }
}

export const budgetGate = createBudgetGate()
