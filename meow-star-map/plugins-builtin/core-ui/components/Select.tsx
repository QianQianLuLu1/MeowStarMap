// @core-change: 向上展开的菜单从下边缘出现，保持与触发按钮相连。
import {
  Children,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { useIsPresent } from 'motion/react'
import { IconCheck, IconChevronDown } from '@shared/plugin-ui/icons'
import { MotionPresence, MotionSurface, useMotionSettings } from '../motion'

interface OptionItem {
  value: string
  label: ReactNode
  disabled: boolean
}

export interface SelectProps {
  value?: string | number
  onChange?: (event: { target: { value: string } }) => void
  className?: string
  disabled?: boolean
  children?: ReactNode
  'aria-label'?: string
}

function collectOptions(children: ReactNode): OptionItem[] {
  const options: OptionItem[] = []
  Children.forEach(children, (child) => {
    if (!isValidElement(child) || child.type !== 'option') return
    const props = child.props as { value?: unknown; disabled?: boolean; children?: ReactNode }
    options.push({
      value: props.value === undefined ? String(props.children ?? '') : String(props.value),
      label: props.children,
      disabled: props.disabled === true
    })
  })
  return options
}

const UNMEASURED: CSSProperties = { top: 0, left: 0, visibility: 'hidden' }

/** 定位层不参与缩放，保证测量结果与菜单展开后的边界一致。 */
export function Select({
  value,
  onChange,
  className = '',
  disabled = false,
  children,
  'aria-label': ariaLabel
}: SelectProps) {
  const options = collectOptions(children)
  const current = value === undefined ? '' : String(value)
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === current)
  )
  const selected = options[selectedIndex]

  const present = useIsPresent()
  const animate = useMotionSettings().level('controls') === 'full'
  const [requested, setOpen] = useState(false)
  const open = requested && present && !disabled && options.length > 0
  const [active, setActive] = useState(selectedIndex)
  const [menuStyle, setMenuStyle] = useState<CSSProperties>(UNMEASURED)
  const [menuSide, setMenuSide] = useState<'above' | 'below'>('below')
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const indicator = useRef<HTMLSpanElement>(null)
  const revealActive = useRef(false)
  const listboxId = useId()

  const close = (): void => setOpen(false)

  const choose = (index: number): void => {
    const option = options[index]
    if (!open || !option || option.disabled) return
    onChange?.({ target: { value: option.value } })
    close()
    triggerRef.current?.focus({ preventScroll: true })
  }

  const openMenu = (): void => {
    if (disabled || options.length === 0) return
    revealActive.current = true
    setActive(selected?.disabled ? Math.max(0, options.findIndex((option) => !option.disabled)) : selectedIndex)
    setMenuStyle(UNMEASURED)
    setOpen(true)
  }

  useLayoutEffect(() => {
    if (!open) {
      if (requested) setOpen(false)
      return
    }
    const trigger = triggerRef.current
    const menu = menuRef.current
    if (!trigger || !menu) return
    const rect = trigger.getBoundingClientRect()
    // 点击弹起时按钮可能仍处于缩放状态，使用未缩放尺寸和中心点作为锚点。
    const anchorWidth = trigger.offsetWidth
    const anchorHeight = trigger.offsetHeight
    const left = rect.left + (rect.width - anchorWidth) / 2
    const top = rect.top + (rect.height - anchorHeight) / 2
    const bottom = top + anchorHeight
    const menuHeight = menu.offsetHeight
    const margin = 8
    const gap = 6
    const spaceBelow = window.innerHeight - bottom - gap - margin
    const spaceAbove = top - gap - margin
    const placeAbove = menuHeight > spaceBelow && spaceAbove > spaceBelow
    setMenuSide(placeAbove ? 'above' : 'below')
    const maxHeight = Math.max(120, Math.min(300, placeAbove ? spaceAbove : spaceBelow))
    const height = Math.min(menuHeight, maxHeight)
    const width = Math.min(360, window.innerWidth - 2 * margin, Math.max(anchorWidth, menu.offsetWidth))
    const clampLeft = (x: number) => Math.round(Math.min(Math.max(margin, x), window.innerWidth - width - margin))
    setMenuStyle({
      top: Math.round(placeAbove ? Math.max(margin, top - gap - height) : bottom + gap),
      left: clampLeft(left),
      width,
      maxHeight,
      visibility: 'visible'
    })
    // 胶囊仍在展开时也允许打开菜单，跟随两侧宽度变化保持对齐。
    const dock = trigger.closest('[data-msm-dock]')
    if (!dock) return
    const observer = new ResizeObserver(() => {
      const bounds = trigger.getBoundingClientRect()
      const x = clampLeft(bounds.left + (bounds.width - anchorWidth) / 2)
      setMenuStyle(prev => prev.left === x ? prev : { ...prev, left: x })
    })
    dock.querySelectorAll('.msm-dock-section').forEach(section => observer.observe(section))
    return () => observer.disconnect()
  }, [open, requested, options.length])

  useLayoutEffect(() => {
    if (!open || menuStyle.visibility !== 'visible') return
    const row = menuRef.current?.querySelector<HTMLElement>('[data-active="true"]')
    if (!row) return
    const viewport = row.parentElement!
    const previousScroll = viewport.scrollTop
    if (revealActive.current) {
      revealActive.current = false
      row.scrollIntoView({ block: 'nearest' })
    }
    // @core-change: 高亮与选项共用滚动容器，连续改向由同一条 transform 过渡接续。
    const marker = indicator.current
    if (!marker) return
    const top = row.offsetTop
    const height = row.offsetHeight
    // 跨屏跳转直接对齐新行，避免高亮从屏外追赶键盘焦点。
    marker.style.transition = Math.abs(viewport.scrollTop - previousScroll) > height ? 'none' : ''
    marker.style.height = height + 'px'
    marker.style.transform = `translateY(${top}px)`
    marker.hidden = false
  }, [open, menuStyle, active, animate])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }
    const onDismiss = (event: Event): void => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('resize', onDismiss)
    window.addEventListener('scroll', onDismiss, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('resize', onDismiss)
      window.removeEventListener('scroll', onDismiss, true)
    }
  }, [open])

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (disabled) return
    // 已消费的按键不再冒泡：宿主全局快捷键（如详情页空格开幻灯片、ESC 关浮层）不应被下拉菜单触发
    const consume = (): void => {
      event.preventDefault()
      event.stopPropagation()
    }
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        consume()
        openMenu()
      }
      return
    }
    if (event.key === 'Escape') {
      consume()
      close()
      return
    }
    if (event.key === 'Tab') {
      close()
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
      let next = active
      for (let i = 0; i < options.length; i += 1) {
        next = (next + step + options.length) % options.length
        if (!options[next]?.disabled) break
      }
      setActive(next)
    } else if (event.key === 'Home' || event.key === 'End') {
      consume()
      revealActive.current = true
      const step = event.key === 'Home' ? 1 : -1
      for (let i = step === 1 ? 0 : options.length - 1; i >= 0 && i < options.length; i += step) {
        if (!options[i]?.disabled) {
          setActive(i)
          break
        }
      }
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        data-msm-motion="controls"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open ? `${listboxId}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onTriggerKeyDown}
        className={`inline-flex min-w-0 items-center gap-1.5 text-left ${className}`}
      >
        <span className="min-w-0 flex-1 truncate">{selected?.label ?? ''}</span>
        <IconChevronDown
          size={12}
          data-msm-motion="controls"
          className={`shrink-0 text-ink-3 ${open ? 'rotate-180' : ''}`}
          style={{ transition: animate ? 'transform var(--msm-release) var(--msm-ease)' : 'none' }}
        />
      </button>

      {typeof document !== 'undefined' && createPortal(
        <MotionPresence>
          {open && (
            <div
              ref={menuRef}
              data-msm-scope="core"
              className="pointer-events-none fixed z-[80]"
              style={menuStyle}
            >
              <MotionSurface
                id={listboxId}
                role="listbox"
                aria-label={ariaLabel}
                group="overlays"
                preset="menu"
                menuSide={menuSide}
                className="msm-select-menu pointer-events-auto"
                style={{ maxHeight: menuStyle.maxHeight }}
              >
                {animate && <span ref={indicator} hidden aria-hidden="true" className="msm-menu-indicator" />}
                {options.map((option, index) => (
                  <button
                    key={`${option.value}-${index}`}
                    id={`${listboxId}-${index}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    data-msm-motion="controls"
                    aria-selected={index === selectedIndex}
                    disabled={option.disabled}
                    data-active={index === active ? 'true' : undefined}
                    data-selected={index === selectedIndex ? 'true' : undefined}
                    onMouseMove={() => {
                      if (option.disabled || active === index) return
                      revealActive.current = false
                      setActive(index)
                    }}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(index)}
                    className="msm-select-item w-full"
                  >
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                    {index === selectedIndex && <IconCheck size={13} className="shrink-0" />}
                  </button>
                ))}
              </MotionSurface>
            </div>
          )}
        </MotionPresence>,
        document.body
      )}
    </>
  )
}
