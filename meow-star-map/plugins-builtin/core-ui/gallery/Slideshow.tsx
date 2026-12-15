import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { useIsPresent } from 'motion/react'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { invoke } from '@shared/plugin-sdk'
import { motionMs, sampleMotion, useMotionSettings } from '../motion'
import { DialogLayer, DialogPortal } from './DialogPortal'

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

/** 同一画面只有一个前景。快速切换从正在呈现的透明度续播，避免每次输入都闪回黑底。 */
export function useMediaFade<T extends HTMLImageElement | HTMLVideoElement = HTMLImageElement>(source?: string) {
  const ref = useRef<T>(null)
  const level = useMotionSettings().level('gallery')
  const running = useRef<Animation | null>(null)
  const opacity = useRef(0)
  useLayoutEffect(() => {
    const progress = running.current?.effect?.getComputedTiming().progress
    opacity.current = progress != null && progress < 1
      ? opacity.current + (1 - opacity.current) * progress : 0
    running.current?.cancel()
    running.current = null
    if (!source || !ref.current || level === 'off') return
    if (level === 'full') sampleMotion()
    running.current = ref.current.animate(
      [{ opacity: opacity.current }, { opacity: 1 }],
      { duration: level === 'full' ? motionMs.load : 100, easing: 'ease-out' }
    )
  }, [level, source])
  useLayoutEffect(() => () => running.current?.cancel(), [])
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
  const image = useMediaFade(frame?.source)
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
          <img
            key={frame.source}
            ref={image}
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
