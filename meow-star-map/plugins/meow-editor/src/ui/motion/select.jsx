import { Children, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useIsPresent } from 'motion/react'
import { Check, ChevronDown } from 'lucide-react'
import { MotionPresence, MotionSurface } from './presence.jsx'
import { getLayerController, getPortalHost, PortalScope } from './modal.jsx'
import { useMotionLevel } from './react.jsx'
import { followAnchor } from './anchor.js'

/** @type {import('react').CSSProperties} */
const UNMEASURED = { top: 0, left: 0, width: 0, maxHeight: 300, visibility: 'hidden' }

function textOf(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node.props) return textOf(node.props.children)
  return ''
}

function collectOptions(props) {
  if (Array.isArray(props.options)) {
    return props.options.map(item => {
      if (Array.isArray(item)) return { value: String(item[0]), label: item[1], text: textOf(item[1]), disabled: !!item[2] }
      return { value: String(item.value ?? ''), label: item.label ?? item.value, text: textOf(item.label ?? item.value), disabled: !!item.disabled }
    })
  }
  const list = []
  Children.forEach(props.children, child => {
    if (!isValidElement(child) || child.type !== 'option') return
    const p = child.props
    const value = p.value === undefined ? textOf(p.children) : String(p.value)
    list.push({ value, label: p.children, text: textOf(p.children), disabled: p.disabled === true })
  })
  return list
}

function firstEnabledIndex(options, from = 0, step = 1) {
  for (let i = 0; i < options.length; i++) {
    const idx = (from + i * step + options.length * 2) % options.length
    if (!options[idx]?.disabled) return idx
  }
  return -1
}

/**
 * Accessible Listbox dropdown replacing native <select> so popup motion follows
 * the overlays `menu` preset (180ms in / 150ms out, 100ms fade in reduced, instant
 * off). Drop-in compatible with existing JSX: keep <option> children, value and
 * onChange(e.target.value). Focus stays on the combobox trigger using
 * aria-activedescendant; Tab moves on naturally; Escape is handled by the shared
 * layer stack so it closes ONLY this dropdown, never an underlying modal.
 */
