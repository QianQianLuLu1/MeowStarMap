// Interruptible WAAPI helpers for non-modal in-flow transitions and the
// navigation indicator. All WAAPI animations use fill:'none' and independent
// `translate` / `scale` properties so they never clobber layout `transform`.
// Only animations created and registered here are ever cancelled.
import { DEFAULT_TOKENS, EASE } from './tokens.js'
import { activity, budgetGate } from './pressure.js'

// Track handles, not just Animation instances. Browser cancel events arrive
// asynchronously, but a retargeted animation needs its budget back right away.
const owned = new WeakMap()

function ownedSet(el) {
  let set = owned.get(el)
  if (!set) { set = new Set(); owned.set(el, set) }
  return set
}

export function cancelOwned(el) {
  const set = owned.get(el)
  if (!set) return 0
  let count = 0
  for (const animation of [...set]) {
    try { animation.cancel() } catch { /* already finished */ }
    count++
  }
  set.clear()
  return count
}

export function parseTranslateScale(transform) {
  if (!transform || transform === 'none') return { x: 0, y: 0, scaleX: 1, scaleY: 1 }
  const m = /^matrix\(([^)]+)\)$/.exec(transform)
  if (!m) return null
  const [a, , , d, e, f] = m[1].split(',').map(Number)
  if (![a, d, e, f].every(Number.isFinite)) return null
  return { x: e, y: f, scaleX: a, scaleY: d }
}

function parsePxPair(value, fallbackX = 0, fallbackY = 0) {
  if (!value || value === 'none' || value === 'normal') return { x: fallbackX, y: fallbackY }
  const parts = String(value).trim().split(/\s+/).map(v => parseFloat(v))
  if (!parts.length || parts.some((n, i) => i < 2 && !Number.isFinite(n))) return { x: fallbackX, y: fallbackY }
  return { x: parts[0], y: parts[1] ?? 0 }
}

function parseScalePair(value) {
  if (!value || value === 'none' || value === 'normal') return { sx: 1, sy: 1 }
  const parts = String(value).trim().split(/\s+/).map(Number)
  if (!parts.length || !Number.isFinite(parts[0])) return { sx: 1, sy: 1 }
  return { sx: parts[0], sy: parts[1] ?? parts[0] }
}

/** Current visual opacity/translate/scale, including in-flight WAAPI effects. */
export function currentVisual(el) {
  const cs = typeof getComputedStyle === 'function' ? getComputedStyle(el) : {}
  const matrix = cs.transform && cs.transform !== 'none' ? parseTranslateScale(cs.transform) : null
  const t = cs.translate !== undefined
    ? parsePxPair(cs.translate)
    : { x: matrix?.x || 0, y: matrix?.y || 0 }
  const s = cs.scale !== undefined
    ? parseScalePair(cs.scale)
    : { sx: matrix?.scaleX ?? 1, sy: matrix?.scaleY ?? 1 }
  const parsedOpacity = parseFloat(cs.opacity)
  return {
    opacity: Number.isFinite(parsedOpacity) ? Math.max(0, Math.min(1, parsedOpacity)) : 1,
    x: t.x, y: t.y, scaleX: s.sx, scaleY: s.sy,
    translate: `${t.x}px ${t.y}px`,
    scale: `${s.sx} ${s.sy}`,
    transform: cs.transform && cs.transform !== 'none' ? cs.transform : ''
  }
}

/** Run an optional animation without ever blocking the underlying update. */
export function playOwned(el, keyframes, options, {
  decorative = false, pressure = 0, onFinish = undefined, tracker = activity
} = {}) {
  const doc = el?.ownerDocument
  if (doc?.hidden || typeof el?.animate !== 'function') return null
  const freeSlot = decorative ? budgetGate.tryAcquire(pressure) : null
  if (decorative && !freeSlot) return null
  let animation
  try { animation = el.animate(keyframes, options) } catch {
    freeSlot?.()
    return null
  }
  const release = tracker.begin()
  let settled = false
  const settle = (completed = false) => {
    if (settled) return
    settled = true
    owned.get(el)?.delete(handle)
    doc?.removeEventListener('visibilitychange', onVisibility)
    freeSlot?.()
    release()
    if (completed) onFinish?.()
  }
  const handle = {
    animation,
    get cancelled() { return settled && animation.playState !== 'finished' },
    cancel() {
      if (settled) return
      try { animation.cancel() } catch { /* already idle */ }
      settle()
    }
  }
  const onVisibility = () => { if (doc.hidden) handle.cancel() }
  animation.onfinish = () => settle(true)
  animation.oncancel = () => settle()
  ownedSet(el).add(handle)
  doc?.addEventListener('visibilitychange', onVisibility)
  return handle
}

