import { createPortal } from 'react-dom'
import { useEffectEvent, useLayoutEffect, useRef, type ReactNode } from 'react'
import { useIsPresent, type HTMLMotionProps } from 'motion/react'
import { MotionSurface } from '../motion'

/** 弹窗挂到 body：避免被玻璃面板的 backdrop-filter 堆叠上下文裁切/遮挡 */
export function DialogPortal({ children }: { children: ReactNode }) {
  return createPortal(children, document.body)
}

interface DialogLayerProps extends HTMLMotionProps<'div'> {
  onDialogKey?(event: KeyboardEvent): void
  onDismiss?(): void
  focusKey?: string
}

/** 逻辑关闭即归还焦点和快捷键，退场仅保留不可交互的画面。 */
export function DialogLayer({ onDialogKey, onDismiss, focusKey, ...props }: DialogLayerProps) {
  const layer = useRef<HTMLDivElement>(null)
  const present = useIsPresent()
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (onDismiss && event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onDismiss()
      return
    }
    onDialogKey?.(event)
  })

  useLayoutEffect(() => {
    const node = layer.current
    if (!present || !node) return
    const previous = document.activeElement
    return () => {
      const active = document.activeElement
      if (active && active !== document.body && !node.contains(active) && !active.closest('[inert]')) return
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true })
      }
    }
  }, [present])

  useLayoutEffect(() => {
    const node = layer.current
    if (!present || !node || node.contains(document.activeElement)) return
    const initial = node.querySelector<HTMLElement>('[data-dialog-initial]') ?? node
    initial.focus({ preventScroll: true })
  }, [present, focusKey])

  useLayoutEffect(() => {
    const node = layer.current
    if (!present || !node) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.isComposing || event.defaultPrevented) return
      if (!['Tab', 'Escape', 'ArrowLeft', 'ArrowRight', ' '].includes(event.key)) return
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]:not([inert])')
      if (dialogs[dialogs.length - 1] !== node) return
      if (event.key === 'Tab') {
        const controls = Array.from(
          node.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], [tabindex]')
        ).filter(
          (el) => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length > 0
        )
        const index = controls.findIndex((el) => el === document.activeElement)
        if (index < 0 || (event.shiftKey ? index === 0 : index === controls.length - 1)) {
          event.preventDefault()
          const target = (event.shiftKey ? controls[controls.length - 1] : controls[0]) ?? node
          target.focus()
        }
        return
      }
      handleKey(event)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [present])

  return (
    <MotionSurface
      {...props}
      ref={layer}
      group="overlays"
      preset="fade"
      data-msm-scope="core"
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
    />
  )
}
