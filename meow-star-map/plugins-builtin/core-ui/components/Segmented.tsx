// @core-change: 让滑块和选中文字随主题反色，保证夜间选中项的对比度。
import {
  useLayoutEffect,
  useRef,
  type ReactElement,
  type ReactNode
} from 'react'
import { motionMs, useMotionSettings } from '../motion'

export interface SegmentedItem<T extends string = string> {
  value: T
  label: ReactNode
}

interface SegmentedProps<T extends string> {
  items: Array<SegmentedItem<T>>
  value: T
  onChange(value: T): void
  ariaLabel?: string
  className?: string
}

/** 复用同一枚胶囊，连按时从当前视觉位置接着移动。 */
export function Segmented<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className = ''
}: SegmentedProps<T>): ReactElement {
  const trackRef = useRef<HTMLDivElement>(null)
  const animate = useMotionSettings().level('controls') === 'full'
  const selectedIndex = Math.max(0, items.findIndex((item) => value === item.value))
  const pillRef = useRef<HTMLSpanElement>(null)
  const animation = useRef<Animation | null>(null)
  const previous = useRef<T | null>(null)

  useLayoutEffect(() => () => animation.current?.cancel(), [])

  useLayoutEffect(() => {
    const track = trackRef.current
    const pill = pillRef.current
    if (!track || !pill) return
    if (!animate) animation.current?.cancel()
    const measure = (move = false): void => {
      const active = track.querySelector<HTMLButtonElement>('button[data-on="true"]')
      if (!active || !active.offsetWidth) {
        animation.current?.cancel()
        pill.hidden = true
        previous.current = null
        return
      }
      const left = active.offsetLeft
      const width = active.offsetWidth
      const target = `translateX(${left}px)`
      if (!pill.hidden && pill.style.transform === target && pill.style.width === `${width}px`) return
      const from = move && !pill.hidden ? new DOMMatrixReadOnly(getComputedStyle(pill).transform) : null
      const visibleWidth = from ? pill.offsetWidth * from.a : 0
      animation.current?.cancel()
      pill.hidden = false
      pill.style.width = `${width}px`
      pill.style.transform = target
      if (from && visibleWidth > 0) {
        animation.current = pill.animate(
          [{ transform: `translateX(${from.e}px) scaleX(${visibleWidth / width})` }, { transform: target }],
          { duration: motionMs.switch, easing: 'cubic-bezier(.22,1.22,.36,1)' }
        )
      }
    }
    measure(animate && previous.current !== null && previous.current !== value)
    previous.current = value
    const observer = new ResizeObserver(() => measure())
    observer.observe(track)
    for (const child of track.querySelectorAll('button')) observer.observe(child)
    return () => observer.disconnect()
  }, [items, value, animate])

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`relative inline-flex items-center gap-0.5 rounded-full bg-[var(--hover-bg)] p-0.5 ${className}`}
    >
      <span
        ref={pillRef}
        hidden
        aria-hidden="true"
        data-msm-motion="controls"
        className="msm-accent-fill pointer-events-none absolute bottom-0.5 left-0 top-0.5 rounded-full shadow-[var(--shadow-xs)]"
        style={{ transformOrigin: 'left center' }}
      />
      {items.map((item, index) => (
        <button
          key={item.value}
          type="button"
          role="tab"
          data-msm-motion="controls"
          aria-selected={value === item.value}
          tabIndex={index === selectedIndex ? 0 : -1}
          data-on={value === item.value ? 'true' : undefined}
          onClick={() => onChange(item.value)}
          onKeyDown={(event) => {
            let next: number
            if (event.key === 'ArrowLeft') next = (index + items.length - 1) % items.length
            else if (event.key === 'ArrowRight') next = (index + 1) % items.length
            else if (event.key === 'Home') next = 0
            else if (event.key === 'End') next = items.length - 1
            else return
            event.preventDefault()
            event.stopPropagation()
            const target = items[next]
            if (!target) return
            trackRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
            if (target.value !== value) onChange(target.value)
          }}
          className={`relative z-10 h-7 whitespace-nowrap rounded-full px-3 text-xs transition-colors ${
            value === item.value ? 'text-[color:var(--bg-opaque)]' : 'text-ink-2 hover:text-ink'
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}
