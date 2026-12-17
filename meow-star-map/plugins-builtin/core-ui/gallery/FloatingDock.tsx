// @core-change: 共用一个悬浮容器，切换多选时保留位置与键盘焦点。
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { usePresence } from 'motion/react'
import { ImmersiveGlass } from '@shared/plugin-ui/immersive-glass'
import { motionMs, sampleMotion, useMotionSettings } from '../motion'

/** 内容按自然宽度展开，空间不足时仅滚动当前分组，另一侧的切换入口始终可达。 */
export function DockSection({ active, onOpen, label, icon, children }: {
  active: boolean
  onOpen(): void
  label: string
  icon: ReactNode
  children: ReactNode
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const wasActive = useRef(active)
  useLayoutEffect(() => {
    if (active && !wasActive.current) {
      const node = viewport.current
      if (node) {
        node.scrollLeft = 0
        node.querySelector<HTMLElement>('button:enabled')?.focus({ preventScroll: true })
      }
    }
    wasActive.current = active
  }, [active])

  return (
    <ImmersiveGlass
      data-msm-motion="gallery"
      className="msm-dock-section relative h-12 overflow-hidden rounded-full"
      style={{ width: active ? 'max-content' : 48 }}
    >
      <div
        ref={viewport}
        data-msm-motion="gallery"
        data-msm-dock-scroll=""
        inert={!active}
        className={`overflow-x-auto overflow-y-hidden transition-opacity duration-[var(--msm-quick)] ${active ? 'opacity-100' : 'opacity-0'}`}
      >
        <div className="flex h-12 w-max items-center px-1.5">{children}</div>
      </div>
      <button
        type="button"
        title={label}
        data-msm-motion="gallery"
        inert={active}
        onClick={onOpen}
        className={`absolute inset-0 flex items-center justify-center rounded-full text-ink-2 transition-opacity duration-[var(--msm-quick)] hover:text-ink ${
          active ? 'pointer-events-none opacity-0' : 'opacity-100'
        }`}
      >
        {icon}
      </button>
    </ImmersiveGlass>
  )
}

/** 同一个胶囊在工具栏和悬浮位置之间变形。反向时继承已经呈现的矩形。 */
export function FloatingDock({ toolbar, selecting, children }: {
  toolbar: RefObject<HTMLDivElement | null>
  selecting: boolean
  children: ReactNode
}) {
  const [present, remove] = usePresence()
  const group = selecting ? 'overlays' : 'gallery'
  const level = useMotionSettings().level(group)
  const ref = useRef<HTMLDivElement>(null)
  const motion = useRef<Animation | null>(null)
  const last = useRef<{ selecting: boolean; present: boolean } | null>(null)
  useLayoutEffect(() => () => motion.current?.cancel(), [])

  useLayoutEffect(() => {
    const dock = ref.current
    if (!dock) return
    const prior = last.current
    const swap = prior && prior.selecting !== selecting
    last.current = { selecting, present }
    if ((swap || (selecting && !present)) &&
        (document.activeElement === document.body || dock.contains(document.activeElement))) {
      const target = present ? dock : toolbar.current
      const trigger = target
        ? [...target.querySelectorAll<HTMLElement>('[data-msm-select-trigger]')]
            .find(node => !node.closest('[inert]'))
        : undefined
      trigger?.focus({ preventScroll: true })
      if (present) trigger?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    let live = true
    const finish = () => {
      if (live && !present) remove?.()
    }
    const previous = motion.current
    const running = previous?.playState === 'running'
    const current = running ? dock.getBoundingClientRect() : null
    const opacity = running ? Number(getComputedStyle(dock).opacity) : 1
    previous?.cancel()
    if (level === 'off' || (prior?.present === present && !swap)) {
      motion.current = null
      queueMicrotask(finish)
      return () => { live = false }
    }
    const end = dock.getBoundingClientRect()
    const bar = !selecting && !swap ? toolbar.current?.getBoundingClientRect() : null
    const shape = (rect: DOMRect | null | undefined) => {
      if (!end.width || !end.height || !rect?.width || !rect.height || level !== 'full') return 'none'
      const top = Math.max(-rect.height, Math.min(innerHeight, rect.top))
      return `translate(${rect.left - end.left}px, ${top - end.top}px) scale(${rect.width / end.width}, ${rect.height / end.height})`
    }
    const local = level === 'full' ? 'translate(1.5%, 6px) scale(.97)' : 'none'
    const origin = { transform: bar ? shape(bar) : local, opacity: swap ? .65 : 0 }
    const destination = { transform: 'none', opacity: 1 }
    const from = current ? { transform: shape(current), opacity } : present ? origin : destination
    if (level === 'full') sampleMotion()
    const duration = swap ? motionMs.switch : selecting ? (present ? motionMs.panel : motionMs.exit) : 360
    const animation = dock.animate([from, present ? destination : origin], {
      duration: level === 'full' ? duration : 100, easing: 'cubic-bezier(0.2,0,0,1)', fill: 'both'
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
  }, [level, present, remove, selecting, toolbar])

  return (
    <div
      ref={ref}
      inert={!present}
      data-msm-inset=""
      data-msm-dock=""
      data-msm-motion={group}
      onWheel={event => {
        if (event.ctrlKey || event.shiftKey || event.deltaX || !(event.target instanceof Element)) return
        const viewport = event.target.closest<HTMLElement>('[data-msm-dock-scroll]')
        if (!viewport || viewport.scrollWidth <= viewport.clientWidth) return
        viewport.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1)
      }}
      className={`fixed flex origin-top-left items-center gap-2 ${selecting ? 'z-50' : 'z-40'}`}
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
