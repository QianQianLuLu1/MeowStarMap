// @core-change: 切图时保留上一张已解码画面，停止播放或更改偏好时立即清理。
import { useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentPropsWithRef } from 'react'
import { useIsPresent } from 'motion/react'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { invoke } from '@shared/plugin-sdk'
import { motionMs, sampleMotion, useMotionSettings } from '../motion'
import { DialogLayer, DialogPortal } from './DialogPortal'
import { dominantPhoto, photoFadeInEnd, photoFadeOutStart } from './gallery-motion'

interface PhotoFrame {
  source: string
  width: number
  height: number
}

/** 只替换已经解码的画面，快速切换时上一次请求的回调不能覆盖新图。 */
export function useDecodedPhoto(source: string | undefined, active: boolean) {
  const [frame, setFrame] = useState<PhotoFrame>()
  const [failed, setFailed] = useState<string>()
  const isCurrent = useEffectEvent((value: string) => frame?.source === value)
  useLayoutEffect(() => {
    if (!active) return
    setFailed(undefined)
    if (!source) {
      setFrame(undefined)
      return
    }
    if (isCurrent(source)) return
    const image = new Image()
    image.decoding = 'async'
    image.src = source
    let cancelled = false
    void image.decode().then(() => {
      if (cancelled) return
      setFrame({ source, width: image.naturalWidth, height: image.naturalHeight })
    }).catch(() => {
      if (cancelled) return
      setFrame(undefined)
      setFailed(source)
    })
    return () => {
      cancelled = true
      if (!image.complete) image.removeAttribute('src')
    }
  }, [active, source])
  return { frame, failed: !!source && failed === source }
}

type PhotoProps = ComponentPropsWithRef<'img'> & { src: string; active?: boolean }
type Still = Pick<PhotoProps, 'src' | 'className' | 'style'>

/** 画面最多保留两层。反向时只交换交互目标，沿原时间轴倒放，避免被取消的图片突然全亮。 */
export function TransitionPhoto({ active = true, ref, ...image }: PhotoProps) {
  const level = useMotionSettings().level('gallery')
  const present = useIsPresent()
  const enabled = active && present && level !== 'off'
  const last = useRef<Still | null>(null)
  const back = useRef<HTMLImageElement>(null)
  const front = useRef<HTMLImageElement>(null)
  const animations = useRef<Animation[]>([])
  const [pair, setPair] = useState<{ from: Still; to: Still; level: typeof level } | null>(null)
  const { src, className, style } = image
  const blend = enabled && pair?.level === level && (pair.from.src === src || pair.to.src === src)
  const reversed = blend && pair.from.src === src
  useImperativeHandle(ref, () => (reversed ? back : front).current!, [reversed, src, blend])

  useLayoutEffect(() => {
    const prior = last.current
    const current = { src, className, style }
    last.current = enabled ? current : null
    if (!enabled || (pair && pair.level !== level)) {
      setPair(null)
      return
    }
    if (!prior || prior.src === src) return
    if (blend) {
      for (const animation of animations.current) animation.updatePlaybackRate(reversed ? -1 : 1)
      return
    }
    if (level === 'full') sampleMotion()
    // 连续换图时，按两层当前实际不透明度保留仍在主导画面的那一张，不堆积中间帧。
    const progress = animations.current[1]?.effect?.getComputedTiming().progress ?? 1
    const dominant = pair && dominantPhoto(progress, pair.from, pair.to)
    const base = dominant && dominant.src !== prior.src ? dominant : prior
    setPair({ from: base, to: current, level })
  }, [src, className, style, enabled, level, pair, blend, reversed])

  useLayoutEffect(() => {
    if (!pair || !back.current || !front.current) return
    const options = { duration: pair.level === 'full' ? motionMs.load : 100, fill: 'both' as const }
    const outgoing = back.current.animate([
      { opacity: 1 }, { opacity: 1, offset: photoFadeOutStart }, { opacity: 0 }
    ], options)
    const incoming = front.current.animate([
      { opacity: 0 }, { opacity: 1, offset: photoFadeInEnd }, { opacity: 1 }
    ], options)
    animations.current = [outgoing, incoming]
    incoming.onfinish = () => setPair(null)
    return () => {
      incoming.onfinish = null
      outgoing.cancel()
      incoming.cancel()
      animations.current = []
    }
  }, [pair])

  const still = (photo: Still) => ({
    ...photo, alt: '', 'aria-hidden': true, draggable: false,
    style: { ...photo.style, position: 'absolute', pointerEvents: 'none', transition: 'none' } as const
  })
  return (
    <>
      {blend && <img key={pair.from.src} ref={back} {...(reversed ? image : still(pair.from))} />}
      <img key={reversed ? pair.to.src : src} ref={front} {...(reversed ? still(pair.to) : image)} />
    </>
  )
}

