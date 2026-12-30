// @core-change: 手动切图按剩余距离计时，避免连点时等待完整的自动轮播过渡。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { sampleMotion, useMotionSettings } from '@plugins/core-ui/motion'
import { useDecodedPhoto } from './Slideshow'
import { GlassTag } from './GlassControls'
import { isHeroAtTop } from './gallery-scroll'
import { IconChevronDown, IconPause, IconPlay } from '@shared/plugin-ui/icons'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { invoke } from '@shared/plugin-sdk'
import { photoUrl, thumbnailUrl } from '@shared/media/media-url'
import hero01 from '../assets/hero/hero-01.jpg'
import hero02 from '../assets/hero/hero-02.jpg'
import hero03 from '../assets/hero/hero-03.jpg'
import hero04 from '../assets/hero/hero-04.jpg'
import hero05 from '../assets/hero/hero-05.jpg'
import hero06 from '../assets/hero/hero-06.jpg'

interface Slide {
  key: string
  kind: 'image' | 'video'
  src: string
  poster: string
}

/** 首次启动/图库为空时的固定画面（随包内置） */
const ARTWORK: Slide[] = [hero01, hero02, hero03, hero04, hero05, hero06].map(
  (src, index) => ({ key: `art-${index + 1}`, kind: 'image', src, poster: src })
)

const MAX_SLIDES = 8
const SLIDE_INTERVAL_MS = 8000
export function heroDuration(manual: boolean, distance: number) {
  return manual ? Math.min(480, Math.max(160, 420 * Math.sqrt(Math.abs(distance)))) : 3000
}

interface SlideTrack {
  slides: Slide[]
  start: number
  end: number
  manual?: boolean
}

const stationary = (slide: Slide): SlideTrack => ({ slides: [slide], start: 0, end: 0 })

// 轨道以一屏为单位。中途换向保留正在显示的两块画面，尚未进入视口的旧目标直接释放。
export function retargetHero(track: SlideTrack, progress: number, next: Slide, direction: 1 | -1 = 1): SlideTrack {
  const position = track.start + (track.end - track.start) * progress
  const first = Math.floor(position)
  const slides = track.slides.slice(first, Math.ceil(position) + 1)
  let end = slides.findIndex(slide => slide.key === next.key)
  if (end < 0 && direction === -1) {
    return { slides: [next, ...slides], start: position - first + 1, end: 0 }
  }
  if (end < 0) end = slides.length
  slides[end] = next
  const start = position - first
  return end === start ? stationary(next) : { slides, start, end }
}

/** 平均亮度低于该阈值按深色背景处理，文字/控件翻成浅色 */
const DARK_TONE = 0.55

const TONE_KEYS = ['top', 'bar', 'side', 'dots'] as const
type ToneKey = typeof TONE_KEYS[number]
type ToneBox = { x0: number; y0: number; x1: number; y1: number }

/** 需要保证对比度的区域：沉浸态关闭键、顶栏条、侧边栏列、轮播圆点 */
function toneBoxes(): Record<ToneKey, ToneBox> {
  const vw = window.innerWidth
  const vh = window.innerHeight
  return {
    top: { x0: vw - 104, y0: 6, x1: vw - 24, y1: 54 },
    bar: { x0: 0, y0: 0, x1: vw, y1: 48 },
    side: { x0: 12, y0: 52, x1: 240, y1: Math.min(vh - 120, 700) },
    dots: { x0: vw - 244, y0: vh - 104, x1: vw - 20, y1: vh - 56 }
  }
}

/** object-cover 下把视口矩形映射回原图区域，采样平均亮度 */
function regionLuminance(img: HTMLImageElement, box: ToneBox): number | null {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const scale = Math.max(vw / img.naturalWidth, vh / img.naturalHeight)
  const ox = (vw - img.naturalWidth * scale) / 2
  const oy = (vh - img.naturalHeight * scale) / 2
  const sx = Math.max(0, (box.x0 - ox) / scale)
  const sy = Math.max(0, (box.y0 - oy) / scale)
  const sw = Math.min(img.naturalWidth - sx, (box.x1 - box.x0) / scale)
  const sh = Math.min(img.naturalHeight - sy, (box.y1 - box.y0) / scale)
  if (sw <= 1 || sh <= 1) return null
  const canvas = document.createElement('canvas')
  canvas.width = 16
  canvas.height = 12
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height)
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  let sum = 0
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i] ?? 0
    const g = data[i + 1] ?? 0
    const b = data[i + 2] ?? 0
    sum += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  }
  return sum / (data.length / 4)
}

