import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

// 相同几何只生成一次。强度由 feDisplacementMap 独立设置，不参与贴图计算。
const cache = new Map<string, { url: string; pixels: number }>()
const building = new Map<string, Promise<string>>()
let cachedPixels = 0
let neutral: string

function neutralMap() {
  if (!neutral) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 2
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'rgb(128,128,255)'
    ctx.fillRect(0, 0, 2, 2)
    neutral = canvas.toDataURL()
  }
  return neutral
}

// 大图只计算边缘窄带。按空闲时间切片，PNG 异步编码，避免在布局阶段阻塞交互。
function normalMap(w: number, h: number, radius: number, band: number, invert: boolean) {
  const key = [w, h, radius, band, invert].join('/')
  const cached = cache.get(key)
  if (cached) {
    cache.delete(key)
    cache.set(key, cached)
    return Promise.resolve(cached.url)
  }
  const pending = building.get(key)
  if (pending) return pending
  const job = new Promise<string>((resolve, reject) => {
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) return reject(new Error('Canvas 2D unavailable'))
    const image = ctx.createImageData(w, h)
    const data = image.data
    const innerW = Math.max(0, w / 2 - radius)
    const innerH = Math.max(0, h / 2 - radius)
    const dir = invert ? 1 : -1
    let y = 0
    const render = (deadline: IdleDeadline) => {
      const start = performance.now()
      do {
        const py = Math.abs(y + 0.5 - h / 2) - innerH
        for (let x = 0; x < w; x++) {
          const px = Math.abs(x + 0.5 - w / 2) - innerW
          const i = (y * w + x) * 4
          data[i] = data[i + 1] = 128
          data[i + 2] = data[i + 3] = 255
          if (Math.max(px, py) <= Math.min(0, radius - band)) continue
          const sdf = Math.hypot(Math.max(px, 0), Math.max(py, 0)) +
            Math.min(Math.max(px, py), 0) - radius
          if (sdf > 0 || sdf <= -band) continue
          const ramp = 1 + sdf / band
          const t = ramp * ramp * (3 - 2 * ramp)
          const len = Math.hypot(px, py) || 1
          data[i] = 128 + dir * (px / len) * t * 127
          data[i + 1] = 128 + dir * (py / len) * t * 127
        }
        y++
      } while (y < h && (y % 8 !== 0 || (deadline.timeRemaining() > 1 && performance.now() - start < 1.5)))
      if (y < h) {
        requestIdleCallback(render, { timeout: 32 })
        return
      }
      ctx.putImageData(image, 0, 0)
      canvas.toBlob(blob => {
        if (!blob) return reject(new Error('PNG encoding failed'))
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(blob)
      })
    }
    requestIdleCallback(render, { timeout: 32 })
  }).then(url => {
    const pixels = w * h
    cache.set(key, { url, pixels })
    cachedPixels += pixels
    while (cache.size > 32 || cachedPixels > 3_000_000) {
      const oldest = cache.keys().next().value!
      cachedPixels -= cache.get(oldest)!.pixels
      cache.delete(oldest)
    }
    return url
  }).finally(() => building.delete(key))
  building.set(key, job)
  return job
}

/**
 * 悬浮玻璃面：给元素挂 ref，返回需要渲染进 DOM 的滤镜定义。
 * 元素尺寸变化（侧边栏折叠、窗口缩放）时重算法线贴图，过渡期间节流避免逐帧重绘。
 */
export function useLiquidGlass(
  filterId: string,
  radius: number,
  strength = 26,
  band?: number,
  invert = false
): { glassRef: (node: HTMLElement | null) => void; glassFilter: ReactNode } {
  const [node, glassRef] = useState<HTMLElement | null>(null)
  const image = useRef<SVGFEImageElement>(null)
  useLayoutEffect(() => {
    if (!node) return
    let revision = 0
    let timer = 0
    let width = 0
    let height = 0
    const request = (w: number, h: number) => {
      if (!w || !h || (width === w && height === h)) return
      const first = !width
      width = w
      height = h
      const token = ++revision
      const update = () => {
        const edge = band ?? Math.min(Math.max(6, radius), 10)
        void normalMap(w, h, radius, edge, invert).then(url => {
          if (token === revision) image.current?.setAttribute('href', url)
        }).catch(() => { /* 保留上一张可用贴图 */ })
      }
      window.clearTimeout(timer)
      if (first) update()
      else timer = window.setTimeout(update, 50)
    }
    // 读取布局尺寸，避免把正在动画的 scale 烘焙到贴图中。
    request(node.offsetWidth, node.offsetHeight)
    const observer = new ResizeObserver(([entry]) => {
      const box = entry?.borderBoxSize[0]
      if (box) request(Math.round(box.inlineSize), Math.round(box.blockSize))
    })
    observer.observe(node, { box: 'border-box' })
    return () => {
      revision++
      window.clearTimeout(timer)
      observer.disconnect()
    }
  }, [node, radius, band, invert])

  const glassFilter = (
    <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: 'absolute' }}>
      <defs>
        <filter id={filterId} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feImage
            ref={image}
            href={neutralMap()}
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="normalMap"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="normalMap"
            scale={strength}
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  )

  return {
    glassRef,
    glassFilter
  }
}
