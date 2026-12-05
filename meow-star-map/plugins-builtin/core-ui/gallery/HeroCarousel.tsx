import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { MediaFileDto } from '@shared/contracts/domains/media'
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
/** 平均亮度低于该阈值按深色背景处理，文字/控件翻成浅色 */
const DARK_TONE = 0.55

type ToneKey = 'top' | 'bar' | 'side' | 'dots'
type ToneBox = { x0: number; y0: number; x1: number; y1: number }

/** 需要保证对比度的区域：沉浸态关闭键、顶栏条、侧边栏列、轮播圆点 */
function toneBoxes(): Record<ToneKey, ToneBox> {
  const vw = window.innerWidth
  const vh = window.innerHeight
  return {
    top: { x0: vw - 104, y0: 6, x1: vw - 24, y1: 54 },
    bar: { x0: 0, y0: 0, x1: vw, y1: 48 },
    side: { x0: 12, y0: 52, x1: 240, y1: Math.min(vh - 120, 700) },
    dots: { x0: vw - 176, y0: vh - 104, x1: vw - 20, y1: vh - 56 }
  }
}

const TONE_KEYS = Object.keys(toneBoxes()) as ToneKey[]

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

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = (): void => setReduced(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])
  return reduced
}

/** 先铺缩略图，再在 4K 原图解码完成后淡入，避免首帧空白与卡顿 */
function HeroImage({ src, preview, kenBurns }: {
  src: string
  preview: string
  kenBurns: boolean
}) {
  const [loaded, setLoaded] = useState(false)
  return (
    <>
      <img
        src={preview}
        alt=""
        aria-hidden="true"
        className="msm-hero-slide absolute inset-0 h-full w-full object-cover"
      />
      <img
        src={src}
        alt=""
        decoding="async"
        onLoad={() => setLoaded(true)}
        className={`msm-hero-slide absolute inset-0 h-full w-full object-cover transition-opacity duration-700 ${
          loaded ? 'opacity-100' : 'opacity-0'
        } ${kenBurns ? 'msm-kenburns' : ''}`}
      />
    </>
  )
}

export function HeroCarousel({ files, scrollRef }: {
  files: MediaFileDto[]
  scrollRef: RefObject<HTMLDivElement | null>
}) {
  const slides = useMemo<Slide[]>(() => {
    const available = files.filter((file) => !file.isMissing)
    const usable = available
      .slice()
      .sort((a, b) => Number(b.isFavorite) - Number(a.isFavorite))
      .slice(0, MAX_SLIDES)
    if (usable.length === 0) return ARTWORK
    return usable.map((file) => ({
      key: `media-${file.id}`,
      kind: file.fileType === 'video' ? 'video' : 'image',
      src: photoUrl(file.filePath),
      poster: thumbnailUrl(file.filePath, 'high')
    }))
  }, [files])

  const reduced = useReducedMotion()
  const [index, setIndex] = useState(0)
  const [prevIndex, setPrevIndex] = useState(0)
  const lastIndexRef = useRef(0)
  const tonesRef = useRef<Record<ToneKey, 'light' | 'dark'>>({
    top: 'light',
    bar: 'light',
    side: 'light',
    dots: 'light'
  })
  const heroProgressRef = useRef(0)
  const appliedRef = useRef<Record<string, string | boolean>>({})

  /** 滚入画廊后壳层下不再是照片：tone 退回浅色，并联增大面积折射滤镜停用 */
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

  // 首页卸载（切到画廊）时玻璃下不再是照片：tone 立刻复位为浅色
  useEffect(() => {
    return () => {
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
    const update = (): void => {
      raf = 0
      const range = Math.max(1, scroller.clientHeight * 0.62)
      heroProgressRef.current = Math.min(1, Math.max(0, scroller.scrollTop / range))
      applyTones()
    }
    const onScroll = (): void => {
      if (raf) return
      raf = window.requestAnimationFrame(update)
    }
    update()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      if (raf) window.cancelAnimationFrame(raf)
    }
  }, [scrollRef, applyTones])

  useEffect(() => {
    setIndex(0)
  }, [slides.length])

  // 交叉淡出只保留「当前 + 上一张」，其余卸载，避免整屏原图同时解码
  useEffect(() => {
    setPrevIndex(lastIndexRef.current)
    lastIndexRef.current = index
  }, [index])

  useEffect(() => {
    if (reduced || slides.length < 2) return
    const timer = window.setInterval(
      () => setIndex((current) => (current + 1) % slides.length),
      SLIDE_INTERVAL_MS
    )
    return () => window.clearInterval(timer)
  }, [reduced, slides.length])

  // 提前解码下一张原图，切换时才能立即进入淡入而不是先卡在空帧
  useEffect(() => {
    if (slides.length < 2) return
    const next = slides[(index + 1) % slides.length]
    if (next?.kind !== 'image') return
    const image = new Image()
    image.decoding = 'async'
    image.src = next.src
  }, [index, slides])

  // 对比度自适应：逐区域采样底图亮度，写 html[data-hero-tone-*]
  useEffect(() => {
    const slide = slides[index]
    if (!slide) return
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
    image.src = slide.kind === 'image' ? slide.src : slide.poster
  }, [index, slides, applyTones])

  return (
    <section className="relative h-full w-full overflow-hidden">
      {/* 全屏底图：原图铺满，由蒙层过渡到画布，不做模糊 */}
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        {slides.map((slide, position) => {
          if (position !== index && position !== prevIndex) return null
          const active = position === index
          return (
            <div
              key={slide.key}
              className={`absolute inset-0 transition-opacity duration-[1600ms] ${
                active ? 'msm-hero-in z-[1] opacity-100' : 'z-0 opacity-0'
              }`}
            >
              {slide.kind === 'video' && !reduced ? (
                <video
                  src={slide.src}
                  poster={slide.poster}
                  autoPlay
                  muted
                  loop
                  playsInline
                  preload="auto"
                  className="msm-hero-slide h-full w-full object-cover"
                />
              ) : (
                <HeroImage
                  src={slide.kind === 'video' ? slide.poster : slide.src}
                  preview={slide.poster}
                  kenBurns={slide.kind === 'image'}
                />
              )}
            </div>
          )
        })}
        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-canvas" />
      </div>

      <div className="relative flex h-full flex-col justify-end pb-10 pl-[calc(var(--shell-inset-left,0px)+3rem)] pr-12 lg:pl-[calc(var(--shell-inset-left,0px)+4rem)] lg:pr-16">
        <div className="flex items-end justify-end">
          <div className="flex shrink-0 items-center gap-1 pb-2">
            {slides.map((slide, position) => (
              <button
                key={slide.key}
                type="button"
                title={`第 ${position + 1} 张`}
                onClick={() => setIndex(position)}
                className="flex h-6 items-center px-1"
              >
                <span
                  data-on={position === index}
                  className={`msm-hero-dot h-1.5 rounded-full transition-all duration-500 ${
                    position === index ? 'w-6' : 'w-1.5'
                  }`}
                />
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
