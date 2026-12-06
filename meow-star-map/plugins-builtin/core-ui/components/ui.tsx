import {
  forwardRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type TextareaHTMLAttributes
} from 'react'
import { Select, type SelectProps } from './Select'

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
  primary: 'bg-accent text-white hover:opacity-90',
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
    selected = false,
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

export const Checkbox = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Checkbox({ className = '', ...rest }, ref) {
    return (
      <input
        {...rest}
        ref={ref}
        type="checkbox"
        className={`h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)] ${className}`}
      />
    )
  }
)

export interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  size?: ControlSize
}

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput(
  { size = 'md', className = '', ...rest },
  ref
) {
  return (
    <input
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
