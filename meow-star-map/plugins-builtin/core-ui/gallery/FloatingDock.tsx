import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { usePresence } from 'motion/react'
import { sampleMotion, useMotionSettings } from '../motion'

/** 同一个胶囊在工具栏和悬浮位置之间变形。反向时继承已经呈现的矩形。 */
export function FloatingDock({ toolbar, children }: {
  toolbar: RefObject<HTMLDivElement | null>
  children: ReactNode
}) {
  const [present, remove] = usePresence()
  const level = useMotionSettings().level('gallery')
  const ref = useRef<HTMLDivElement>(null)
  const motion = useRef<Animation | null>(null)
  useLayoutEffect(() => () => motion.current?.cancel(), [])

  useLayoutEffect(() => {
    const dock = ref.current
    if (!dock) return
    let live = true
    const finish = () => {
      if (live && !present) remove?.()
    }
    const previous = motion.current
    const running = previous?.playState === 'running'
    const current = running ? dock.getBoundingClientRect() : null
    const opacity = running ? Number(getComputedStyle(dock).opacity) : 1
    previous?.cancel()
    if (level === 'off') {
      queueMicrotask(finish)
      return () => { live = false }
    }
    const end = dock.getBoundingClientRect()
    const bar = toolbar.current?.getBoundingClientRect()
    const shape = (rect: DOMRect | null | undefined) => {
      if (!end.width || !end.height || !rect?.width || !rect.height || level !== 'full') return 'none'
      const top = Math.max(-rect.height, Math.min(innerHeight, rect.top))
      return `translate(${rect.left - end.left}px, ${top - end.top}px) scale(${rect.width / end.width}, ${rect.height / end.height})`
    }
    const origin = { transform: shape(bar), opacity: 0 }
    const destination = { transform: 'none', opacity: 1 }
    const from = current ? { transform: shape(current), opacity } : present ? origin : destination
    sampleMotion()
    const animation = dock.animate([from, present ? destination : origin], {
      duration: level === 'full' ? 360 : 100, easing: 'cubic-bezier(0.2,0,0,1)', fill: 'both'
    })
    motion.current = animation
    animation.onfinish = () => {
      if (present) animation.cancel()
      finish()
    }
    return () => {
      live = false
      animation.onfinish = null
    }
  }, [level, present, remove, toolbar])

  return (
    <div
      ref={ref}
      inert={!present}
      data-msm-inset=""
      data-msm-dock=""
      data-msm-motion="gallery"
      className="fixed z-40 flex origin-top-left items-center gap-2"
      style={{
        bottom: 44,
        left: 'calc(50vw + var(--msm-local-inset, 0px) * 0.5)',
        translate: '-50%',
        maxWidth: 'calc(100vw - var(--msm-local-inset, 0px) - 36px)'
      }}
    >
      {children}
    </div>
  )
}
