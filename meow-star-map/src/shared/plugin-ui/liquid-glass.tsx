import { useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'

interface GlassMap {
  href: string
  width: number
  height: number
}

/**
 * 圆角矩形 SDF → 法线贴图：中心保持 0 位移（背景原样透出），
 * 越靠近边缘位移越大，backdrop-filter 用它做真实折射而不是白纱。
 */
function buildNormalMap(
  width: number,
  height: number,
  radius: number,
  bandOverride?: number,
  invert?: boolean
): GlassMap | null {
  const w = Math.max(2, Math.round(width))
  const h = Math.max(2, Math.round(height))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const image = ctx.createImageData(w, h)
  const data = image.data
  const halfW = w / 2
  const halfH = h / 2
  const innerW = Math.max(0, halfW - radius)
  const innerH = Math.max(0, halfH - radius)
  // 折射只发生在边缘窄带内：带太宽会把整块玻璃拉糊，看起来像塑料而不是玻璃
  const band = bandOverride ?? Math.min(Math.max(6, radius), 10)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = Math.abs(x + 0.5 - halfW) - innerW
      const py = Math.abs(y + 0.5 - halfH) - innerH
      const ox = Math.max(px, 0)
      const oy = Math.max(py, 0)
      const sdf = Math.hypot(ox, oy) + Math.min(Math.max(px, py), 0) - radius
      // 折射强度在玻璃边缘最大、向内衰减到 0：中心区完全不失真，只有窄边弯折背景
      const ramp = sdf <= 0 ? Math.min(1, Math.max(0, 1 + sdf / band)) : 0
      const t = ramp * ramp * (3 - 2 * ramp)
      const len = Math.hypot(px, py) || 1
      const i = (y * w + x) * 4
      const dir = invert ? 1 : -1
      data[i] = 128 + dir * (px / len) * t * 127
      data[i + 1] = 128 + dir * (py / len) * t * 127
      data[i + 2] = 255
      data[i + 3] = 255
    }
  }
  ctx.putImageData(image, 0, 0)
  return { href: canvas.toDataURL('image/png'), width: w, height: h }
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
  // 延迟挂载的元素（如按需出现的悬浮胶囊）也要能触发测量
  const [node, setNode] = useState<HTMLElement | null>(null)
  // 首帧先放一个中性小图：滤镜 id 必须已存在，否则部分机器会直接丢弃 backdrop-filter
  const [map, setMap] = useState<GlassMap | null>(() => buildNormalMap(2, 2, radius, band, invert))

  const measure = useCallback((): void => {
    if (!node) return
    const rect = node.getBoundingClientRect()
    const next = buildNormalMap(rect.width, rect.height, radius, band, invert)
    if (next) setMap(next)
  }, [node, radius, band, invert])

  useLayoutEffect(() => {
    measure()
  }, [measure])

  useEffect(() => {
    if (!node) return
    let timer = 0
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(measure, 90)
    })
    observer.observe(node)
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
    }
  }, [node, measure])

  const glassRef = useCallback((next: HTMLElement | null) => setNode(next), [])

  const glassFilter = map ? (
    <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: 'absolute' }}>
      <defs>
        <filter id={filterId} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feImage
            href={map.href}
            width={map.width}
            height={map.height}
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
  ) : null

  return {
    glassRef,
    glassFilter
  }
}
