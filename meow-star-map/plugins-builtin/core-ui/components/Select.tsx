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
import { IconCheck, IconChevronDown } from '@shared/plugin-ui/icons'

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

/** 统一下拉：触发按钮沿用调用方尺寸/胶囊样式，菜单用 HarmonyOS 风格浮层 */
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

  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(selectedIndex)
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({
    top: 0,
    left: 0,
    visibility: 'hidden'
  })
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()

  const close = (): void => setOpen(false)

  const choose = (index: number): void => {
    const option = options[index]
    if (!option || option.disabled) return
    onChange?.({ target: { value: option.value } })
    close()
    triggerRef.current?.focus()
  }

  const openMenu = (): void => {
    if (disabled || options.length === 0) return
    setActive(selectedIndex)
    setOpen(true)
  }

  useLayoutEffect(() => {
    if (!open) return
    const trigger = triggerRef.current
    const menu = menuRef.current
    if (!trigger || !menu) return
    const rect = trigger.getBoundingClientRect()
    const menuRect = menu.getBoundingClientRect()
    const margin = 8
    const gap = 6
    const spaceBelow = window.innerHeight - rect.bottom - gap - margin
    const spaceAbove = rect.top - gap - margin
    const placeAbove = menuRect.height > spaceBelow && spaceAbove > spaceBelow
    const maxHeight = Math.max(120, Math.min(300, placeAbove ? spaceAbove : spaceBelow))
    const height = Math.min(menuRect.height, maxHeight)
    const width = Math.min(360, Math.max(rect.width, menuRect.width))
    setMenuStyle({
      top: placeAbove ? Math.max(margin, rect.top - gap - height) : rect.bottom + gap,
      left: Math.min(Math.max(margin, rect.left), window.innerWidth - width - margin),
      width,
      maxHeight,
      visibility: 'visible'
    })
  }, [open, options.length])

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
      let next = active
      for (let i = 0; i < options.length; i += 1) {
        next = (next + step + options.length) % options.length
        if (!options[next]?.disabled) break
      }
      setActive(next)
    } else if (event.key === 'Home') {
      consume()
      setActive(0)
    } else if (event.key === 'End') {
      consume()
      setActive(options.length - 1)
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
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
          className={`shrink-0 text-ink-3 transition-transform duration-fast ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            className="msm-select-menu fixed z-[80]"
            style={menuStyle}
          >
            {options.map((option, index) => (
              <button
                key={`${option.value}-${index}`}
                id={`${listboxId}-${index}`}
                type="button"
                role="option"
                aria-selected={index === selectedIndex}
                disabled={option.disabled}
                data-active={index === active ? 'true' : undefined}
                data-selected={index === selectedIndex ? 'true' : undefined}
                onMouseEnter={() => !option.disabled && setActive(index)}
                onClick={() => choose(index)}
                className="msm-select-item w-full"
              >
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {index === selectedIndex && <IconCheck size={13} className="shrink-0" />}
              </button>
            ))}
          </div>,
          document.body
        )}
    </>
  )
}