/**
 * Enter transition on an existing DOM node (no key-based remount needed).
 * - Reads current computed visual state BEFORE cancelling prior owned WAAPI
 *   so interruptions continue from the exact on-screen position.
 * - level 'off' cancels prior owned animations and returns null immediately.
 * - 'reduced' plays only a 100ms opacity fade; 'full' runs ms (default page ms).
 */
export function enterTransition(el, options = {}) {
  if (!el) return null
  const {
    level = 'full', opacity = 0, x = 0, y = 0, scale = 1,
    ms = null, opacityOnly = false, ease = EASE.standard,
    tokens = DEFAULT_TOKENS, tracker = activity, decorative = false, pressure = 0
  } = options

  const current = level !== 'off' && owned.get(el)?.size ? readSafe(el) : null
  cancelOwned(el)

  if (level === 'off' || typeof el.animate !== 'function') return null
  const reduced = level === 'reduced'
  const duration = reduced ? tokens.ms.reduced : (ms ?? tokens.ms.page)
  const startOpacity = current?.opacity ?? opacity
  let frames
  if (reduced || opacityOnly) {
    frames = [{ opacity: startOpacity }, { opacity: 1 }]
  } else {
    const startTranslate = current?.translate ?? `${x}px ${y}px`
    const startScale = current?.scale ?? `${scale} ${scale}`
    frames = [
      { opacity: startOpacity, translate: startTranslate, scale: startScale },
      { opacity: 1, translate: '0px 0px', scale: '1 1' }
    ]
  }
  return playOwned(el, frames, { duration, easing: ease, fill: 'none' }, {tracker, decorative, pressure})
}

function readSafe(el) {
  try { return currentVisual(el) } catch {
    return { opacity: 1, x: 0, y: 0, scaleX: 1, scaleY: 1, translate: '0px 0px', scale: '1 1', transform: '' }
  }
}

// Crossfade a newly decoded image inside a holder. At most two image nodes are
// ever retained. If C supersedes an in-flight A->B fade, B is first promoted to
// a solid base underneath C, so no layer ever flashes back to transparent and
// new content never waits on animation. Non-full levels swap immediately.
const activeCrossfades = new WeakMap()

export function crossfadeImage(holder, nextImage, { level = 'full', ms = null, tokens = DEFAULT_TOKENS, tracker = activity } = {}) {
  if (!holder || !nextImage) return { cancel() {}, commit() {} }
  activeCrossfades.get(holder)?.commit()

  const doc = holder.ownerDocument
  if (level !== 'full' || doc?.hidden || typeof nextImage.animate !== 'function') {
    nextImage.style.opacity = ''
    holder.replaceChildren(nextImage)
    return { cancel() {}, commit() {} }
  }

  holder.append(nextImage)
  let animation
  try {
    animation = nextImage.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: ms ?? tokens.ms.load, easing: EASE.standard, fill: 'none'
    })
  } catch {
    holder.replaceChildren(nextImage)
    return { cancel() {}, commit() {} }
  }
  const release = tracker.begin()
  let done = false
  const onVisibility = () => { if (doc.hidden) entry.commit() }
  const entry = {
    animation,
    commit() {
      if (done) return
      done = true
      doc?.removeEventListener('visibilitychange', onVisibility)
      if (activeCrossfades.get(holder) === entry) activeCrossfades.delete(holder)
      release()
      // Remove old layers while the final keyframe (opacity 1) is still active,
      // then drop the fill:none animation to reveal base opacity 1.
      for (const node of [...holder.children]) if (node !== nextImage) node.remove()
      try { animation.cancel() } catch { /* already idle */ }
      nextImage.style.opacity = ''
    },
    cancel() {
      if (done) return
      done = true
      doc?.removeEventListener('visibilitychange', onVisibility)
      if (activeCrossfades.get(holder) === entry) activeCrossfades.delete(holder)
      release()
      try { animation.cancel() } catch { /* already idle */ }
      // Unmount cleanup: only remove the incoming overlay when a base exists.
      if (nextImage.parentNode === holder && holder.children.length > 1) nextImage.remove()
      else nextImage.style.opacity = ''
    }
  }
  activeCrossfades.set(holder, entry)
  animation.onfinish = () => entry.commit()
  animation.oncancel = () => entry.commit()
  doc?.addEventListener('visibilitychange', onVisibility)
  return { cancel: () => entry.cancel(), commit: () => entry.commit() }
}

export function cancelCrossfade(holder) {
  activeCrossfades.get(holder)?.cancel()
}

