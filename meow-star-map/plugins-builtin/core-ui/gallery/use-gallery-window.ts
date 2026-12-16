// @core-change: 连续重排时依据剩余位移接续动画，让列表文字随卡片一起就位。
import { cancelFrame, frame } from 'motion'
import { useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { getWorkPressure, motionMs, sampleMotion, useMotionSettings } from '@plugins/core-ui/motion'
import { firstVisible, preloadMargins, type GalleryLayout, type LayoutFactory, type Tile } from './gallery-layout'
import {
  displacement, firstBatch, geometryChanged, inViewport, layoutTiming, listInfoDelay, orderMoves, presentedBox, viewportBox,
  type Box, type GalleryKind, type Presented
} from './gallery-motion'

interface ReadingAnchor { id: number; offset: number }
type Visible = Map<number, Presented>

// 切视图时旧列表会先卸下，浏览器可能已将 scrollTop 压回零。只保留视口坐标，不引用旧节点。
const reading = new WeakMap<HTMLElement, { anchor?: ReadingAnchor; visible?: Visible }>()

interface Snapshot {
  build: LayoutFactory
  layout: GalleryLayout
  width: number
  height: number
  viewportWidth: number
  left: number
  origin: number
  scroll: number
  time: number
  tiles: Tile[]
  anchor?: ReadingAnchor
  density?: string
  thumbnail?: Box
}

interface Track {
  node: Element
  move?: Animation
  fade?: Animation
  info?: Animation
  offset?: ReturnType<typeof displacement>
  opacity: number
}
type Tracks = Map<number, Track>

function tileTransform(tile: Tile) {
  const scale = tile.backingWidth ? tile.width / tile.backingWidth : 1
  return `translate3d(${tile.left}px, ${tile.top}px, 0) scale(${scale})`
}

export function tileStyle(tile: Tile) {
  const width = tile.backingWidth ?? tile.width
  const scale = tile.width / width
  return {
    width, height: tile.height / scale, transformOrigin: 'top left',
    transform: tileTransform(tile)
  }
}

// @core-change: 同列缩放时底图尺寸不变，只有坐标、比例与占位高度需要逐帧更新。
function rescale(node: HTMLElement, cells: HTMLElement[], tiles: Tile[], height: number) {
  node.style.height = height + 'px'
  cells.forEach((cell, i) => { cell.style.transform = tileTransform(tiles[i]!) })
}

function alignScroll(scroller: HTMLElement, state: Snapshot, target: number) {
  const delta = target + state.origin - state.scroll
  if (Math.abs(delta) < 0.5) return
  scroller.dispatchEvent(new CustomEvent('msm:anchor', { detail: delta }))
  scroller.scrollTop = state.scroll + delta
  state.scroll = scroller.scrollTop
}

function stop(track: Track) {
  track.move?.cancel()
  track.fade?.cancel()
  track.info?.cancel()
}

function clear(tracks: Tracks) {
  for (const track of tracks.values()) stop(track)
  tracks.clear()
}

function progress(animation?: Animation) {
  return animation?.effect?.getComputedTiming().progress ?? (animation?.pending ? 0 : 1)
}

function mediaBox(state: Snapshot, tile: Tile, top: number) {
  const box = viewportBox(tile, state.left, top)
  const image = state.thumbnail
  return image ? {
    left: box.left + image.left, top: box.top + image.top,
    width: image.width, height: image.height
  } : box
}

function capture(prev: Snapshot, tracks: Tracks, scroll: number, rect?: DOMRect) {
  const boxes: Visible = new Map()
  const top = prev.origin - scroll
  for (const tile of prev.tiles) {
    const track = tracks.get(tile.id)
    let box = mediaBox(prev, tile, top)
    if (track?.offset) {
      // RO 在外框改变之后触发。扣除本帧外框位移，读取旧画面而非下一个终点。
      const live = rect && track.node.isConnected ? track.node.getBoundingClientRect() : null
      box = rect && live?.width ? {
        left: prev.left + live.left - rect.left, top: top + live.top - rect.top,
        width: live.width, height: live.height
      } : presentedBox(box, track.offset, progress(track.move))
    }
    if (!inViewport(box, prev.height)) continue
    const opacity = track ? track.opacity + (1 - track.opacity) * progress(track.fade) : 1
    boxes.set(tile.id, { ...box, moving: !!track, opacity })
  }
  return boxes
}

function play(
  node: HTMLElement, state: Snapshot, from: Visible, tracks: Tracks, kind: GalleryKind, full: boolean, entering: boolean
) {
  const children = new Map<number, Element>()
  const elements = state.thumbnail ? node.querySelectorAll('[data-gallery-photo]') : node.children
  for (const child of elements) {
    const key = child.getAttribute('data-gallery-id')
    if (key) children.set(Number(key), child)
  }
  let position = 0
  const tiles = kind === 'masonry' ? orderMoves(state.tiles, from, state.left) : state.tiles
  for (const tile of tiles) {
    const prior = from.get(tile.id)
    const target = mediaBox(state, tile, state.origin - state.scroll)
    if (!inViewport(target, state.height) && !prior) continue
    const child = children.get(tile.id)
    if (!child) continue
    const track: Track = { node: child, opacity: prior?.opacity ?? 0 }
    if (prior && full) {
      const d = displacement(prior, target)
      if (Math.abs(d.x) > 0.5 || Math.abs(d.y) > 0.5 ||
          Math.abs(prior.width - target.width) > 0.5 || Math.abs(prior.height - target.height) > 0.5) {
        track.offset = d
        track.move = child.animate([
          // 位移在基础变换之外叠加，同列缩放不应放大这段尚未完成的位移。
          { translate: `${d.x}px ${d.y}px`, transform: `scale(${d.sx}, ${d.sy})` },
          { translate: '0px 0px', transform: 'scale(1, 1)' }
        ], {
          ...layoutTiming(kind, position++, prior.moving, Math.max(Math.abs(d.x), Math.abs(d.y))),
          composite: 'add', fill: 'backwards'
        })
      }
    }
    if (track.opacity < 0.999) {
      track.fade = child.animate([{ opacity: track.opacity }, { opacity: 1 }], {
        duration: full ? motionMs.load : 100, easing: 'ease-out'
      })
    }
    if (state.thumbnail && full && entering) {
      const info = child.nextElementSibling
      if (info?.hasAttribute('data-gallery-info')) {
        track.info = info.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: motionMs.load, delay: listInfoDelay, easing: 'ease-out', fill: 'backwards'
        })
      }
    }
    if (!track.move && !track.fade && !track.info) continue
    tracks.set(tile.id, track)
    const done = () => {
      if (tracks.get(tile.id) !== track) return
      if ([track.move, track.fade, track.info].some(a => a?.playState === 'running')) return
      tracks.delete(tile.id)
    }
    if (track.move) track.move.onfinish = done
    if (track.fade) track.fade.onfinish = done
    if (track.info) track.info.onfinish = done
  }
  if (tracks.size) sampleMotion()
}

