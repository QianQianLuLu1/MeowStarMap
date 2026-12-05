import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'

/** 弹窗挂到 body：避免被玻璃面板的 backdrop-filter 堆叠上下文裁切/遮挡 */
export function DialogPortal({ children }: { children: ReactNode }) {
  return createPortal(children, document.body)
}