// ---------- Navigation indicator (ported from host nav-indicator.ts) ----------

export const NAV_INDICATOR_DURATION = 300
export const NAV_INDICATOR_SPRING = EASE.jelly
export const NAV_INDICATOR_RISE_EASE = EASE.rise
export const NAV_INDICATOR_PEAK = 1.28
export const NAV_INDICATOR_REBOUND = 0.96
export const NAV_INDICATOR_STRETCH_AT = 0.45
export const NAV_INDICATOR_REBOUND_AT = 0.78

const EPSILON = 0.01
const finite = (value) => typeof value === 'number' && Number.isFinite(value)
const round = (value) => Math.round(value * 1000) / 1000
const validRect = (r) => Boolean(r && finite(r.left) && finite(r.top) && finite(r.width) && finite(r.height) && r.width >= 0 && r.height >= 0)
const validContainer = (c) => Boolean(c && finite(c.width) && finite(c.height) && c.width > 0 && c.height > 0)

export function indicatorStyleOf(to) {
  return {
    width: `${round(to.width)}px`,
    height: `${round(to.height)}px`,
    translate: `${round(to.left)}px ${round(to.top)}px`,
    scale: '1 1'
  }
}

export function snapNavIndicator(to) {
  if (!validRect(to) || to.width <= 0 || to.height <= 0) return { kind: 'hide' }
  return { kind: 'snap', style: indicatorStyleOf(to) }
}

export function navIndicatorPeak(to, container, axis = 'x') {
  if (!validRect(to) || to.width <= 0 || to.height <= 0 || !validContainer(container)) return 1
  const vertical = axis === 'y'
  const size = vertical ? to.height : to.width
  const center = (vertical ? to.top : to.left) + size / 2
  const halfRoom = Math.min(center, (vertical ? container.height : container.width) - center)
  if (!finite(halfRoom) || halfRoom <= 0) return 1
  return round(Math.max(1, Math.min(NAV_INDICATOR_PEAK, (halfRoom * 2) / size)))
}

export function planNavIndicator(input) {
  const { from, to, container, axis = 'x', animate = false } = input || {}
  const duration = input?.duration ?? NAV_INDICATOR_DURATION
  if (!validRect(to) || to.width <= 0 || to.height <= 0 || !validContainer(container)) return { kind: 'hide' }
  if (!animate || !validRect(from) || from.width <= 0 || from.height <= 0) return snapNavIndicator(to)

  const scaleX = from.width / to.width
  const scaleY = from.height / to.height
  const current = {
    translateX: from.left + from.width / 2 - to.width / 2,
    translateY: from.top + from.height / 2 - to.height / 2,
    scaleX: Math.max(scaleX, 0.01),
    scaleY: Math.max(scaleY, 0.01)
  }
  const movedX = Math.abs(current.translateX - to.left)
  const movedY = Math.abs(current.translateY - to.top)
  const resized = Math.abs(current.scaleX - 1) > EPSILON || Math.abs(current.scaleY - 1) > EPSILON
  if (movedX <= EPSILON && movedY <= EPSILON && !resized) return snapNavIndicator(to)

  const peak = navIndicatorPeak(to, container, axis)
  const rebound = round(Math.min(peak, NAV_INDICATOR_REBOUND))
  const along = value => axis === 'y' ? '1 ' + value : value + ' 1'
  // Keep the centre inside the rail on long jumps to its first/last item.
  // Elasticity comes from the scale track, without a second timing warp.
  const slide = peak < NAV_INDICATOR_PEAK ? NAV_INDICATOR_RISE_EASE : EASE.spring
  return {
    kind: 'animate',
    style: indicatorStyleOf(to),
    animation: {
      duration,
      easing: 'linear',
      peak,
      translateKeyframes: [
        { translate: `${round(current.translateX)}px ${round(current.translateY)}px`, easing: slide },
        { translate: `${round(to.left)}px ${round(to.top)}px` }
      ],
      scaleKeyframes: [
        { offset: 0, scale: `${round(current.scaleX)} ${round(current.scaleY)}`, easing: NAV_INDICATOR_RISE_EASE },
        { offset: NAV_INDICATOR_STRETCH_AT, scale: along(peak), easing: NAV_INDICATOR_SPRING },
        { offset: NAV_INDICATOR_REBOUND_AT, scale: along(rebound), easing: NAV_INDICATOR_RISE_EASE },
        { offset: 1, scale: '1 1' }
      ]
    }
  }
}

export function applyIndicatorStyle(el, style) {
  if (!el || !style) return
  el.style.width = style.width
  el.style.height = style.height
  el.style.translate = style.translate
  el.style.scale = style.scale
}
