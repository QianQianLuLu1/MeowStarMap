import { useEffect, useRef } from 'react'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { photoUrl } from '@shared/media/media-url'
import { invoke } from '@shared/plugin-sdk'
import { DialogPortal } from './DialogPortal'

interface SlideshowProps {
  file: MediaFileDto
  hasNext: boolean
  onNext(): void
  onExit(): void
}

/** 全屏幻灯片：无 UI、无鼠标指针，自动切换；ESC/空格退出 */
export function Slideshow({ file, hasNext, onNext, onExit }: SlideshowProps) {
  // 父组件每渲染都会新建回调引用；经 ref 中转避免 effect 反复重跑——
  // 全屏状态机的 entered 标志随 effect 重跑被重置后，切图 800ms 内的 ESC 退出广播会被忽略
  const onNextRef = useRef(onNext)
  onNextRef.current = onNext
  const onExitRef = useRef(onExit)
  onExitRef.current = onExit

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' || event.key === ' ') {
        event.preventDefault()
        onExitRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    if (!hasNext) return
    const timer = window.setTimeout(() => onNextRef.current(), 3000)
    return () => window.clearTimeout(timer)
  }, [file.id, hasNext])

  // 原生全屏：进入/退出由主进程控制；ESC 在主进程拦截并广播，渲染层同步结束播放。
  // StrictMode 会 mount→cleanup→mount，清理阶段不能退出全屏，否则会闪一下就结束。
  useEffect(() => {
    const startedAt = Date.now()
    let entered = false
    void invoke('window:set-fullscreen', { fullscreen: true }).catch(() => {})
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
  }, [])

  return (
    <DialogPortal>
      <div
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
        <img
          key={file.id}
          src={photoUrl(file.filePath)}
          alt={file.fileName}
          draggable={false}
          className="max-h-full max-w-full object-contain"
        />
      </div>
    </DialogPortal>
  )
}
