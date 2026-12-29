import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useIsPresent } from 'motion/react'
import { MotionPresence, MotionSurface } from './presence.jsx'
import { motionAttributes, motionDurationStyle, useMotion, useMotionRoot } from './react.jsx'

const FOCUSABLE = [
  'a[href]', 'button:not(:disabled)', 'input:not(:disabled):not([type="hidden"])',
  'select:not(:disabled)', 'textarea:not(:disabled)', '[role="button"]:not([aria-disabled="true"])',
  '[role="combobox"]:not([aria-disabled="true"])', '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])'
].join(',')

export function getTabbables(root) {
  if (!root?.querySelectorAll) return []
  return Array.from(root.querySelectorAll(FOCUSABLE)).filter(el => {
    if (el.closest('[inert], [hidden], [aria-hidden="true"]')) return false
    if (el.getAttribute('aria-disabled') === 'true') return false
    try {
      const cs = getComputedStyle(el)
      if (cs.display === 'none' || cs.visibility === 'hidden') return false
    } catch { /* keep */ }
    return true
  })
}

function createLayerController(doc) {
  const win = doc.defaultView || window
  const entries = []
  const listeners = new Set()
  let seq = 0
  let listening = false

  const notify = () => {
    for (const fn of [...listeners]) {
      try { fn() } catch { /* isolate */ }
    }
  }

  const onKeyDown = (event) => {
    const top = entries[entries.length - 1]
    if (!top || event.defaultPrevented || event.isComposing) return
    if (event.key === 'Escape') {
      let handled = false
      try { handled = top.onEscape?.(event) !== false } catch { handled = false }
      if (!handled) return
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    if (event.key !== 'Tab' || top.kind !== 'modal') return
    event.preventDefault()
    event.stopImmediatePropagation()
    const node = top.getNode()
    if (!node) return
    const items = getTabbables(node)
    if (!items.length) { node.focus?.({ preventScroll: true }); return }
    const current = doc.activeElement
    let index = items.indexOf(current)
    if (index < 0) index = event.shiftKey ? 0 : items.length - 1
    const next = items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length]
    next?.focus?.({ preventScroll: true })
  }

  const syncListener = () => {
    const should = entries.length > 0
    if (should === listening) return
    listening = should
    if (should) win.addEventListener('keydown', onKeyDown, true)
    else win.removeEventListener('keydown', onKeyDown, true)
  }

  const controller = {
    doc,
    nextZ() { seq += 1; return 90 + seq },
    push(entry) {
      const id = entry.id || 'layer-' + (++seq)
      controller.remove(id)
      const item = { ...entry, id, zIndex: entry.zIndex || controller.nextZ() }
      entries.push(item)
      syncListener()
      notify()
      return item
    },
    remove(id) {
      const index = entries.findIndex(item => item.id === id)
      if (index < 0) return false
      entries.splice(index, 1)
      syncListener()
      notify()
      return true
    },
    hasModal() { return entries.some(item => item.kind === 'modal') },
    topModal() { return entries.findLast(item => item.kind === 'modal') },
    top() { return entries[entries.length - 1] || null },
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn) } },
    dispose() {
      if (listening) win.removeEventListener('keydown', onKeyDown, true)
      listening = false
      entries.length = 0
      listeners.clear()
    }
  }
  return controller
}

const controllers = new WeakMap()
export function getLayerController(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc) return null
  let controller = controllers.get(doc)
  if (!controller) { controller = createLayerController(doc); controllers.set(doc, controller) }
  return controller
}

/** Non-React key handlers (Editor shortcuts) query this live at key time. */
export function hasOpenModal(doc = typeof document !== 'undefined' ? document : null) {
  return !!getLayerController(doc)?.hasModal()
}

/** True while a modal sits above this component (used to pause video/autoplay). */
export function useModalOcclusion(ref = null) {
  const controller = getLayerController()
  const subscribe = useCallback(fn => controller ? controller.subscribe(fn) : () => {}, [controller])
  const read = useCallback(() => {
    const top = controller?.topModal()
    return !!top && !top.getNode()?.contains(ref?.current ?? null)
  }, [controller, ref])
  return useSyncExternalStore(subscribe, read, read)
}

const portalHosts = new WeakMap()
export function getPortalHost(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc) return null
  let host = portalHosts.get(doc)
  if (host && host.isConnected) return host
  host = doc.createElement('div')
  host.className = 'me-portal-root'
  host.setAttribute('data-me-portal-host', '')
  doc.body.append(host)
  portalHosts.set(doc, host)
  return host
}

export function useHostThemeMode() {
  const read = () => (typeof document !== 'undefined' ? document.documentElement.dataset.theme : '') || 'day'
  const [mode, setMode] = useState(read)
  useEffect(() => {
    if (typeof document === 'undefined') return
    const update = () => setMode(read())
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    update()
    return () => observer.disconnect()
  }, [])
  return mode
}

/** Scope wrapper inside body portals carrying tokens, extension boundary and theme. */
export function PortalScope({ children }) {
  const theme = useHostThemeMode()
  const motion = useMotion()
  const attach = useMotionRoot()
  return (
    <div
      ref={attach}
      className="me-motion-scope"
      data-mode={theme}
      data-msm-extension=""
      {...motionAttributes(motion)}
      style={motionDurationStyle(motion.durations)}
    >
      {children}
    </div>
  )
}

export function DialogPortal({ children }) {
  const host = getPortalHost()
  if (!host) return null
  return createPortal(children, host)
}

function isFocusableTarget(el) {
  if (!el || !el.isConnected || el.closest?.('[inert]')) return false
  try {
    const cs = getComputedStyle(el)
    return cs.display !== 'none' && cs.visibility !== 'hidden'
  } catch { return true }
}