export function useVideoFade(source?: string) {
  const ref = useRef<HTMLVideoElement>(null)
  const level = useMotionSettings().level('gallery')
  const previous = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    const changed = previous.current !== source
    previous.current = source
    if (!changed || !source || !ref.current || level === 'off') return
    if (level === 'full') sampleMotion()
    const animation = ref.current.animate(
      [{ opacity: 0 }, { opacity: 1 }],
      { duration: level === 'full' ? motionMs.load : 100, easing: 'ease-out' }
    )
    return () => animation.cancel()
  }, [level, source])
  return ref
}

interface SlideshowProps {
  file: MediaFileDto
  frame?: PhotoFrame
  failed: boolean
  hasNext: boolean
  onNext(): void
  onExit(): void
}

/** 全屏幻灯片：无 UI、无鼠标指针，自动切换；ESC/空格退出 */
export function Slideshow({ file, frame, failed, hasNext, onNext, onExit }: SlideshowProps) {
  const present = useIsPresent()
  const fullscreenRequested = useRef(false)
  // 父组件每渲染都会新建回调引用；经 ref 中转避免 effect 反复重跑——
  // 全屏状态机的 entered 标志随 effect 重跑被重置后，切图 800ms 内的 ESC 退出广播会被忽略
  const onNextRef = useRef(onNext)
  onNextRef.current = onNext
  const onExitRef = useRef(onExit)
  onExitRef.current = onExit

  useEffect(() => {
    if (!present || !hasNext) return
    const timer = window.setTimeout(() => onNextRef.current(), 3000)
    return () => window.clearTimeout(timer)
  }, [file.id, hasNext, present])

  // 原生全屏：进入/退出由主进程控制；ESC 在主进程拦截并广播，渲染层同步结束播放。
  // StrictMode 会 mount→cleanup→mount，清理阶段不能退出全屏，否则会闪一下就结束。
  useEffect(() => {
    if (!present) {
      fullscreenRequested.current = false
      return
    }
    const startedAt = Date.now()
    let entered = false
    if (!fullscreenRequested.current) {
      fullscreenRequested.current = true
      void invoke('window:set-fullscreen', { fullscreen: true }).catch(() => {})
    }
    const bridge = typeof window === 'undefined' ? undefined : window.msm
    const off = bridge?.on('window:fullscreen', (payload) => {
      const fullscreen = (payload as { fullscreen?: boolean } | null)?.fullscreen
      if (fullscreen) {
        entered = true
        return
      }
      if (entered || Date.now() - startedAt > 800) onExitRef.current()
    })
    return () => off?.()
  }, [present])

  return (
    <DialogPortal>
      <DialogLayer
        aria-label="幻灯片播放"
        onDismiss={onExit}
        onDialogKey={(event) => {
          if (event.key !== ' ') return
          event.preventDefault()
          event.stopPropagation()
          onExit()
        }}
        className="app-no-drag"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 90,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#000',
          cursor: 'none'
        }}
      >
        {frame && (
          <TransitionPhoto
            src={frame.source}
            alt={file.fileName}
            draggable={false}
            className="max-h-full max-w-full object-contain"
          />
        )}
        {failed && <p role="alert" className="text-sm text-white">无法加载媒体</p>}
      </DialogLayer>
    </DialogPortal>
  )
}
