import {
  forwardRef,
  useCallback,
  useRef,
  type CSSProperties,
  type HTMLAttributes,
  type ReactNode
} from 'react'
import { useLiquidGlass } from './liquid-glass'

let glassSequence = 0

function nextGlassId(): string {
  glassSequence += 1
  return `msm-immersive-glass-${glassSequence}`
}

export interface ImmersiveGlassOptions {
  /** SDF 圆角半径，用于生成法线贴图（视觉圆角仍由 className 决定） */
  radius?: number
  /** 背景模糊半径 */
  blur?: number
  /** 折射位移强度 */
  strength?: number
  /** 折射过渡带宽度 */
  band?: number
  /** 向内折（true）或向外折 */
  invert?: boolean
  saturate?: number
  brightness?: number
}

export interface ImmersiveGlassProps
  extends HTMLAttributes<HTMLDivElement>,
    ImmersiveGlassOptions {
  children?: ReactNode
}

export interface ImmersiveGlassResult {
  glassRef: (node: HTMLElement | null) => void
  glassFilter: ReactNode
  glassClassName: string
  glassStyle: CSSProperties
}

/** 沉浸光感的核心接入层：给自有 DOM 元素挂 ref / class / style */
export function useImmersiveGlass(options: ImmersiveGlassOptions = {}): ImmersiveGlassResult {
  const {
    radius = 24,
    blur = 6,
    strength = 50,
    band = 50,
    invert = true,
    saturate = 160,
    brightness = 0.96
  } = options
  const idRef = useRef<string | null>(null)
  if (idRef.current === null) idRef.current = nextGlassId()
  const filterId = idRef.current
  const { glassRef, glassFilter } = useLiquidGlass(filterId, radius, strength, band, invert)
  const glassStyle = {
    '--msm-glass-filter': `url(#${filterId})`,
    '--msm-glass-blur': `${blur}px`,
    '--msm-glass-saturate': `${saturate}%`,
    '--msm-glass-brightness': brightness
  } as CSSProperties
  return { glassRef, glassFilter, glassClassName: 'msm-immersive-glass', glassStyle }
}

/**
 * 可复用的沉浸光感玻璃面：深色透明底 + 独立法线贴图折射 + 内沿杯沿。
 * 每个实例生成独立滤镜，尺寸变化时贴图拉伸铺满，避免共用贴图被拉伸。
 */
export const ImmersiveGlass = forwardRef<HTMLDivElement, ImmersiveGlassProps>(
  function ImmersiveGlass(
    {
      radius,
      blur,
      strength,
      band,
      invert,
      saturate,
      brightness,
      className = '',
      style,
      children,
      ...rest
    },
    forwardedRef
  ) {
    const glass = useImmersiveGlass({ radius, blur, strength, band, invert, saturate, brightness })
    const setRef = useCallback(
      (node: HTMLDivElement | null) => {
        glass.glassRef(node)
        if (typeof forwardedRef === 'function') forwardedRef(node)
        else if (forwardedRef) forwardedRef.current = node
      },
      [glass.glassRef, forwardedRef]
    )
    return (
      <div
        ref={setRef}
        className={`${glass.glassClassName} ${className}`}
        style={{ ...glass.glassStyle, ...style }}
        {...rest}
      >
        {glass.glassFilter}
        {children}
      </div>
    )
  }
)