function restoreFocus(doc, preferred) {
  if (isFocusableTarget(preferred) && !preferred.closest?.('[role="dialog"][inert]')) {
    preferred.focus?.({ preventScroll: true })
    if (doc.activeElement === preferred) return
  }
  // Fallback: innermost still-present dialog's first control, then plugin root.
  const dialogs = Array.from(doc.querySelectorAll('[role="dialog"]:not([inert])'))
  const openDialog = dialogs.reverse().find(d => !d.closest('[inert]'))
  const fallback = openDialog
    ? (getTabbables(openDialog)[0] || openDialog)
    : (doc.querySelector('.me-root [data-me-focus-fallback]:not(:disabled)') || doc.querySelector('.me-root button:not(:disabled)') || null)
  fallback?.focus?.({ preventScroll: true })
}

/**
 * Accessible modal layer following host DialogPortal/DialogLayer semantics.
 * Place DIRECTLY inside <MotionPresence> as `{open && <DialogLayer key=.../>}`:
 * - useIsPresent() reads the retained presence context (non-subscribing so it
 *   does not deadlock PresenceChild's exit registry).
 * - Inner shade + panel MotionSurfaces subscribe to the same context and each
 *   release via safeToRemove when their exit finishes, so AnimatePresence
 *   unmounts the whole DialogLayer only after all parts settle.
 * - Logical close immediately removes keyboard handling, restores focus and
 *   inner MotionSurfaces apply inert / aria-hidden / pointer-events:none.
 */
export function DialogLayer(props) {
  const {
    onDismiss, label = undefined, labelledBy = undefined, children = null,
    panelClassName = '', shadeClassName = '', initialFocus = null,
    dismissOnShade = true, group = 'overlays', preset = 'panel', style = null, ...rest
  } = props
  const isPresent = useIsPresent()
  const panelRef = useRef(null)
  const layerRef = useRef(null)
  const entryRef = useRef(null)
  const returnFocusRef = useRef(null)
  const mountedRef = useRef(false)

  const onDismissRef = useRef(onDismiss)
  onDismissRef.current = onDismiss
  const dismiss = useCallback(() => {
    onDismissRef.current?.()
  }, [])

  useLayoutEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true
      returnFocusRef.current = typeof document !== 'undefined' ? document.activeElement : null
    }
  }, [])

  const wasPresentRef = useRef(false)

  useLayoutEffect(() => {
    const doc = typeof document !== 'undefined' ? document : null
    const controller = getLayerController(doc)
    if (!isPresent) {
      if (wasPresentRef.current) {
        wasPresentRef.current = false
        if (doc && (doc.activeElement === doc.body || panelRef.current?.contains(doc.activeElement))) {
          restoreFocus(doc, returnFocusRef.current)
        }
      }
      return undefined
    }
    if (!doc || !controller) return undefined
    wasPresentRef.current = true

    const item = controller.push({
      kind: 'modal',
      getNode: () => panelRef.current,
      onEscape: () => {
        dismiss()
        return true
      }
    })
    entryRef.current = item
    if (layerRef.current) layerRef.current.style.zIndex = String(item.zIndex)

    // Initial focus on first present commit of this activation.
    const panel = panelRef.current
    if (panel && !panel.contains(doc.activeElement)) {
      const explicit = typeof initialFocus === 'string'
        ? panel.querySelector(initialFocus)
        : initialFocus?.current
      const target = explicit || panel.querySelector('[data-me-initial-focus]') || getTabbables(panel)[0] || panel
      target?.focus?.({ preventScroll: true })
    }

    return () => {
      controller.remove(item.id)
      if (entryRef.current === item) entryRef.current = null
    }
  }, [isPresent, initialFocus, dismiss])

  // Safety cleanup if removed without an exit transition (e.g. unmount).
  useEffect(() => () => {
    const doc = typeof document !== 'undefined' ? document : null
    const controller = getLayerController(doc)
    if (entryRef.current) {
      controller?.remove(entryRef.current.id)
      entryRef.current = null
    }
    if (doc && (doc.activeElement === doc.body || (!panelRef.current?.isConnected && !isFocusableTarget(doc.activeElement)))) {
      restoreFocus(doc, returnFocusRef.current)
    }
  }, [])

  const onShadeClick = useCallback(() => {
    if (isPresent && dismissOnShade) dismiss()
  }, [isPresent, dismissOnShade, dismiss])

  const content = (
    <div ref={layerRef} className="me-modal-layer" style={{ pointerEvents: isPresent ? 'auto' : 'none' }}>
      <MotionSurface
        group={group}
        preset="shade"
        className={'me-shade me-modal-shade ' + shadeClassName}
        onClick={onShadeClick}
      />
      <div className="me-modal-center">
        <MotionSurface
          {...rest}
          group={group}
          preset={preset}
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          aria-labelledby={labelledBy}
          tabIndex={-1}
          className={'me-dialog ' + panelClassName}
          style={style}
          onClick={(event) => event.stopPropagation()}
        >
          {children}
        </MotionSurface>
      </div>
    </div>
  )
  return <DialogPortal><PortalScope>{content}</PortalScope></DialogPortal>
}

/**
 * Simple modal wrapper convenience for `{open && ...}` callers that prefer a
 * component encapsulating its own MotionPresence. Either pattern works; callers
 * using App-level <MotionPresence> should render <DialogLayer> directly.
 */
export function ModalDialog(props) {
  const { open, onDismiss, children, ...rest } = props
  return (
    <MotionPresence>
      {open && <DialogLayer key="modal-dialog" onDismiss={onDismiss} {...rest}>{children}</DialogLayer>}
    </MotionPresence>
  )
}