export function Select(props) {
  const {
    value = '', onChange, className = '', disabled = false,
    'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy, id
  } = props
  const { children, options: optionsProp } = props
  const options = useMemo(() => collectOptions({ children, options: optionsProp }), [children, optionsProp])
  const current = value === undefined || value === null ? '' : String(value)
  const selectedIndex = options.findIndex(o => o.value === current)
  const selected = options[selectedIndex >= 0 ? selectedIndex : -1]
  const parentPresent = useIsPresent()
  const controlsLevel = useMotionLevel('controls')

  const [requestedOpen, setRequestedOpen] = useState(false)
  const open = requestedOpen && parentPresent && !disabled && options.length > 0
  const [active, setActive] = useState(0)
  const [menuStyle, setMenuStyle] = useState(UNMEASURED)
  const [menuSide, setMenuSide] = useState('below')
  const triggerRef = useRef(null)
  const menuRef = useRef(null)
  const positionerRef = useRef(null)
  const revealActive = useRef(false)
  const popupEntryRef = useRef(null)
  const typeaheadRef = useRef({ text: '', timer: 0 })
  const reactId = useId().replace(/[^A-Za-z0-9_-]/g, '')
  const listboxId = `me-select-${reactId}`

  const close = useCallback((restoreTrigger = false) => {
    setRequestedOpen(false)
    if (restoreTrigger) triggerRef.current?.focus?.({ preventScroll: true })
  }, [])

  const choose = useCallback((index) => {
    const option = options[index]
    if (!option || option.disabled) return
    onChange?.({ target: { value: option.value }, currentTarget: { value: option.value } })
    setRequestedOpen(false)
    triggerRef.current?.focus?.({ preventScroll: true })
  }, [options, onChange])

  const openMenu = useCallback(() => {
    if (disabled || options.length === 0) return
    const initial = selectedIndex >= 0 && !options[selectedIndex]?.disabled
      ? selectedIndex
      : firstEnabledIndex(options, 0, 1)
    revealActive.current = true
    setActive(Math.max(0, initial))
    setMenuStyle(UNMEASURED)
    setRequestedOpen(true)
  }, [disabled, options, selectedIndex])

  // Layer stack integration: Escape at window capture dismisses only topmost
  // popup; pointer outside, resize and external scroll close it without focus loss.
  useLayoutEffect(() => {
    if (!open) return undefined
    const doc = document
    const controller = getLayerController(doc)
    const entry = controller?.push({
      kind: 'popup',
      getNode: () => menuRef.current,
      onEscape: () => {
        close(true)
        return true
      }
    })
    popupEntryRef.current = entry || null
    if (entry && positionerRef.current) positionerRef.current.style.zIndex = String(entry.zIndex)

    const onPointerDown = (event) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      close(false)
    }
    const onResize = () => close(false)
    const onScroll = (event) => {
      if (menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target)) return
      close(false)
    }
    doc.addEventListener('pointerdown', onPointerDown, true)
    doc.addEventListener('visibilitychange', onResize)
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      controller?.remove(entry?.id)
      if (popupEntryRef.current === entry) popupEntryRef.current = null
      doc.removeEventListener('pointerdown', onPointerDown, true)
      doc.removeEventListener('visibilitychange', onResize)
      window.removeEventListener('resize', onResize)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open, close])

  useEffect(() => {
    if (disabled && requestedOpen) setRequestedOpen(false)
  }, [disabled, requestedOpen])

  useLayoutEffect(() => () => clearTimeout(typeaheadRef.current.timer), [])

  // Position menu with collision flip, matching host menu geometry constants.
  useLayoutEffect(() => {
    if (!open) {
      if (requestedOpen) setRequestedOpen(false)
      return
    }
    const trigger = triggerRef.current
    const menu = menuRef.current
    if (!trigger || !menu) return
    return followAnchor(trigger, menu, rect => {
      const anchorWidth = trigger.offsetWidth || rect.width
      const anchorHeight = trigger.offsetHeight || rect.height
      const left = rect.left + (rect.width - anchorWidth) / 2
      const top = rect.top + (rect.height - anchorHeight) / 2
      const bottom = top + anchorHeight
      const menuHeight = Math.max(menu.offsetHeight, menu.scrollHeight) || Math.min(300, options.length * 34 + 8)
      const margin = 8, gap = 6
      const vw = window.innerWidth || 1024, vh = window.innerHeight || 768
      const spaceBelow = vh - bottom - gap - margin
      const spaceAbove = top - gap - margin
      const placeAbove = menuHeight > spaceBelow && spaceAbove > spaceBelow
      const maxHeight = Math.max(1, Math.floor(Math.min(300, placeAbove ? spaceAbove : spaceBelow)))
      const height = Math.min(menuHeight, maxHeight)
      const width = Math.min(360, vw - 2 * margin, Math.max(anchorWidth, menu.offsetWidth || anchorWidth))
      const clampLeft = (x) => Math.round(Math.min(Math.max(margin, x), vw - width - margin))
      const nextLeft = clampLeft(left)
      const nextTop = Math.round(placeAbove ? Math.max(margin, top - gap - height) : bottom + gap)
      setMenuSide(placeAbove ? 'above' : 'below')
      setMenuStyle(prev => prev.top === nextTop && prev.left === nextLeft && prev.width === Math.round(width) && prev.maxHeight === maxHeight && prev.visibility === 'visible'
        ? prev
        : { top: nextTop, left: nextLeft, width: Math.round(width), maxHeight, visibility: /** @type {const} */ ('visible') })
    })
  }, [open, requestedOpen, options.length])

  // Keep active option visible inside the listbox's own scroll container only
  // (never scroll the page or modal). Cross-screen jumps do not animate scroll.
  useLayoutEffect(() => {
    if (!open || menuStyle.visibility !== 'visible') return
    const box = menuRef.current
    const row = box?.querySelector(`#${CSS.escape(listboxId + '-' + active)}`)
    if (!box || !row) return
    if (revealActive.current) revealActive.current = false
    const rowTop = row.offsetTop, rowBottom = rowTop + row.offsetHeight
    if (rowTop < box.scrollTop) box.scrollTop = rowTop
    else if (rowBottom > box.scrollTop + box.clientHeight) box.scrollTop = rowBottom - box.clientHeight
  }, [open, active, menuStyle, listboxId])

  const onTriggerKeyDown = (event) => {
    if (disabled || event.isComposing) return
    const consume = () => { event.preventDefault(); event.stopPropagation() }
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        consume()
        openMenu()
      }
      return
    }
    if (event.key === 'Escape') {
      consume()
      close(true)
      return
    }
    if (event.key === 'Tab') {
      close(false)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      consume()
      choose(active)
      return
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (step !== 0) {
      consume()
      revealActive.current = true
      setActive(prev => firstEnabledIndex(options, (prev + step + options.length) % options.length, step) === -1
        ? prev
        : firstEnabledIndex(options, (prev + step + options.length) % options.length, step))
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      consume()
      revealActive.current = true
      const idx = event.key === 'Home'
        ? firstEnabledIndex(options, 0, 1)
        : firstEnabledIndex(options, options.length - 1, -1)
      if (idx >= 0) setActive(idx)
      return
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      consume()
      clearTimeout(typeaheadRef.current.timer)
      const t = typeaheadRef.current
      t.text += event.key.toLowerCase()
      t.timer = setTimeout(() => { t.text = '' }, 600)
      const q = t.text
      const len = options.length
      for (let offset = 1; offset <= len; offset++) {
        const idx = (Math.max(0, active) + offset) % len
        const opt = options[idx]
        if (!opt.disabled && opt.text.toLowerCase().startsWith(q)) {
          revealActive.current = true
          setActive(idx)
          break
        }
      }
    }
  }

  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      id={id}
      role="combobox"
      data-msm-motion="controls"
      className={'me-select-trigger ' + className}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={open ? listboxId : undefined}
      aria-activedescendant={open && options[active] ? `${listboxId}-${active}` : undefined}
      disabled={disabled}
      onClick={() => (open ? close(false) : openMenu())}
      onKeyDown={onTriggerKeyDown}
    >
      <span className="me-select-value">{selected ? selected.label : ''}</span>
      <ChevronDown size={13} aria-hidden="true" className={'me-select-chevron' + (controlsLevel !== 'off' ? ' has-motion' : '')} data-open={open ? 'true' : undefined} />
    </button>
  )

  const host = getPortalHost()
  const popup = host
    ? createPortal(
      <PortalScope>
      <MotionPresence>
        {open && (
          <div ref={positionerRef} className="me-select-positioner" style={menuStyle}>
            <MotionSurface
              ref={menuRef}
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel}
              aria-labelledby={ariaLabelledBy}
              group="overlays"
              preset="menu"
              menuSide={menuSide}
              className="me-select-menu"
              style={{ maxHeight: menuStyle.maxHeight, pointerEvents: 'auto' }}
            >
              {options.map((option, index) => (
                <button
                  key={`${option.value}-${index}`}
                  id={`${listboxId}-${index}`}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  data-msm-motion="controls"
                  data-value={option.value}
                  data-active={index === active ? 'true' : undefined}
                  data-selected={index === selectedIndex ? 'true' : undefined}
                  aria-selected={index === selectedIndex}
                  disabled={option.disabled}
                  className="me-select-option"
                  onMouseMove={() => {
                    if (option.disabled || active === index) return
                    revealActive.current = false
                    setActive(index)
                  }}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(index)}
                >
                  <span className="me-select-option-label">{option.label}</span>
                  {index === selectedIndex && <Check size={13} className="me-select-check-icon" aria-hidden="true" />}
                </button>
              ))}
            </MotionSurface>
          </div>
        )}
      </MotionPresence>
      </PortalScope>,
      host
    )
    : null

  return <>{trigger}{popup}</>
}

export const MenuSelect = Select
