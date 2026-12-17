export const NAV_INDICATOR_DURATION = 300
export const NAV_INDICATOR_SPRING = 'cubic-bezier(0.34, 1.56, 0.64, 1)'
export const NAV_INDICATOR_RISE_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'
export const NAV_INDICATOR_PEAK = 1.28
export const NAV_INDICATOR_REBOUND = 0.96
export const NAV_INDICATOR_STRETCH_AT = 0.45
export const NAV_INDICATOR_REBOUND_AT = 0.78

export interface NavIndicatorRect {
  left: number
  top: number
  width: number
  height: number
}

export interface NavIndicatorSize {
  width: number
  height: number
}

export interface NavIndicatorScale {
  x: number
  y: number
}

export interface NavIndicatorStyle {
  width: string
  height: string
  translate: string
  scale: string
}

export interface NavIndicatorTranslateFrame {
  translate: string
  easing?: string
}

export interface NavIndicatorScaleFrame {
  offset: number
  scale: string
  easing?: string
}

export interface NavIndicatorAnimation {
  duration: number
  easing: string
  peak: number
  translateKeyframes: NavIndicatorTranslateFrame[]
  scaleKeyframes: NavIndicatorScaleFrame[]
}

export interface NavIndicatorPlan {
  kind: 'hide' | 'snap' | 'animate'
  style?: NavIndicatorStyle
  animation?: NavIndicatorAnimation
}

export interface PlanNavIndicatorInput {
  /** 当前可见指示器相对导航容器的矩形；首次定位或动画中断后都按视觉状态传入。 */
  from?: NavIndicatorRect | null
  /** 目标按钮相对导航容器的几何。 */
  to?: NavIndicatorRect | null
  container?: NavIndicatorSize | null
  /** 仅在完整动效且确实发生切换时允许播放。 */
  animate?: boolean
}

const EPSILON = 0.01

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000
}

function validRect(rect: NavIndicatorRect | null | undefined): rect is NavIndicatorRect {
  return Boolean(
    rect &&
    finite(rect.left) && finite(rect.top) &&
    finite(rect.width) && finite(rect.height) &&
    rect.width >= 0 && rect.height >= 0
  )
}

function validContainer(container: NavIndicatorSize | null | undefined): container is NavIndicatorSize {
  return Boolean(container && finite(container.width) && finite(container.height) && container.width > 0 && container.height > 0)
}

function styleOf(to: NavIndicatorRect): NavIndicatorStyle {
  return {
    width: `${round(to.width)}px`,
    height: `${round(to.height)}px`,
    translate: `${round(to.left)}px ${round(to.top)}px`,
    scale: '1 1'
  }
}

export function snapNavIndicator(to: NavIndicatorRect | null | undefined): NavIndicatorPlan {
  if (!validRect(to) || to.width <= 0 || to.height <= 0) return { kind: 'hide' }
  return { kind: 'snap', style: styleOf(to) }
}

/** 以目标中心为轴横向扩展，保证峰值胶囊仍落在导航容器可见宽度内。 */
export function navIndicatorPeak(to: NavIndicatorRect, container: NavIndicatorSize): number {
  if (!validRect(to) || to.width <= 0 || !validContainer(container)) return 1
  const center = to.left + to.width / 2
  const halfRoom = Math.min(center, container.width - center)
  if (!finite(halfRoom) || halfRoom <= 0) return 1
  const maxPeak = (halfRoom * 2) / to.width
  return round(Math.max(1, Math.min(NAV_INDICATOR_PEAK, maxPeak)))
}

function fromCurrentVisual(from: NavIndicatorRect, to: NavIndicatorRect): { translateX: number; translateY: number; scaleX: number; scaleY: number } {
  const scaleX = from.width > 0 ? from.width / to.width : 1
  const scaleY = from.height > 0 ? from.height / to.height : 1
  const centerX = from.left + from.width / 2
  const centerY = from.top + from.height / 2
  return {
    translateX: centerX - to.width / 2,
    translateY: centerY - to.height / 2,
    scaleX: Math.max(scaleX, 0.01),
    scaleY: Math.max(scaleY, 0.01)
  }
}

export function planNavIndicator(input: PlanNavIndicatorInput): NavIndicatorPlan {
  const { from, to, container, animate = false } = input
  if (!validRect(to) || to.width <= 0 || to.height <= 0 || !validContainer(container)) return { kind: 'hide' }
  if (!animate || !validRect(from) || from.width <= 0 || from.height <= 0) return snapNavIndicator(to)

  const current = fromCurrentVisual(from, to)
  const movedX = Math.abs(current.translateX - to.left)
  const movedY = Math.abs(current.translateY - to.top)
  const resized = Math.abs(current.scaleX - 1) > EPSILON || Math.abs(current.scaleY - 1) > EPSILON
  if (movedX <= EPSILON && movedY <= EPSILON && !resized) return snapNavIndicator(to)

  const maxPeak = navIndicatorPeak(to, container)
  const peak = round(Math.min(maxPeak, Math.max(NAV_INDICATOR_PEAK, current.scaleX)))
  const rebound = round(Math.min(peak, NAV_INDICATOR_REBOUND))

  return {
    kind: 'animate',
    style: styleOf(to),
    animation: {
      duration: NAV_INDICATOR_DURATION,
      easing: NAV_INDICATOR_SPRING,
      peak,
      translateKeyframes: [
        {
          translate: `${round(current.translateX)}px ${round(current.translateY)}px`,
          easing: NAV_INDICATOR_SPRING
        },
        { translate: `${round(to.left)}px ${round(to.top)}px` }
      ],
      scaleKeyframes: [
        {
          offset: 0,
          scale: `${round(current.scaleX)} ${round(current.scaleY)}`,
          easing: NAV_INDICATOR_RISE_EASE
        },
        { offset: NAV_INDICATOR_STRETCH_AT, scale: `${peak} 1`, easing: NAV_INDICATOR_SPRING },
        { offset: NAV_INDICATOR_REBOUND_AT, scale: `${rebound} 1`, easing: NAV_INDICATOR_SPRING },
        { offset: 1, scale: '1 1' }
      ]
    }
  }
}