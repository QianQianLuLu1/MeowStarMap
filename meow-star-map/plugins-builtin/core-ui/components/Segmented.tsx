import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode
} from 'react'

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

const INDICATOR_STYLE = {
  transition:
    'transform .32s cubic-bezier(.34,1.3,.5,1), width .32s cubic-bezier(.34,1.3,.5,1), opacity .2s',
  willChange: 'transform'
} as const

/** 鸿蒙胶囊分段：选中胶囊在轨道内滑动，切换带弹簧过渡 */
export function Segmented<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className = ''
}: SegmentedProps<T>): ReactElement {
  const trackRef = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<{ left: number; width: number } | null>(null)

  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track) return
    const measure = (): void => {
      const active = track.querySelector<HTMLButtonElement>('button[data-on="true"]')
      if (!active) return
      const left = active.offsetLeft
      const width = active.offsetWidth
      setBox((prev) => (prev && prev.left === left && prev.width === width ? prev : { left, width }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(track)
    return () => observer.disconnect()
  }, [items, value])

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`relative inline-flex items-center gap-0.5 rounded-full bg-[var(--hover-bg)] p-0.5 ${className}`}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute bottom-0.5 left-0 top-0.5 rounded-full bg-accent shadow-[var(--shadow-xs)]"
        style={
          box
            ? { ...INDICATOR_STYLE, transform: `translateX(${box.left}px)`, width: box.width }
            : { ...INDICATOR_STYLE, opacity: 0 }
        }
      />
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          role="tab"
          aria-selected={value === item.value}
          data-on={value === item.value ? 'true' : undefined}
          onClick={() => onChange(item.value)}
          className={`relative z-10 h-7 whitespace-nowrap rounded-full px-3 text-xs transition-colors duration-150 active:scale-95 ${
            value === item.value ? 'text-white' : 'text-ink-3 hover:text-ink'
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}
