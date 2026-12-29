import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { observeElementOffset, useVirtualizer } from '@tanstack/react-virtual'
import { preloadRange } from './motion/tokens.js'
import { useTileReflow } from './motion/reflow.js'

// All tiles use a cropped, fixed-ratio cover. A single row pitch for the
// entire grid avoids accumulating different estimates for off-screen rows.
function geometry(el) {
  const css = getComputedStyle(el)
  const width = el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight)
  if (!(width > 0)) return null
  const gap = parseFloat(css.getPropertyValue('--me-tile-gap'))
  const cols = Math.max(2, Math.floor((width + gap) / (173 + gap)))
  const photo = (width - gap * (cols - 1)) / cols / parseFloat(css.getPropertyValue('--me-tile-ratio'))
  const height = Math.ceil(photo + parseFloat(css.getPropertyValue('--me-row-extra')))
  return { cols, height, padding: parseFloat(css.paddingTop), viewport: el.clientHeight }
}

export function useGalleryRows(grid, files, active, returning, level, pressure) {
  const [layout, setLayout] = useState({ cols: 5, height: 206, padding: 4, viewport: 800 })
  const { cols, height, padding, viewport } = layout
  const latest = useRef(null), anchor = useRef(null), syncOffset = useRef(null)
  const pendingFocus = useRef(null)
  const observe = useCallback((instance, notify) => {
    syncOffset.current = notify
    const detach = observeElementOffset(instance, notify)
    return () => { syncOffset.current = null; detach?.() }
  }, [])
  const range = preloadRange(level, pressure, viewport)
  // Reset the virtualizer's measurements at a geometry change. Each row
  // keeps a stable identity while its leading media item stays the same.
  const rowKey = useCallback(index => files[index * layout.cols].id, [files, layout])
  const virtual = useVirtualizer({
    count: Math.ceil(files.length / cols), getScrollElement: () => grid.current,
    estimateSize: () => height, observeElementOffset: observe, getItemKey: rowKey,
    overscan: Math.max(1, Math.min(12, Math.ceil(range.px / height))),
    useCachedMeasurements: !active
  })
  useLayoutEffect(() => {
    const prev = latest.current
    latest.current = { layout, files }
    const selector = pendingFocus.current
    pendingFocus.current = null
    if (prev?.files !== files || returning.current) anchor.current = null
    if (!active || !grid.current || prev?.layout === layout) return
    const saved = anchor.current
    if (!saved) return
    const index = files.findIndex(file => file.id === saved.id)
    if (index < 0) return
    const el = grid.current
    const top = Math.floor(index / cols) * height + padding - saved.y
    // Use the new extent before the browser clamps scrollTop. Notify the
    // virtualizer before paint so even a jump of hundreds of rows has tiles.
    virtual.cancelScroll()
    el.scrollTop = Math.max(0, top)
    saved.at = el.scrollTop
    syncOffset.current?.(saved.at, false)
    // Moving a tile to a different virtual row replaces its buttons. Wait
    // for the synchronous range update, then restore only a lost focus.
    if (selector) queueMicrotask(() => {
      const doc = el.ownerDocument
      if (!el.isConnected || doc.hidden || doc.activeElement !== doc.body || el.closest('[hidden],[inert]')) return
      el.querySelector(selector)?.focus({ preventScroll: true })
    })
  }, [layout, files, active, grid, returning, virtual, height, cols, padding])

  const capture = useTileReflow(grid, active, level, pressure, height)
  useLayoutEffect(() => {
    const el = grid.current
    if (!active || !el) return
    const resize = () => {
      const next = geometry(el)
      if (!next) return
      const { layout: old, files: list } = latest.current
      if (Object.keys(next).every(key => old[key] === next[key])) return
      if (!returning.current && (old.cols !== next.cols || old.height !== next.height)) {
        if (old.cols !== next.cols) capture()
        const button = el.ownerDocument.activeElement
        const id = el.contains(button) && button.closest('.me-tile')?.dataset.mediaId
        if (id && button.matches('.me-tile-photo,.me-select')) {
          const control = button.matches('.me-select') ? '.me-select' : '.me-tile-photo'
          pendingFocus.current = '[data-media-id="' + CSS.escape(id) + '"] ' + control
        }
      }
      const scroll = el.scrollTop
      if (!returning.current && list.length && (!anchor.current || Math.abs(scroll - anchor.current.at) > 1)) {
        // Keep the same ID throughout a resize, even if the first item of its
        // row changes. A user's own scroll establishes a fresh reading anchor.
        const row = Math.max(0, Math.ceil((scroll - old.padding) / old.height))
        const first = list[row * old.cols]
        anchor.current = first ? { id: first.id, y: old.padding + row * old.height - scroll, at: scroll } : null
      }
      setLayout(next)
    }
    resize()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    return () => observer.disconnect()
  }, [active, grid, returning, capture])
  return { cols, virtual, capture }
}
