import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react'
import { useImmersiveGlass } from '@shared/plugin-ui/immersive-glass'

interface GlassControlProps {
  /** SDF 圆角：圆形按钮用 18–20，胶囊用 18 */
  radius?: number
  className?: string
  children?: ReactNode
}

function useControlGlass(radius: number) {
  return useImmersiveGlass({
    radius,
    blur: 6,
    strength: 40,
    band: Math.min(radius, 22),
    invert: true
  })
}

/** 小尺寸控件去掉 ImmersiveGlass 的内沿高光与投影 */
const controlShadow = { boxShadow: 'none' }

/** 照片浮层上的沉浸光感圆形/胶囊按钮 */
export function GlassButton({
  radius = 18,
  className = '',
  style,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & GlassControlProps) {
  const glass = useControlGlass(radius)
  return (
    <button
      {...rest}
      data-msm-ui="control"
      type={rest.type ?? 'button'}
      ref={glass.glassRef}
      className={`${glass.glassClassName} ${className}`}
      style={{ ...glass.glassStyle, ...controlShadow, ...style }}
    >
      {glass.glassFilter}
      {children}
    </button>
  )
}

/** 同一材质但不可点击的标签（文件名/状态） */
export function GlassTag({
  radius = 18,
  className = '',
  style,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement> & GlassControlProps) {
  const glass = useControlGlass(radius)
  return (
    <div
      {...rest}
      ref={glass.glassRef}
      className={`${glass.glassClassName} ${className}`}
      style={{ ...glass.glassStyle, ...controlShadow, ...style }}
    >
      {glass.glassFilter}
      {children}
    </div>
  )
}