export function HeroCarousel({ files, scrollRef, source = 'default', customIds = [] }: {
  files: MediaFileDto[]
  scrollRef: RefObject<HTMLDivElement | null>
  source?: 'default' | 'random' | 'custom'
  customIds?: number[]
}) {
  const [customFiles, setCustomFiles] = useState<MediaFileDto[]>([])
  const customKey = customIds.join(',')

  useEffect(() => {
    if (source !== 'custom' || customIds.length === 0) {
      setCustomFiles([])
      return
    }
    let cancelled = false
    Promise.all(customIds.map((id) => invoke('media:get', { id }).catch(() => null)))
      .then((rows) => {
        if (cancelled) return
        setCustomFiles(rows.filter((row): row is MediaFileDto => Boolean(row && !row.isMissing)))
      })
      .catch(() => {
        if (!cancelled) setCustomFiles([])
      })
    return () => {
      cancelled = true
    }
    // customKey 代表同一组 id，避免数组引用变化引起重复请求
  }, [source, customKey])

  const slides = useMemo<Slide[]>(() => {
    const toSlide = (file: MediaFileDto): Slide => ({
      key: `media-${file.id}`,
      kind: file.fileType === 'video' ? 'video' : 'image',
      src: photoUrl(file.filePath),
      poster: thumbnailUrl(file.filePath, 'high')
    })
    if (source === 'custom' && customFiles.length > 0) {
      return customFiles.slice(0, MAX_SLIDES).map(toSlide)
    }
    const usableAll = files.filter((file) => !file.isMissing)
    if (source === 'random' && usableAll.length > 0) {
      const pool = usableAll.slice(0, 200)
      for (let index = pool.length - 1; index > 0; index--) {
        const swap = Math.floor(Math.random() * (index + 1))
        ;[pool[index], pool[swap]] = [pool[swap]!, pool[index]!]
      }
      return pool.slice(0, MAX_SLIDES).map(toSlide)
    }
    const favorites: MediaFileDto[] = []
    const others: MediaFileDto[] = []
    for (const file of usableAll) {
      if (file.isFavorite) favorites.push(file)
      else if (others.length < MAX_SLIDES) others.push(file)
      if (favorites.length === MAX_SLIDES) break
    }
    const usable = [...favorites, ...others].slice(0, MAX_SLIDES)
    if (usable.length === 0) return ARTWORK
    return usable.map(toSlide)
  }, [files, source, customFiles])

  const full = useMotionSettings().level('gallery') === 'full'
  const [paused, setPaused] = useState(false)
  const [visible, setVisible] = useState(!document.hidden)
  const [atTop, setAtTop] = useState(() => isHeroAtTop(scrollRef.current?.scrollTop ?? 0))
  const playing = full && !paused && visible
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [request, goTo] = useState({ index: 0, manual: false })
  const index = request.index < slides.length ? request.index : 0
  const target = slides[index]!
  const targetSource = target.kind === 'image' ? target.src : target.poster
  const { frame, failed } = useDecodedPhoto(targetSource, visible)
  const [track, setTrack] = useState(() => stationary(target))
  const rail = useRef<HTMLDivElement>(null)
  const runner = useRef<Animation | null>(null)
  const activeSlide = track.slides[track.end]!
  const canSlide = full && visible
  const tonesRef = useRef<Record<ToneKey, 'light' | 'dark'>>({
    top: 'light',
    bar: 'light',
    side: 'light',
    dots: 'light'
  })
  const heroProgressRef = useRef(0)
  const appliedRef = useRef<Record<string, string | boolean>>({})

  /** 滚入画廊后壳层下不再是照片，文字对比度回到浅色背景方案，保留玻璃折射。 */
  const applyTones = useCallback((): void => {
    const muted = heroProgressRef.current > 0.55
    const applied = appliedRef.current
    if (applied.__muted !== muted) {
      applied.__muted = muted
      document.documentElement.dataset.heroToneMuted = String(muted)
    }
    // 只在结果变化时写 DOM：滚动逐帧写 dataset 会不停触发全文档样式重算
    TONE_KEYS.forEach((key) => {
      const next = muted ? 'light' : tonesRef.current[key]
      if (applied[key] === next) return
      applied[key] = next
      const name = `heroTone${key.charAt(0).toUpperCase()}${key.slice(1)}`
      document.documentElement.dataset[name] = next
    })
  }, [])

  // 离开首页与画廊的共用滚动面时复位亮度标记。
  useEffect(() => {
    return () => {
      appliedRef.current = {}
      const root = document.documentElement
      root.dataset.heroToneMuted = 'true'
      TONE_KEYS.forEach((key) => {
        const name = `heroTone${key.charAt(0).toUpperCase()}${key.slice(1)}`
        root.dataset[name] = 'light'
      })
    }
  }, [])

  // 滚动进度：越过首屏后壳层下不再是照片，tone 统一复位为浅色
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    let raf = 0
    let inView: boolean | undefined
    const update = (): void => {
      raf = 0
      const next = !document.hidden && scroller.scrollTop < scroller.clientHeight
      if (inView !== next) {
        inView = next
        setVisible(next)
      }
      const nextAtTop = isHeroAtTop(scroller.scrollTop)
      setAtTop((prev) => (prev === nextAtTop ? prev : nextAtTop))
      const range = Math.max(1, scroller.clientHeight * 0.62)
      heroProgressRef.current = Math.min(1, Math.max(0, scroller.scrollTop / range))
      applyTones()
    }
    const onScroll = (): void => {
      if (raf) return
      raf = window.requestAnimationFrame(update)
    }
    const onVisibilityChange = (): void => {
      if (raf) window.cancelAnimationFrame(raf)
      update()
    }
    update()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('resize', onScroll)
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('resize', onScroll)
      scroller.removeEventListener('scroll', onScroll)
      if (raf) window.cancelAnimationFrame(raf)
    }
  }, [scrollRef, applyTones])

  useEffect(() => {
    goTo({ index: 0, manual: false })
  }, [slides.length])

  useLayoutEffect(() => {
    if (frame?.source !== targetSource && !failed) return
    const next = failed && target.kind === 'image' ? ARTWORK[0]! : target
    if (activeSlide.key === next.key && activeSlide.src === next.src) return
    const progress = runner.current?.effect?.getComputedTiming().progress ?? 1
    const backwards = request.manual && index < slides.findIndex(slide => slide.key === activeSlide.key)
    setTrack(canSlide ? {
      ...retargetHero(track, progress, next, backwards ? -1 : 1), manual: request.manual
    } : stationary(next))
  }, [target, targetSource, frame, failed, canSlide, track, activeSlide, request.manual, index, slides])

  useLayoutEffect(() => {
    const node = rail.current
    if (!node || track.slides.length === 1) return
    if (!canSlide) {
      setTrack(stationary(activeSlide))
      return
    }
    sampleMotion()
    const animation = node.animate(
      [track.start, track.end].map(x => ({ transform: `translate3d(${-x * 100}%, 0, 0)` })),
      {
        duration: heroDuration(!!track.manual, track.end - track.start),
        easing: track.manual ? 'cubic-bezier(.22,.64,.25,1)' : 'cubic-bezier(.42,0,.18,1)',
        fill: 'both'
      }
    )
    runner.current = animation
    animation.onfinish = () => {
      setTrack(current => current === track ? stationary(activeSlide) : current)
    }
    return () => {
      animation.onfinish = null
      animation.cancel()
      runner.current = null
    }
  }, [track, canSlide, activeSlide])

  useLayoutEffect(() => {
    const video = videoRef.current
    if (!playing || !video) return
    void video.play().catch(() => {})
    return () => video.pause()
  }, [playing, activeSlide.key, activeSlide.src])

  useEffect(() => {
    if (!playing || slides.length < 2) return
    const timer = window.setTimeout(() => goTo({ index: (index + 1) % slides.length, manual: false }), SLIDE_INTERVAL_MS)
    return () => window.clearTimeout(timer)
  }, [playing, index, slides.length, goTo])

  const next = slides[(index + 1) % slides.length]
  const preload = playing && slides.length > 1 && next?.kind === 'image' ? next.src : null
  useEffect(() => {
    if (!preload) return
    const image = new Image()
    image.decoding = 'async'
    image.src = preload
    return () => { if (!image.complete) image.removeAttribute('src') }
  }, [preload])

  // 对比度自适应：逐区域采样底图亮度，写 html[data-hero-tone-*]
  const toneSource = activeSlide.kind === 'image' ? activeSlide.src : activeSlide.poster
  useEffect(() => {
    if (!visible || !toneSource) return
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = (): void => {
      const boxes = toneBoxes()
      TONE_KEYS.forEach((key) => {
        const box = boxes[key]
        if (!box) return
        let lum: number | null = null
        try {
          lum = regionLuminance(image, box)
        } catch {
          lum = null
        }
        tonesRef.current[key] = lum !== null && lum < DARK_TONE ? 'dark' : 'light'
      })
      applyTones()
    }
    image.src = toneSource
    return () => {
      image.onload = null
      if (!image.complete) image.removeAttribute('src')
    }
  }, [visible, toneSource, applyTones])

  return (
    <section className="relative h-full w-full overflow-hidden">
      {/* 全屏底图：原图铺满，由蒙层过渡到画布，不做模糊 */}
      <div ref={rail} className="pointer-events-none absolute inset-0" aria-hidden="true">
        {track.slides.map((slide, slot) => {
          const active = slide === activeSlide
          return (
            <div
              key={slide.key}
              data-msm-motion="gallery"
              className="absolute inset-0 overflow-hidden"
              style={{ left: `${slot * 100}%`, width: '100%' }}
            >
              {slide.kind === 'video' && full ? (
                <video
                  src={slide.src}
                  poster={slide.poster}
                  ref={active ? videoRef : undefined}
                  muted
                  loop
                  playsInline
                  preload="metadata"
                  className="msm-hero-slide h-full w-full object-cover"
                />
              ) : (
                <img
                  src={slide.kind === 'video' ? slide.poster : slide.src}
                  alt=""
                  decoding="async"
                  style={{ animationPlayState: playing ? 'running' : 'paused' }}
                  className={`msm-hero-slide h-full w-full object-cover ${
                    full && slide.kind === 'image' ? 'msm-kenburns' : ''
                  }`}
                />
              )}
            </div>
          )
        })}
      </div>
      {/* 渐变固定在窗体底部，不参与图片的位移/推进 */}
      <div className="pointer-events-none absolute inset-0 z-[1] bg-gradient-to-b from-transparent via-transparent to-canvas" />

      {/* 首屏无壳层、无滚动条：底部常驻提示告诉用户可下滑进入画廊 */}
      <div
        data-msm-motion="gallery"
        aria-hidden={!atTop}
        className={`pointer-events-none absolute inset-x-0 bottom-10 z-[2] flex justify-center transition-opacity duration-[var(--msm-switch)] ease-[var(--msm-ease)] ${
          atTop ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <GlassTag
          radius={15}
          role="note"
          className="inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs text-ink"
        >
          下滑进入画廊
          <span
            data-msm-motion="gallery"
            className="msm-hero-hint-arrow inline-flex"
            style={{ animationPlayState: atTop ? undefined : 'paused' }}
          >
            <IconChevronDown size={14} />
          </span>
        </GlassTag>
      </div>

      <div data-msm-inset="" className="relative z-[2] flex h-full flex-col justify-end pb-10 pl-[calc(var(--msm-local-inset,0px)+3rem)] pr-12 lg:pl-[calc(var(--msm-local-inset,0px)+4rem)] lg:pr-16">
        <div className="flex items-end justify-end">
          <GlassTag radius={16} className="msm-hero-controls flex shrink-0 items-center rounded-full px-2 py-1"
            data-playing={playing && slides.length > 1 ? '' : undefined}>
            <button
              type="button"
              title={paused ? '恢复轮播' : '暂停轮播'}
              disabled={!full}
              className="mr-1 flex h-6 w-6 items-center justify-center rounded-full text-ink hover:bg-hover disabled:hidden"
              onClick={() => setPaused((value) => !value)}
            >
              {paused ? <IconPlay size={12} /> : <IconPause size={12} />}
            </button>
            {slides.map((slide, position) => (
              <button
                key={slide.key}
                type="button"
                title={`第 ${position + 1} 张`}
                onClick={() => goTo({ index: position, manual: true })}
                aria-current={position === index ? 'true' : undefined}
                className="flex h-6 w-5 items-center justify-center rounded-full"
              >
                <span
                  data-on={position === index}
                  data-msm-motion="gallery"
                  style={{ animationDuration: SLIDE_INTERVAL_MS + 'ms' }}
                  className={`msm-hero-dot h-1.5 w-4 rounded-full transition-[transform,opacity] duration-[var(--msm-switch)] ease-[var(--msm-ease)] ${
                    position === index ? 'scale-x-100' : 'scale-x-[.375]'
                  }`}
                />
              </button>
            ))}
          </GlassTag>
        </div>
      </div>
    </section>
  )
}
