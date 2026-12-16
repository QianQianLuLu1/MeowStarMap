// @core-change: 从可见缩略图展开详情，快速返回时从当前画面接续收起。
import { useLayoutEffect, useRef, type RefObject } from 'react'
import { motionMs, sampleMotion } from '../motion'
import { photoOrigin } from './gallery-motion'

interface PhotoOriginOptions {
  gallery?: RefObject<HTMLElement | null>
  image: RefObject<HTMLImageElement | null>
  id: number
  present: boolean
  enabled: boolean
  ready: boolean
  width: number
  height: number
  inset: number
}

/** 只连接内置视图的可见缩略图。切片、旋转、迟到的解码都不重新播放打开动画。 */
export function usePhotoOrigin({ gallery, image, id, present, enabled, ready, width, height, inset }: PhotoOriginOptions) {
  const initial = useRef({ id, at: performance.now(), entered: false })
  const previous = useRef(present)
  const flight = useRef<Animation | null>(null)

  useLayoutEffect(() => () => flight.current?.cancel(), [])

  useLayoutEffect(() => {
    const changed = previous.current !== present
    previous.current = present
    const opening = initial.current
    if (opening.id !== id || !enabled) opening.entered = true
    const node = image.current
    const stage = node?.parentElement
    const current = flight.current
    const flying = current?.playState === 'running' && current.effect instanceof KeyframeEffect &&
      current.effect.target === node
    // 详情栏可能还在改变主图的适配尺寸。收起时一并接续 CSS 过渡的当前位置。
    const live = node && enabled && ready && (flying || (changed && !present)) ? getComputedStyle(node) : null
    const interrupted = live && {
      transform: live.transform,
      clipPath: live.clipPath === 'none' ? 'inset(0% 0% round 0px)' : live.clipPath,
      opacity: live.opacity
    }
    current?.cancel()
    flight.current = null
    if (!enabled || !ready || !stage || !node || !gallery?.current || !width || !height) return
    if (present && !changed && !flying && (opening.entered || performance.now() - opening.at > motionMs.load)) return
    if (!present && !changed) return
    opening.entered = true
    const thumbnail = gallery.current.querySelector<HTMLImageElement>(
      `[data-gallery-id="${id}"] img[data-msm-thumbnail][data-ready]`
    )
    if (!thumbnail || !thumbnail.naturalWidth || thumbnail.closest('[inert], [data-msm-extension]')) return
    const frame = thumbnail.closest<HTMLElement>('button, [data-gallery-photo]')
    const scroll = frame?.closest('[data-gallery-scroll]')
    if (!frame || !scroll) return
    const tile = frame.getBoundingClientRect()
    const bounds = scroll.getBoundingClientRect()
    if (tile.bottom <= bounds.top || tile.top >= bounds.bottom) return
    const origin = photoOrigin(tile, stage.getBoundingClientRect(), node.offsetWidth, node.offsetHeight)
    if (!origin) return
    const { x, y, scale, cropX, cropY } = origin
    const radius = parseFloat(getComputedStyle(frame).borderTopLeftRadius) || 6
    // 外层已经淡入，衔接过程中保留照片本身的不透明度，避免二次叠化。
    const small = {
      opacity: 1,
      transform: `translate(${x}px, ${y}px) scale(${scale})`,
      clipPath: `inset(${cropY}% ${cropX}% round ${radius / scale}px)`
    }
    const large = { opacity: 1, transform: node.style.transform, clipPath: 'inset(0% 0% round 0px)' }
    sampleMotion()
    flight.current = node.animate(
      present ? [interrupted ?? small, large] : [interrupted ?? large, small],
      {
        id: 'msm-photo-origin',
        duration: present ? (flying ? motionMs.panel : motionMs.panel + 40) : motionMs.exit,
        easing: present ? 'cubic-bezier(.26,.44,.22,1)' : 'cubic-bezier(.3,0,.45,1)',
        fill: present ? 'none' : 'forwards'
      }
    )
  }, [gallery, image, id, present, enabled, ready, width, height, inset])
}