interface View {
  tiles: Tile[]
  height: number
  columns: number
  target?: number
  from?: Visible
  entering?: boolean
}

/** 可见卡片总在同一帧定位，只有屏外预加载按预算分批。 */
export function useGalleryWindow(
  active: boolean, build: LayoutFactory, onNearEnd?: () => void, density?: string, kind: GalleryKind = 'grid',
  selecting = false
) {
  const containerRef = useRef<HTMLDivElement>(null)
  const probeRef = useRef<HTMLSpanElement>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)
  const last = useRef<Snapshot | null>(null)
  const rescaled = useRef(false)
  const cells = useRef<HTMLElement[]>([])
  const animations = useRef<Tracks>(new Map())
  const level = useMotionSettings().level('gallery')
  const full = level === 'full'
  const [view, setView] = useState<View>({ tiles: [], height: 0, columns: 0 })

  useLayoutEffect(() => {
    const node = containerRef.current
    const scroller = node?.closest<HTMLElement>('[data-gallery-scroll]')
    if (!active || !node || !scroller) return
    const tracks = animations.current
    return () => {
      const prev = last.current
      if (prev) {
        const rect = node.getBoundingClientRect()
        reading.set(scroller, {
          anchor: prev.anchor, visible: capture(prev, tracks, prev.scroll, rect.width ? rect : undefined)
        })
      }
      clear(tracks)
      last.current = null
      cells.current = []
      rescaled.current = false
    }
  }, [active])

  useLayoutEffect(() => {
    const node = containerRef.current
    const scroller = node?.closest<HTMLElement>('[data-gallery-scroll]')
    if (!active || !node || !scroller) {
      setView(v => v.columns ? { tiles: [], height: 0, columns: 0 } : v)
      return
    }
    const tracks = animations.current
    if (!full) clear(tracks)
    let backingWidth = last.current?.tiles[0]?.backingWidth
    let settle = 0
    let queued: Tile[] | undefined
    const normalize = () => {
      const prev = last.current
      if (!prev || !backingWidth) return
      backingWidth = undefined
      if (queued) queued = queued.map(tile => ({ ...tile, backingWidth: undefined }))
      prev.tiles = prev.tiles.map(tile => ({ ...tile, backingWidth: undefined }))
      setView({ tiles: prev.tiles, height: prev.layout.height, columns: prev.layout.columns })
    }
    const preload = () => {
      const prev = last.current
      if (!prev || !queued) return
      const next = firstBatch(queued, prev.tiles, prev.scroll - prev.origin, prev.height, getWorkPressure())
      prev.tiles = next
      setView({ tiles: next, height: prev.layout.height, columns: prev.layout.columns })
      if (next !== queued) frame.postRender(preload)
      else queued = undefined
    }

    const measure = (sync = false, sizeOnly = false) => {
      const rect = node.getBoundingClientRect()
      const width = rect.width
      const height = scroller.clientHeight
      if (!width || !height) return
      const prev = last.current
      const scroll = scroller.scrollTop
      const viewport = scroller.getBoundingClientRect()
      const top = viewport.top - rect.top
      const left = rect.left - viewport.left
      const origin = scroll - top
      const resized = !prev || prev.width !== width || prev.height !== height || Math.abs(prev.origin - origin) > 0.5
      const rebuild = !prev || prev.width !== width || prev.build !== build
      if (!rebuild && !resized && (sizeOnly || prev.scroll === scroll)) return
      const layout = rebuild ? build(width, prev?.density === density ? prev?.layout.columns : undefined) : prev.layout
      const priorView = !prev ? reading.get(scroller) : undefined
      if (priorView) reading.delete(scroller)
      const held = !prev ? priorView?.anchor : prev.scroll === scroll ? prev.anchor : undefined
      const tile = held && layout.locate(held.id)
      const desired = held && tile ? tile.top - held.offset : top
      const anchored = held && tile && desired >= 0
      const oldMax = anchored ? scroller.scrollHeight - height : 0
      const maxScroll = anchored ? Math.max(0, oldMax + layout.height - rect.height) : 0
      const start = anchored ? Math.min(desired, maxScroll - origin) : top
      const time = performance.now()
      const delta = prev && !resized ? scroll - prev.scroll : 0
      const pressure = getWorkPressure()
      const { before, after } = preloadMargins(height, delta, time - (prev?.time ?? time), full, pressure)
      const range = layout.range(start - before, start + height + after)
      // 同列连续缩放期间保持图片本身的排版尺寸，只合成位移和缩放。停稳后一次恢复原生尺寸。
      if (rebuild && (kind === 'masonry' || kind === 'grid')) {
        window.clearTimeout(settle)
        backingWidth = prev && prev.build === build && prev.layout.columns === layout.columns
          ? backingWidth ?? prev.tiles[0]?.backingWidth ?? prev.tiles[0]?.width : undefined
        if (backingWidth) settle = window.setTimeout(normalize, 110)
      }
      if (backingWidth) for (const item of range) item.backingWidth = backingWidth
      const first = start >= 0 ? firstVisible(range, start, height) : undefined
      const anchor = anchored && Math.abs(desired - start) < 1 ? held :
        first && { id: first.id, offset: first.top - start }
      const tiles = firstBatch(range, prev?.tiles ?? [], start, height, pressure)
      queued = range === tiles ? undefined : range
      if (queued) frame.postRender(preload)
      last.current = {
        build, layout, width, height, viewportWidth: viewport.width, left, scroll, time, origin, tiles, anchor, density, thumbnail: prev?.thumbnail
      }
      if (anchor?.id !== prev?.anchor?.id) {
        if (anchor) node.dataset.galleryAnchor = String(anchor.id)
        else delete node.dataset.galleryAnchor
      }

      if (!rebuild && prev.tiles.length === tiles.length &&
        prev.tiles.every((item, index) => item.id === tiles[index]?.id) && Math.abs(start - top) < 0.5) return

      let from: Visible | undefined
      if (level !== 'off' && priorView) from = priorView.visible
      if (full && prev && rebuild) {
        const structural = prev.layout.columns !== layout.columns || prev.density !== density ||
          (prev.build !== build && geometryChanged(prev.tiles, tiles))
        const windowResize = viewport.width !== prev.viewportWidth && !tracks.size
        if (structural || windowResize) from = capture(prev, tracks, scroll, rect)
      }
      if (from) clear(tracks)
      else if (tracks.size) {
        const remaining = new Set(tiles.map(item => item.id))
        for (const [id, track] of tracks) {
          if (remaining.has(id)) continue
          stop(track)
          tracks.delete(id)
        }
      }
      if (sync && backingWidth && !from && !queued && (!anchored || start + origin <= oldMax) &&
        cells.current.length === tiles.length && tiles.every((tile, i) => cells.current[i]?.dataset.galleryId === String(tile.id))) {
        rescaled.current = true
        // 先按已有布局调整滚动，避免写入新高度后立即读取 scrollTop 强制二次排版。
        if (anchored) alignScroll(scroller, last.current, start)
        rescale(node, cells.current, tiles, layout.height)
        return
      }
      const commit = () => setView({
        tiles, height: layout.height, columns: layout.columns, target: anchored ? start : undefined,
        from, entering: !!priorView
      })
      if (sync) flushSync(commit)
      else commit()
    }
    const refresh = () => measure(true)
    const scroll = () => frame.read(refresh)
    measure()
    // 偏好变化会撤销上一轮收尾计时器。接管残留的绘制尺寸并在本帧恢复原生像素。
    if (backingWidth && !settle) normalize()
    const observer = new ResizeObserver(() => measure(true, true))
    if (probeRef.current) observer.observe(probeRef.current)
    const toolbar = scroller.querySelector('[data-gallery-toolbar]')
    if (toolbar) observer.observe(toolbar)
    observer.observe(scroller)
    // resize 在 rAF 前处理工具栏折行，RO 随后只处理尚未测过的尺寸。
    window.addEventListener('resize', refresh)
    scroller.addEventListener('scroll', scroll, { passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', refresh)
      scroller.removeEventListener('scroll', scroll)
      cancelFrame(refresh)
      cancelFrame(preload)
      window.clearTimeout(settle)
    }
  }, [active, build, density, full, level, kind])

  useLayoutEffect(() => {
    // 多选时复选框会挤动缩略图。读取不受合成变换影响的原生布局坐标。
    if (kind !== 'list' || !view.columns || !last.current) return
    const image = containerRef.current?.querySelector<HTMLElement>('[data-gallery-photo]')
    const row = image?.closest<HTMLElement>('[data-gallery-row]')
    if (image && row) {
      last.current.thumbnail = {
        left: image.offsetLeft, top: image.offsetTop + row.offsetTop,
        width: image.offsetWidth, height: image.offsetHeight
      }
    }
  }, [kind, selecting, view.columns, !!view.tiles.length])

  useLayoutEffect(() => {
    const node = containerRef.current
    const scroller = node?.closest<HTMLElement>('[data-gallery-scroll]')
    const prev = last.current
    if (!node || !scroller || !prev || !view.columns) return
    // 即使快速往返恰好回到上次提交的尺寸，也要覆盖掉最后一帧的临时变换。
    if (kind === 'masonry' || kind === 'grid') {
      cells.current = Array.from(node.querySelectorAll<HTMLElement>(':scope > [data-gallery-id]'))
    }
    if (rescaled.current) {
      if (cells.current.length === view.tiles.length) rescale(node, cells.current, view.tiles, view.height)
      rescaled.current = false
    }
    if (view.target !== undefined) alignScroll(scroller, prev, view.target)
    if (view.from) play(node, prev, view.from, animations.current, kind, full, !!view.entering)
  }, [view])

  useLayoutEffect(() => {
    const sentinel = sentinelRef.current
    if (!active || !sentinel || !onNearEnd || !view.height) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) onNearEnd()
    }, { rootMargin: '480px 0px' })
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [active, onNearEnd, view.height > 0])

  return { containerRef, probeRef, sentinelRef, tiles: view.tiles, height: view.height, columns: view.columns }
}
