import { useCallback, useLayoutEffect, useRef } from 'react'
import { useMotionTokens } from './react.jsx'
import { playOwned } from './transition.js'

// Invert a centre-origin box after layout. Only the visual box moves, never
// a virtual row's offsets or the carousel's transform.
export function layoutFrames(from, to, resize = true) {
  if (!from || !to || ![from.width, from.height, to.width, to.height].every(n => Number.isFinite(n) && n > 0)) return null
  const dx = from.left - to.left + (from.width - to.width) / 2
  const dy = from.top - to.top + (from.height - to.height) / 2
  const sx = resize ? from.width / to.width : 1
  const sy = resize ? from.height / to.height : 1
  if (!Number.isFinite(dx + dy) || (Math.abs(dx) < .5 && Math.abs(dy) < .5 &&
    Math.abs(sx - 1) < .005 && Math.abs(sy - 1) < .005)) return null
  return [
    { translate: dx + 'px ' + dy + 'px', scale: sx + ' ' + sy },
    { translate: '0px 0px', scale: '1 1' }
  ]
}

function visibleTiles(grid) {
  const viewport = grid.getBoundingClientRect()
  const result = new Map()
  for (const tile of grid.querySelectorAll('.me-tile[data-media-id]')) {
    const rect = tile.getBoundingClientRect()
    if (rect.bottom > viewport.top && rect.top < viewport.bottom && rect.width > 0) {
      result.set(tile.dataset.mediaId, { tile, rect })
    }
  }
  return result
}

export function useTileReflow(ref, active, level, pressure, rowHeight) {
  const tokens = useMotionTokens()
  const before = useRef(null)
  const handles = useRef([])
  const enabled = active && level === 'full' && pressure < 2
  const reset = useCallback(() => {
    before.current = null
    for (const handle of handles.current) handle.cancel()
    handles.current = []
  }, [])
  const capture = useCallback(() => {
    const el = ref.current
    if (!enabled || !el || el.ownerDocument.hidden) return
    // A second command can arrive in the middle of the first reflow.
    const snapshot = visibleTiles(el)
    reset()
    before.current = snapshot
  }, [enabled, ref, reset])
  useLayoutEffect(() => {
    if (!enabled) { reset(); return }
    const el = ref.current
    if (!el) return
    const options = { passive: true, capture: true }
    for (const type of ['wheel', 'pointerdown', 'keydown']) el.addEventListener(type, reset, options)
    return () => {
      reset()
      for (const type of ['wheel', 'pointerdown', 'keydown']) el.removeEventListener(type, reset, options)
    }
  }, [ref, enabled, reset])
  useLayoutEffect(() => {
    const el = ref.current, previous = before.current
    if (!el || !enabled || !previous) return
    // A big change in column count can need one synchronous virtual range
    // update before the right rows exist. Only consume the snapshot then.
    const row = Math.floor(el.scrollTop / rowHeight)
    if (el.querySelector('.me-strip') && !el.querySelector('.me-strip[data-index="' + row + '"]')) return
    before.current = null
    const current = visibleTiles(el)
    for (const [id, { tile, rect }] of current) {
      const frames = layoutFrames(previous.get(id)?.rect, rect)
      if (!frames) continue
      const handle = playOwned(tile, frames, {
        duration: tokens.ms.reflow, easing: tokens.ease.standard, fill: 'none'
      }, { decorative: true, pressure })
      if (handle) handles.current.push(handle)
    }
  })
  return capture
}
