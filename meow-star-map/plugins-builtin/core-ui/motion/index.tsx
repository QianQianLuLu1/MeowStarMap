// @core-change: 公共弹层按展开方向过渡，材质监听随动效容器一起卸载。
import { useEffect, useLayoutEffect, useState, type ReactNode, type Ref } from 'react'
import {
  AnimatePresence, LazyMotion, domAnimation, useMotionValue, useTransform, usePresence, animate,
  type HTMLMotionProps
} from 'motion/react'
import * as m from 'motion/react-m'
import { IconAlert, IconCheck, IconInfo } from '@shared/plugin-ui/icons'
import { motionMs, type MotionGroup } from './policy'
import { sampleMotion, useMotionSettings } from './settings'
import { initMaterial } from './material-settings'
import './jelly-switch.css'
import './material.css'
import './interactions.css'

export * from './policy'
export * from './settings'
export * from './nav-indicator'

export function MotionProvider({ children }: { children: ReactNode }) {
  useLayoutEffect(initMaterial, [])
  return <LazyMotion features={domAnimation}>{children}</LazyMotion>
}

export function MotionPresence({ children }: { children: ReactNode }) {
  return <AnimatePresence>{children}</AnimatePresence>
}

const presets = {
  panel: { y: 8, scale: 0.96, duration: motionMs.panel, bounce: 0.16 },
  inspector: { y: 0, scale: 1, duration: motionMs.panel, bounce: 0 },
  fade: { y: 0, scale: 1, duration: motionMs.load, bounce: 0 },
  menu: { y: -5, scale: 0.985, duration: motionMs.release, bounce: 0.08 },
  toast: { y: -6, scale: 1, duration: motionMs.release, bounce: 0.12 }
}
type Preset = keyof typeof presets

type SurfaceProps = HTMLMotionProps<'div'> & {
  group: MotionGroup
  preset: Preset
  menuSide?: 'above' | 'below'
  ref?: Ref<HTMLDivElement>
}

export function MotionSurface({ group, preset, menuSide, style, ...props }: SurfaceProps) {
  const [present, remove] = usePresence()
  const level = useMotionSettings().level(group)
  const { duration, scale, y, bounce } = presets[preset]
  const progress = useMotionValue(level === 'off' ? 1 : 0)
  // 位移与缩放保留弹簧超调，透明度严格约束在 0–1。
  const opacity = useTransform(progress, [0, 1], [0, 1])
  const offset = useTransform(progress, [0, 1], [menuSide === 'above' ? -y : y, 0], { clamp: false })
  const side = useTransform(progress, [0, 1], [16, 0], { clamp: false })
  const zoom = useTransform(progress, [0, 1], [scale, 1], { clamp: false })
  const move = level === 'full' && preset !== 'fade'

  useLayoutEffect(() => {
    let cancelled = false
    const target = present ? 1 : 0
    const distance = Math.abs(target - progress.get())
    const complete = () => {
      if (!cancelled && !present) remove?.()
    }
    if (level === 'off' || distance < 0.001) {
      progress.jump(target)
      // 等父级登记退场后再释放节点，避免零时长模式残留不可见弹层。
      if (!present) queueMicrotask(complete)
    } else {
      if (level === 'full') sampleMotion()
      const ms = level === 'reduced' ? 100 : present ? duration : motionMs.exit
      const speed = Math.max(0, (present ? 1 : -1) * progress.getVelocity())
      const seconds = (ms / 1000) * Math.max(0.32, Math.sqrt(distance)) / (1 + Math.min(speed, 8) * 0.025)
      const animation = move && present
        ? animate(progress, target, {
            type: 'spring', bounce, duration: seconds,
            // @core-change: 反向重新打开时不继承远离目标的速度，避免首帧继续下沉。
            velocity: (present ? 1 : -1) * Math.min(speed, distance / seconds), onComplete: complete
          })
        : animate(progress, target, {
            duration: seconds, ease: [0.2, 0, 0, 1], onComplete: complete
          })
      return () => {
        cancelled = true
        animation.stop()
      }
    }
    return () => { cancelled = true }
  }, [bounce, duration, level, move, present, progress, remove])

  return (
    <m.div
      {...props}
      data-msm-surface=""
      data-msm-motion={group}
      data-msm-preset={preset}
      data-msm-glass-panel={preset === 'panel' || preset === 'inspector' ? '' : undefined}
      inert={!present || props.inert}
      style={{
        ...style,
        opacity,
        ...(menuSide ? { transformOrigin: menuSide === 'above' ? 'center bottom' : 'center top' } : {}),
        ...(move ? preset === 'inspector' ? { x: side } : { y: offset, scale: zoom } : {}),
        ...(!present ? { pointerEvents: 'none' } : {})
      }}
    />
  )
}

/** 在原有标题或操作行内显示一次短反馈，连续同名操作也会重新计时。 */
export function useBriefNotice() {
  const [notice, setNotice] = useState<{ text: string } | null>(null)
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 2600)
    return () => window.clearTimeout(timer)
  }, [notice])
  return [notice?.text, (text?: string) => setNotice(text ? { text } : null)] as const
}

const feedbackStyles = {
  success: ['text-[var(--success-deep)]', IconCheck],
  warning: ['text-ink', IconAlert],
  info: ['text-ink-2', IconInfo],
  error: ['text-danger', IconAlert]
} as const

export function Feedback({ kind, children, className = '' }: {
  kind: keyof typeof feedbackStyles
  children: ReactNode
  className?: string
}) {
  const [color, Icon] = feedbackStyles[kind]
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      aria-atomic="true"
      className={`flex items-start gap-1.5 text-xs leading-5 ${color} ${className}`}
    >
      <span key={typeof children === 'string' ? kind + children : kind}
        data-msm-motion="feedback" data-result={kind} className="msm-feedback inline-flex items-start gap-1.5">
        <span aria-hidden className="mt-0.5 shrink-0"><Icon size={15} /></span>
        <span className="min-w-0 break-words">{children}</span>
      </span>
    </div>
  )
}
