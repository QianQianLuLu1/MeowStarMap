// @core-change: 区分危险按钮反馈，让开关滑块在按下和回弹时保持命中区域稳定。
import { IconCheck } from '@shared/plugin-ui/icons'
import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type TextareaHTMLAttributes
} from 'react'
import { Select, type SelectProps } from './Select'
import { useMotionSettings } from '../motion'

type ControlSize = 'xs' | 'sm' | 'md' | 'lg'

const SIZE: Record<ControlSize, string> = {
  xs: 'h-6 px-2 text-[11px]',
  sm: 'h-7 px-2.5 text-[11px]',
  md: 'h-8 px-3 text-xs',
  lg: 'h-9 px-3.5 text-xs'
}

const SQUARE: Record<ControlSize, string> = {
  xs: 'h-6 w-6',
  sm: 'h-7 w-7',
  md: 'h-8 w-8',
  lg: 'h-9 w-9'
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'tonal' | 'ghost' | 'outline' | 'danger'
  size?: ControlSize
  /** 选中/激活态（tonal 上叠加强调色） */
  selected?: boolean
  /** 正方形图标按钮 */
  square?: boolean
  /** 虚线边框（添加类入口） */
  dashed?: boolean
}

const VARIANT: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary: 'msm-accent-fill',
  tonal:
    'bg-[var(--bg-tertiary)] text-ink-2 hover:bg-[var(--hover-bg-strong)] hover:text-ink',
  ghost: 'text-ink-2 hover:bg-hover hover:text-ink',
  outline:
    'border border-[var(--border-strong)] text-ink-2 hover:bg-hover hover:text-ink',
  danger: 'bg-[var(--bg-tertiary)] text-ink-2 hover:bg-[var(--hover-bg-strong)] hover:text-danger'
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'tonal',
    size = 'md',
    selected,
    square = false,
    dashed = false,
    className = '',
    type = 'button',
    ...rest
  },
  ref
) {
  return (
    <button
      aria-pressed={selected}
      data-variant={variant}
      data-msm-motion="controls"
      {...rest}
      ref={ref}
      type={type}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        square ? SQUARE[size] : SIZE[size]
      } ${
        selected
          ? 'bg-accent-soft text-accent-deep'
          : VARIANT[variant]
      } ${dashed ? 'border border-dashed border-[var(--border-strong)] bg-transparent' : ''} ${className}`}
    />
  )
})

type SwitchSize = 'sm' | 'md' | 'lg'

export interface SwitchProps {
  checked: boolean
  onChange?(checked: boolean): void
  disabled?: boolean
  className?: string
  size?: SwitchSize
  'aria-label'?: string
}

function normalizeSwitchSize(size: SwitchSize | undefined): SwitchSize {
  return size === 'sm' || size === 'lg' ? size : 'md'
}

/** 果冻开关：位移走弹簧过渡，胶囊拉伸由 data-jelly-dir 关键帧单独重触。 */
export function Switch({
  checked,
  onChange,
  disabled = false,
  className = '',
  size = 'md',
  ...rest
}: SwitchProps) {
  const animate = useMotionSettings().level('controls') === 'full'
  const isChecked = checked === true
  const [jellyDir, setJellyDir] = useState<'on' | 'off' | null>(null)
  const previousChecked = useRef(isChecked)
  const jellyRunning = useRef(false)
  const knobRef = useRef<HTMLSpanElement>(null)

  const finishJelly = useCallback((): void => {
    jellyRunning.current = false
    setJellyDir(null)
  }, [])

  useEffect(() => {
    const knob = knobRef.current
    if (!knob) return
    knob.addEventListener('animationcancel', finishJelly)
    return () => knob.removeEventListener('animationcancel', finishJelly)
  }, [finishJelly])

  useLayoutEffect(() => {
    const changed = previousChecked.current !== isChecked
    previousChecked.current = isChecked
    if (!animate || disabled) {
      jellyRunning.current = false
      setJellyDir(null)
      return
    }
    if (changed) {
      if (jellyRunning.current) return
      jellyRunning.current = true
      setJellyDir(isChecked ? 'on' : 'off')
    }
  }, [animate, disabled, isChecked])

  return (
    <button
      {...rest}
      type="button"
      role="switch"
      data-msm-motion="controls"
      data-msm-jelly-switch=""
      data-size={normalizeSwitchSize(size)}
      data-jelly-dir={animate ? jellyDir ?? undefined : undefined}
      aria-checked={isChecked}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange?.(!isChecked)
      }}
      className={`msm-jelly-switch disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
      <span
        ref={knobRef}
        aria-hidden="true"
        data-msm-motion="controls"
        data-msm-jelly-knob=""
        onAnimationEnd={finishJelly}
      />
    </button>
  )
}

export interface CheckboxProps {
  checked: boolean
  onChange(checked: boolean): void
  disabled?: boolean
  className?: string
  'aria-label'?: string
}

export function Checkbox({
  checked,
  onChange,
  disabled = false,
  className = '',
  ...rest
}: CheckboxProps) {
  const animate = useMotionSettings().level('controls') === 'full'
  return (
    <button
      {...rest}
      type="button"
      role="checkbox"
      data-msm-motion="controls"
      aria-checked={checked}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation()
        onChange(!checked)
      }}
      className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[6px] border transition-colors duration-200 ${
        checked
          ? 'msm-accent-fill border-transparent'
          : 'border-[var(--border-strong)] bg-transparent text-transparent hover:border-accent'
      } ${disabled ? 'cursor-not-allowed opacity-40' : ''} ${className}`}
    >
      <IconCheck
        size={11}
        aria-hidden
        data-msm-motion="controls"
        style={{
          transform: checked ? 'scale(1)' : 'scale(.72)',
          opacity: checked ? 1 : 0,
          transition: animate
            ? 'transform var(--msm-release) var(--msm-spring), opacity var(--msm-quick) var(--msm-ease)'
            : 'none'
        }}
      />
    </button>
  )
}

export interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: ControlSize
}

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput(
  { size = 'md', className = '', ...rest },
  ref
) {
  return (
    <input
      data-msm-motion="controls"
      {...rest}
      ref={ref}
      spellCheck={false}
      className={`min-w-0 rounded-full border border-[var(--border-subtle)] bg-surface text-xs text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-[var(--border-strong)] ${
        SIZE[size]
      } ${className}`}
    />
  )
})

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  size?: ControlSize
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { size = 'md', className = '', ...rest },
  ref
) {
  return (
    <textarea
      data-msm-motion="controls"
      {...rest}
      ref={ref}
      className={`w-full resize-none rounded-xl border border-[var(--border-subtle)] bg-surface px-3 py-2 text-xs text-ink outline-none transition-colors placeholder:text-ink-3 focus:border-[var(--border-strong)] ${
        size === 'sm' ? 'text-[11px]' : ''
      } ${className}`}
    />
  )
})

/** 统一下拉选择器：触发器固定为胶囊内嵌样式，尺寸/宽度由调用方追加 */
export function SelectField({
  className = '',
  size = 'md',
  ...rest
}: SelectProps & { size?: ControlSize }) {
  return (
    <Select
      {...rest}
      className={`min-w-0 rounded-full border-0 bg-surface text-xs text-ink ${SIZE[size]} ${className}`}
    />
  )
}
