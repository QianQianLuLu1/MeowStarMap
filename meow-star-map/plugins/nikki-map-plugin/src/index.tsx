import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import L from 'leaflet'
import leafletCss from 'leaflet/dist/leaflet.css'
import { BUNDLED_WORLDS, type BundledWorld } from './maps.generated'
import mapConfigJson from './map-config.json'

declare const MSM_HOST: {
  sdk: {
    photoUrl(filePath: string): string
    thumbnailUrl(filePath: string, quality?: 'low' | 'standard' | 'high'): string
  }
}

interface MediaFile {
  id: number
  filePath: string
  fileName: string
  fileType: string
  createdAt: string
  modifiedAt: string
  width: number | null
  height: number | null
}

interface CachedPoint {
  x: number
  y: number
  z?: number | null
  worldId: number | null
  taken: { day: number; hour: number; minute: number } | null
  mtime: string
}

type PointMap = Record<number, CachedPoint>
type WorldConfig = BundledWorld

interface PluginContext {
  invoke(channel: string, input?: unknown): Promise<unknown>
  handlers: { callOther(plugin: string, name: string, payload?: unknown): Promise<unknown> }
  storage: {
    get<T = unknown>(key: string): Promise<T | null>
    set(key: string, value: unknown): Promise<void>
  }
  registerPage(page: {
    id: string
    title: string
    component: () => ReactElement
    menu?: { label: string; icon?: string; order?: number; hidden?: boolean }
    edgeToEdge?: boolean
  }): void
}

interface MapConfigWorld {
  worldId: string
  officialWorldId: string
  coordinate: { xScale: number; yScale: number; xBias: number; yBias: number }
  rules: Array<{
    polygon: Array<{ x: number; y: number }>
    zRange?: { min?: number; max?: number }
  }>
}

interface MapConfig {
  schemaVersion: number
  defaultWorldId: string
  worlds: MapConfigWorld[]
}

interface ResolvedPlace {
  worldId: number
  lat: number
  lng: number
}

const MAP_CONFIG = mapConfigJson as unknown as MapConfig
const WORLDS: Record<number, BundledWorld> = Object.fromEntries(
  BUNDLED_WORLDS.map((world) => [world.id, world])
)
const STYLE_ID = 'msm-nikki-map-style'
const CACHE_KEY = 'points.v1'
const BATCH = 25
const MAX_PAGES = 12
const CICIA_WORLD_ID = 90000001
const CICIA_HALF = 16875 / 2
// 3.0 西西亚：世界 1 户外坐标与室内关卡坐标 → 西西亚本地坐标（用学院/音乐厅/博物馆地标校准）
const CICIA_AFFINE = { cos: 2.2309527, sin: 0.1016958, tx: -12035.4383, ty: 5662.4991 }
const CICIA_INDOOR: Record<number, { x: number; y: number }> = {
  12000049: { x: 3925, y: -3192 },
  12000052: { x: 5560, y: -3387 }
}

const STYLES = `
${leafletCss}
.nm-root{display:flex;flex-direction:column;gap:10px;height:100%;min-height:0;padding:16px 18px;color:var(--text-primary)}
.nm-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.nm-title{font-size:16px;font-weight:600}
.nm-sub{font-size:11px;color:var(--text-tertiary);margin-top:2px}
.nm-controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.nm-btn{height:28px;padding:0 14px;border:1px solid var(--divider);border-radius:999px;background:transparent;color:var(--text-primary);font:inherit;font-size:12px;cursor:pointer;transition:background .2s,transform .12s,opacity .2s}
.nm-btn:hover:not(:disabled){background:var(--hover-bg)}
.nm-btn:active:not(:disabled){transform:scale(.96)}
.nm-btn:disabled{opacity:.5;cursor:default}
.nm-progress{font-size:11px;color:var(--text-tertiary);font-variant-numeric:tabular-nums}
.nm-regions{display:flex;flex-direction:column;gap:8px}
.nm-region-tabs{position:relative;display:flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--divider);border-radius:999px;background:var(--bg-secondary);width:fit-content;max-width:100%;overflow-x:auto}
.nm-seg-indicator{position:absolute;top:3px;bottom:3px;left:0;border-radius:999px;background:var(--accent);pointer-events:none;will-change:transform;transition:transform .32s cubic-bezier(.34,1.3,.5,1),width .32s cubic-bezier(.34,1.3,.5,1),opacity .2s}
.nm-region-tab{position:relative;z-index:1;height:26px;padding:0 14px;border:none;border-radius:999px;background:transparent;color:var(--text-secondary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap;flex:0 0 auto;transition:background .2s,color .22s,transform .12s}
.nm-region-tab:hover:not(.on){background:var(--hover-bg);color:var(--text-primary)}
.nm-region-tab:active{transform:scale(.96)}
.nm-region-tab.on{background:transparent;color:#fff}
.nm-region-list{display:flex;gap:8px;overflow-x:auto;padding-bottom:2px}
.nm-region{height:26px;padding:0 12px;border:1px solid var(--divider);border-radius:999px;background:transparent;color:var(--text-secondary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap;flex:0 0 auto;transition:background .2s,color .2s,border-color .2s,transform .12s}
.nm-region:hover{background:var(--hover-bg)}
.nm-region:active{transform:scale(.96)}
.nm-region.on{border-color:var(--accent);color:var(--text-primary)}
.nm-notice{display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--divider);border-left:3px solid var(--warning-text);border-radius:var(--radius-sm);background:var(--bg-secondary);font-size:11px;line-height:1.6;color:var(--text-secondary)}
.nm-notice strong{color:var(--warning-text)}
.nm-body{position:relative;flex:1;min-height:360px}
.nm-wrap{position:absolute;inset:0;border:1px solid var(--divider);border-radius:var(--radius-lg);background:var(--bg-secondary);overflow:hidden}
.nm-map{position:absolute;inset:0}
.nm-map-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;font-size:12px;line-height:1.7;color:var(--text-tertiary)}
.nm-attribution{position:absolute;right:8px;bottom:6px;z-index:500;font-size:10px;color:var(--text-tertiary);background:var(--bg-secondary);padding:1px 6px;border-radius:4px;opacity:.9;pointer-events:none}
.nm-place{display:inline-block;transform:translate(-50%,-50%);font-size:10px;font-weight:500;color:#5a4a34;text-shadow:0 1px 0 rgba(255,255,255,.7),0 0 4px rgba(255,255,255,.55);white-space:nowrap;pointer-events:none}
.nm-place.major{font-size:12px;font-weight:700;color:#3f3121}
.nm-place-wrap{background:transparent;border:none}
.leaflet-container{background:var(--bg-secondary);font:inherit;outline:none}
.leaflet-bar a,.leaflet-bar a:hover{background:var(--bg-opaque);color:var(--text-primary);border-bottom-color:var(--divider)}
.leaflet-bar{border:1px solid var(--divider)!important;box-shadow:0 2px 8px rgba(0,0,0,.12)}
.leaflet-control-attribution{display:none}
.leaflet-interactive{outline:none}
.nm-popup{display:flex;flex-direction:column;gap:6px}
.nm-popup img{width:100%;border-radius:8px;max-height:180px;object-fit:contain;background:var(--bg-secondary)}
.leaflet-popup-content-wrapper{background:var(--bg-opaque);color:var(--text-primary);border-radius:var(--radius-lg);box-shadow:0 8px 24px rgba(0,0,0,.2)}
.leaflet-popup-tip{background:var(--bg-opaque)}
.leaflet-popup-content{margin:10px 12px;font:inherit}
.nm-preview-name{font-size:11px;word-break:break-all;color:var(--text-secondary)}
.nm-preview-meta{font-size:11px;line-height:1.7;color:var(--text-tertiary)}
.nm-hint{font-size:11px;line-height:1.6;color:var(--text-tertiary)}
`

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLES
  document.head.appendChild(style)
}

function formatCoord(value: number): string {
  const abs = Math.abs(value)
  return abs >= 1000 ? Math.round(value).toLocaleString('zh-CN') : String(Math.round(value * 10) / 10)
}

function worldLabel(worldId: number | null): string {
  return worldId === null ? '未知世界' : `世界 ${worldId}`
}

function clock(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function pointInPolygon(x: number, y: number, polygon: Array<{ x: number; y: number }>): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]
    const b = polygon[j]
    if (!a || !b) continue
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside
    }
  }
  return inside
}

function resolveConfigWorld(point: CachedPoint): MapConfigWorld | null {
  if (point.worldId !== null) {
    const direct = MAP_CONFIG.worlds.find((world) => world.worldId === String(point.worldId))
    if (direct) return direct
  }
  for (const world of MAP_CONFIG.worlds) {
    for (const rule of world.rules) {
      if (rule.zRange) {
        if (point.z === null || point.z === undefined) continue
        if (rule.zRange.min !== undefined && point.z < rule.zRange.min) continue
        if (rule.zRange.max !== undefined && point.z > rule.zRange.max) continue
      }
      if (pointInPolygon(point.x, point.y, rule.polygon)) return world
    }
  }
  return MAP_CONFIG.worlds.find((world) => world.worldId === MAP_CONFIG.defaultWorldId) ?? null
}

function normalizeAxis(value: number, bias: number, mapSize: number): number {
  if (!Number.isFinite(mapSize) || mapSize <= 0) return value
  const shifted = (((value + bias) % mapSize) + mapSize) % mapSize
  return shifted - bias
}

function ciciaLocal(point: CachedPoint): { x: number; y: number } | null {
  if (point.worldId !== null) {
    const indoor = CICIA_INDOOR[point.worldId]
    if (indoor) return indoor
  }
  if (point.worldId !== 1) return null
  const world1 = WORLDS[1]
  const world1Coords = MAP_CONFIG.worlds.find((world) => world.worldId === '1')?.coordinate
  if (!world1 || !world1Coords) return null
  // 奇迹大陆正规坐标上界之外才可能是西西亚（3.0 照片原始坐标量级更大）
  if (point.x <= world1.mapSize - world1Coords.xBias) return null
  const px = point.x / 100
  const py = point.y / 100
  const x = CICIA_AFFINE.cos * px - CICIA_AFFINE.sin * py + CICIA_AFFINE.tx
  const y = CICIA_AFFINE.sin * px + CICIA_AFFINE.cos * py + CICIA_AFFINE.ty
  // 换算后落在西西亚底图范围内即属于该区域；比矩形粗判更稳，避免边缘照片漏判
  if (Math.abs(x) <= CICIA_HALF && Math.abs(y) <= CICIA_HALF) return { x, y }
  return null
}

function resolvePlace(point: CachedPoint): ResolvedPlace | null {
  const cicia = ciciaLocal(point)
  if (cicia) {
    return { worldId: CICIA_WORLD_ID, lng: cicia.x + CICIA_HALF, lat: cicia.y + CICIA_HALF }
  }
  const world = resolveConfigWorld(point)
  if (!world) return null
  const art = WORLDS[Number(world.worldId)]
  if (!art) return null
  const x = normalizeAxis(point.x, world.coordinate.xBias, art.mapSize)
  const y = normalizeAxis(point.y, world.coordinate.yBias, art.mapSize)
  const lng = x * world.coordinate.xScale + world.coordinate.xBias
  const lat = y * world.coordinate.yScale + world.coordinate.yBias
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return { worldId: art.id, lat, lng }
}

function officialWorldIdOf(internalId: number): string {
  return (
    MAP_CONFIG.worlds.find((world) => world.worldId === String(internalId))?.officialWorldId ??
    `${internalId}.1`
  )
}

// 照官网：CRS.Simple + 自定义 transformation/scale
function makeCrs(mapSize: number): L.CRS {
  const transformationScale = 256 / (mapSize / 2)
  return L.extend({}, L.CRS.Simple, {
    projection: L.extend({}, L.Projection.LonLat, {
      bounds: L.bounds([0, 0], [mapSize, mapSize])
    }),
    transformation: new L.Transformation(2 * transformationScale, 0, 2 * transformationScale, 0),
    scale: (zoom: number): number => 2 ** (zoom - 2),
    // scale 被改成 2^(z-2)，逆函数必须同步偏移，否则 getBoundsZoom 会低 2 级
    zoom: (scale: number): number => Math.log2(scale) + 2,
    infinite: false
  }) as L.CRS
}

// 铺满视口所需的最小缩放：任一方向缩小都会露出图外空白，故不允许
function coverZoomFor(map: L.Map, worldConfig: WorldConfig): number {
  const size = map.getSize()
  const raw = Math.log2(Math.max(size.x, size.y, 1) / 256)
  const snapped = Math.ceil(raw / 0.25 - 1e-9) * 0.25
  return Math.min(worldConfig.maxZoom, Math.max(worldConfig.minZoom, snapped))
}

function fitToPoints(
  map: L.Map,
  items: Array<{ id: number; point: CachedPoint }>,
  worldConfig: WorldConfig | undefined
): void {
  const mapSize = worldConfig?.mapSize
  if (worldConfig && mapSize) {
    // 默认铺满视口（cover），并将其设为最小缩放，缩不出空白
    const cover = coverZoomFor(map, worldConfig)
    map.setMinZoom(cover)
    map.setView(L.latLng(mapSize / 2, mapSize / 2), cover, { animate: false })
    return
  }
  if (items.length === 0) return
  if (items.length === 1) {
    const only = items[0]
    if (!only) return
    map.setView(L.latLng(-only.point.y, only.point.x), Math.min(6, map.getMaxZoom()))
    return
  }
  const bounds = L.latLngBounds(
    items.map((item) => L.latLng(-item.point.y, item.point.x) as L.LatLngExpression)
  )
  if (bounds.isValid()) {
    map.fitBounds(bounds, { padding: [40, 40], maxZoom: Math.min(6, map.getMaxZoom()) })
  }
}

class LocalMapLayer extends L.GridLayer {
  private images: Array<HTMLImageElement | null> = []
  private failed = 0

  constructor(
    urls: string[],
    private readonly grid: number,
    private readonly onError: () => void
  ) {
    super({ tileSize: 256, noWrap: true, updateWhenIdle: false })
    urls.forEach((url, index) => {
      const image = new Image()
      image.onload = () => {
        this.images[index] = image
        this.redraw()
      }
      image.onerror = () => {
        this.failed += 1
        if (this.failed === urls.length) this.onError()
      }
      image.src = url
    })
  }

  createTile(coords: L.Coords): HTMLElement {
    const tile = document.createElement('canvas')
    tile.width = 256
    tile.height = 256
    const context = tile.getContext('2d')
    if (!context) return tile
    if (this.grid <= 1) {
      const image = this.images[0]
      if (!image) return tile
      const size = image.naturalWidth / 2 ** coords.z
      context.drawImage(image, coords.x * size, coords.y * size, size, size, 0, 0, 256, 256)
      return tile
    }
    const first = this.images.find((item): item is HTMLImageElement => Boolean(item))
    if (!first) return tile
    const full = first.naturalWidth * this.grid
    const size = full / 2 ** coords.z
    const sourceX = coords.x * size
    const sourceY = coords.y * size
    const quarter = full / this.grid
    const qx = Math.floor(sourceX / quarter)
    const qy = Math.floor(sourceY / quarter)
    if (qx < 0 || qy < 0 || qx >= this.grid || qy >= this.grid) return tile
    const image = this.images[qy * this.grid + qx]
    if (!image) return tile
    context.drawImage(
      image,
      sourceX - qx * quarter,
      sourceY - qy * quarter,
      size,
      size,
      0,
      0,
      256,
      256
    )
    return tile
  }
}

interface SegmentedItem {
  key: string
  label: string
}

// 鸿蒙胶囊分段：选中态由轨道内的滑动指示器承载，切换时滑动 + 宽度过渡
function Segmented({
  items,
  value,
  onSelect
}: {
  items: SegmentedItem[]
  value: string
  onSelect: (key: string) => void
}): ReactElement {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const [box, setBox] = useState<{ left: number; width: number } | null>(null)

  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track) return
    const measure = (): void => {
      const active = track.querySelector<HTMLButtonElement>('button[data-on="1"]')
      if (!active) return
      const left = active.offsetLeft
      const width = active.offsetWidth
      setBox((prev) => (prev && prev.left === left && prev.width === width ? prev : { left, width }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(track)
    return () => observer.disconnect()
  }, [items, value])

  return (
    <div className="nm-region-tabs" ref={trackRef}>
      <span
        className="nm-seg-indicator"
        style={
          box ? { transform: `translateX(${box.left}px)`, width: `${box.width}px` } : { opacity: 0 }
        }
      />
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          data-on={value === item.key ? '1' : undefined}
          className={`nm-region-tab${value === item.key ? ' on' : ''}`}
          onClick={() => onSelect(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}

function MapPage({ ctx }: { ctx: PluginContext }) {
  const [files, setFiles] = useState<Record<number, MediaFile>>({})
  const [points, setPoints] = useState<PointMap>({})
  const [decoder, setDecoder] = useState<'checking' | 'ready' | 'missing'>('checking')
  const [scanning, setScanning] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [error, setError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const [world, setWorld] = useState<number | 'all'>('all')
  const [regionGroup, setRegionGroup] = useState('心愿原野')
  const [activeRegion, setActiveRegion] = useState<string | null>(null)
  const [fitTick, setFitTick] = useState(0)
  const [mapError, setMapError] = useState('')
  const [mapVersion, setMapVersion] = useState(0)
  const mapElRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const markerLayerRef = useRef<L.LayerGroup | null>(null)
  const markerMapRef = useRef(new Map<number, L.CircleMarker>())
  const fitKeyRef = useRef('')
  const worldAutoRef = useRef(false)

  useEffect(() => {
    ensureStyle()
  }, [])

  const pointIds = useMemo(() => Object.keys(points).map(Number), [points])
  const resolved = useMemo(() => {
    const list: Array<{ id: number; point: CachedPoint; file: MediaFile; place: ResolvedPlace }> = []
    let unlocated = 0
    for (const id of pointIds) {
      const point = points[id]
      const file = files[id]
      if (!point || !file) continue
      const place = resolvePlace(point)
      if (!place) {
        unlocated += 1
        continue
      }
      list.push({ id, point, file, place })
    }
    return { list, unlocated }
  }, [pointIds, points, files])

  const resolvedPoints = resolved.list
  const worldsInPoints = useMemo(() => {
    const set = new Set<number>()
    for (const item of resolvedPoints) set.add(item.place.worldId)
    return [...set].sort((a, b) => a - b)
  }, [resolvedPoints])

  // 区域与地图平级：世界 1 的底图同时承载心愿原野/伊赞之土两个区域，其余世界各算一个区域
  const areas = useMemo(() => {
    const list: Array<{ key: string; label: string; worldId: number; group: string }> = []
    for (const id of worldsInPoints) {
      const bundled = WORLDS[id]
      const groups =
        id === 1 && bundled ? [...new Set(bundled.regions.map((region) => region.group))] : []
      if (groups.length > 1) {
        for (const group of groups) {
          list.push({ key: `${id}:${group}`, label: group, worldId: id, group })
        }
      } else {
        list.push({
          key: `${id}:`,
          label: bundled?.name ?? worldLabel(id),
          worldId: id,
          group: ''
        })
      }
    }
    return list
  }, [worldsInPoints])
  const areaItems = useMemo(
    () => areas.map((area) => ({ key: area.key, label: area.label })),
    [areas]
  )

  const visiblePoints = useMemo(
    () => resolvedPoints.filter((item) => world === 'all' || item.place.worldId === world),
    [resolvedPoints, world]
  )

  useEffect(() => {
    if (world === 'all') return
    if (!worldsInPoints.includes(world) && worldsInPoints.length > 0) {
      const first = worldsInPoints[0]
      if (first !== undefined) setWorld(first)
    }
  }, [worldsInPoints, world])

  useEffect(() => {
    if (worldAutoRef.current || worldsInPoints.length === 0) return
    if (scanning && pointIds.length < 20) return
    worldAutoRef.current = true
    const counts = new Map<number, number>()
    for (const item of resolvedPoints) {
      counts.set(item.place.worldId, (counts.get(item.place.worldId) ?? 0) + 1)
    }
    let best: number | null = null
    let bestCount = 0
    for (const [id, count] of counts) {
      if (count > bestCount) {
        best = id
        bestCount = count
      }
    }
    if (counts.has(1)) best = 1
    if (best !== null) setWorld(best)
  }, [worldsInPoints, resolvedPoints, pointIds, scanning])

  const currentWorld = typeof world === 'number' ? WORLDS[world] : undefined
  const mapKey = typeof world === 'number' ? `${world}` : 'all'

  useEffect(() => {
    let cancelled = false
    const run = async (): Promise<void> => {
      setScanning(true)
      setError('')
      setDecoder('checking')
      try {
        const collected: MediaFile[] = []
        for (let page = 0; page < MAX_PAGES && !cancelled; page += 1) {
          const result = (await ctx.invoke('media:list', {
            page,
            pageSize: 500,
            mediaSource: 'gallery',
            hideDuplicates: true,
            sortBy: 'createdAt',
            sortOrder: 'desc'
          })) as { files?: MediaFile[]; hasMore?: boolean }
          const list = result.files ?? []
          for (const file of list) if (file.fileType === 'image') collected.push(file)
          if (!result.hasMore || list.length < 500) break
        }
        if (cancelled) return
        const fileMap: Record<number, MediaFile> = {}
        for (const file of collected) fileMap[file.id] = file
        setFiles(fileMap)

        const cached = ((await ctx.storage.get(CACHE_KEY)) as PointMap | null) ?? {}
        const next: PointMap = {}
        for (const file of collected) {
          const entry = cached[file.id]
          if (entry && entry.mtime === file.modifiedAt) next[file.id] = entry
        }
        setPoints(next)

        let decoderReady = false
        try {
          const info = (await ctx.handlers.callOther('nikki.decoder', 'info')) as { ok?: boolean }
          decoderReady = Boolean(info?.ok)
        } catch {
          decoderReady = false
        }
        if (cancelled) return
        setDecoder(decoderReady ? 'ready' : 'missing')

        const candidates = collected
          .filter(
            (file) =>
              /GamePlayPhotos/i.test(file.filePath) &&
              !/LowQuality|low_s128/i.test(file.filePath) &&
              (!next[file.id] || next[file.id]?.z === undefined)
          )
          .map((file) => file.id)

        setProgress({ done: 0, total: decoderReady ? candidates.length : 0 })
        if (decoderReady && candidates.length > 0) {
          let processed = 0
          for (let offset = 0; offset < candidates.length && !cancelled; offset += BATCH) {
            const ids = candidates.slice(offset, offset + BATCH)
            const result = (await ctx.handlers.callOther('nikki.decoder', 'decode-many', {
              ids
            })) as {
              results?: Array<{
                id: number
                ok: boolean
                photo?: {
                  location: { x: number; y: number; z?: number } | null
                  worldId: number | null
                  taken: { day: number; hour: number; minute: number } | null
                }
              }>
            }
            if (cancelled) return
            for (const row of result.results ?? []) {
              const file = fileMap[row.id]
              if (!row.ok || !row.photo?.location || !file) continue
              next[row.id] = {
                x: row.photo.location.x,
                y: row.photo.location.y,
                z: row.photo.location.z ?? null,
                worldId: row.photo.worldId,
                taken: row.photo.taken
                  ? {
                      day: row.photo.taken.day,
                      hour: row.photo.taken.hour,
                      minute: row.photo.taken.minute
                    }
                  : null,
                mtime: file.modifiedAt
              }
            }
            processed += ids.length
            setPoints({ ...next })
            setProgress({ done: processed, total: candidates.length })
            if (offset % (BATCH * 4) === 0) await ctx.storage.set(CACHE_KEY, next)
          }
          await ctx.storage.set(CACHE_KEY, next)
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (!cancelled) setScanning(false)
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [ctx, refreshTick])

  useEffect(() => {
    const element = mapElRef.current
    if (!element || mapKey === 'all') return
    const worldConfig = typeof world === 'number' ? WORLDS[world] : undefined
    const map = L.map(element, {
      crs: worldConfig ? makeCrs(worldConfig.mapSize) : L.CRS.Simple,
      minZoom: worldConfig ? worldConfig.minZoom : 0,
      maxZoom: worldConfig ? worldConfig.maxZoom : 8,
      zoomSnap: 0.25,
      // 拖动范围限制在底图瓦片范围内，不能拖出图外
      maxBounds: worldConfig
        ? L.latLngBounds([L.latLng(0, 0), L.latLng(worldConfig.mapSize, worldConfig.mapSize)])
        : undefined,
      maxBoundsViscosity: 1,
      zoomControl: true,
      attributionControl: false
    })
    setMapError('')
    setActiveRegion(null)
    mapRef.current = map
    markerLayerRef.current = null
    markerMapRef.current = new Map()
    fitKeyRef.current = ''
    if (worldConfig) {
      const grid = worldConfig.grid ?? 1
      const urls =
        grid > 1
          ? Array.from(
              { length: grid * grid },
              (_, index) =>
                `plugin://nikki.map/assets/maps/${worldConfig.id}-q${Math.floor(index / grid)}-${index % grid}.webp?v=3`
            )
          : [`plugin://nikki.map/assets/maps/${worldConfig.id}.webp?v=3`]
      new LocalMapLayer(urls, grid, () => setMapError('离线底图加载失败，请重新安装地图插件')).addTo(map)
      const labels = worldConfig.labels ?? []
      if (labels.length > 0) {
        const detailGroup = L.layerGroup()
        for (const place of labels) {
          const icon = L.divIcon({
            className: 'nm-place-wrap',
            html: `<span class="nm-place${place.tier === 1 ? ' major' : ''}">${place.name
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/>/g, '&gt;')}</span>`,
            iconSize: [0, 0]
          })
          L.marker(L.latLng(place.lat, place.lng), {
            icon,
            interactive: false,
            keyboard: false
          }).addTo(place.tier === 1 ? map : detailGroup)
        }
        const updateDetail = (): void => {
          if (map.getZoom() >= worldConfig.minZoom + 2) {
            if (!map.hasLayer(detailGroup)) detailGroup.addTo(map)
          } else if (map.hasLayer(detailGroup)) {
            map.removeLayer(detailGroup)
          }
        }
        updateDetail()
        map.on('zoomend', updateDetail)
      }
    }
    map.on('click', (event) => {
      const point = map.latLngToContainerPoint(event.latlng)
      let best: L.CircleMarker | null = null
      let bestDistance = 18
      for (const marker of markerMapRef.current.values()) {
        const markerPoint = map.latLngToContainerPoint(marker.getLatLng())
        const distance = Math.hypot(markerPoint.x - point.x, markerPoint.y - point.y)
        if (distance < bestDistance) {
          bestDistance = distance
          best = marker
        }
      }
      if (best) best.openPopup()
    })
    let resizeTimer = 0
    const observer = new ResizeObserver(() => {
      // 等布局稳定再重算，避免布局中途 invalidateSize 造成瓦片错位
      window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => {
        map.invalidateSize({ pan: false })
        if (!worldConfig) return
        const coverZoom = coverZoomFor(map, worldConfig)
        // 最小缩放跟随铺满值：滚轮/按钮都缩不出空白；最大化后自动拉回铺满
        map.setMinZoom(coverZoom)
        if (map.getZoom() < coverZoom) map.setZoom(coverZoom, { animate: false })
      }, 160)
    })
    observer.observe(element)
    window.setTimeout(() => {
      map.invalidateSize()
      if (worldConfig) {
        fitToPoints(map, [], worldConfig)
      } else {
        const items = resolvedPoints
        if (items.length > 0) {
          const bounds = L.latLngBounds(
            items.map((item) => L.latLng(item.place.lat, item.place.lng) as L.LatLngExpression)
          )
          if (bounds.isValid()) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 6 })
        }
      }
      fitKeyRef.current = `${String(world)}|0`
    }, 120)
    setMapVersion((version) => version + 1)
    return () => {
      window.clearTimeout(resizeTimer)
      observer.disconnect()
      map.remove()
      mapRef.current = null
      markerLayerRef.current = null
      markerMapRef.current = new Map()
    }
  }, [ctx, mapKey, world])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    let layer = markerLayerRef.current
    if (!layer) {
      layer = L.layerGroup().addTo(map)
      markerLayerRef.current = layer
    }
    const keep = new Set(visiblePoints.map((item) => item.id))
    for (const [id, marker] of markerMapRef.current) {
      if (!keep.has(id)) {
        layer.removeLayer(marker)
        markerMapRef.current.delete(id)
      }
    }
    for (const item of visiblePoints) {
      if (markerMapRef.current.has(item.id)) continue
      const marker = L.circleMarker(L.latLng(item.place.lat, item.place.lng), {
        radius: 6,
        weight: 1.5,
        color: 'rgba(20,24,32,.65)',
        fillColor: '#7cc4ff',
        fillOpacity: 0.95
      })
      marker.bindPopup(
        () => {
          const root = document.createElement('div')
          root.className = 'nm-popup'
          const image = document.createElement('img')
          image.src = MSM_HOST.sdk.photoUrl(item.file.filePath)
          image.alt = item.file.fileName
          const name = document.createElement('div')
          name.className = 'nm-preview-name'
          name.textContent = item.file.fileName
          const meta = document.createElement('div')
          meta.className = 'nm-preview-meta'
          const lines = [WORLDS[item.place.worldId]?.name ?? worldLabel(item.place.worldId)]
          lines.push(`坐标 ${formatCoord(item.place.lng)}, ${formatCoord(item.place.lat)}`)
          if (item.point.taken) {
            lines.push(
              `游戏时间 第 ${item.point.taken.day} 天 ${clock(item.point.taken.hour, item.point.taken.minute)}`
            )
          }
          meta.textContent = lines.join(String.fromCharCode(10))
          meta.style.whiteSpace = 'pre-line'
          if (item.place.worldId !== CICIA_WORLD_ID) {
            const button = document.createElement('button')
            button.type = 'button'
            button.className = 'nm-btn'
            button.textContent = '在暖暖地图打开'
            button.addEventListener('click', () => {
              const url = `https://myl.nuanpaper.com/tools/map?lat=${item.place.lat}&lng=${item.place.lng}&worldId=${officialWorldIdOf(item.place.worldId)}&zoom=6`
              window.open(url, '_blank', 'noopener')
            })
            root.append(image, name, meta, button)
          } else {
            root.append(image, name, meta)
          }
          return root
        },
        { maxWidth: 280, minWidth: 220 }
      )
      marker.on('click', () => marker.openPopup())
      marker.addTo(layer)
      markerMapRef.current.set(item.id, marker)
    }
  }, [visiblePoints, mapVersion])

  useEffect(() => {
    const map = mapRef.current
    if (!map || visiblePoints.length === 0) return
    const key = `${mapKey}|${fitTick}`
    if (key === fitKeyRef.current) return
    fitKeyRef.current = key
    fitToPoints(map, [], currentWorld)
  }, [mapVersion, fitTick, mapKey, visiblePoints, currentWorld])

  useEffect(() => {
    // 只有世界 1 按区域分组；其余世界的地点全部平铺
    if (!currentWorld || currentWorld.id !== 1 || currentWorld.regions.length === 0) return
    const groups = [...new Set(currentWorld.regions.map((region) => region.group))]
    if (groups.length > 0 && !groups.includes(regionGroup)) setRegionGroup(groups[0] ?? '')
  }, [currentWorld, regionGroup])

  const regions = currentWorld?.regions ?? []
  const effectiveGroup = currentWorld?.id === 1 ? regionGroup : ''
  const regionChips = effectiveGroup
    ? regions.filter((region) => region.group === effectiveGroup)
    : regions

  const selectArea = (area: { worldId: number; group: string }): void => {
    setWorld(area.worldId)
    if (area.group) setRegionGroup(area.group)
  }

  const flyToRegion = (name: string, lat: number, lng: number): void => {
    const map = mapRef.current
    if (!map) return
    setActiveRegion(name)
    map.setView(L.latLng(lat, lng), Math.min(6, map.getMaxZoom()))
  }

  return (
    <div className="nm-root">
      <header className="nm-head">
        <div>
          <div className="nm-title">足迹地图</div>
          <div className="nm-sub">
            已解析 {pointIds.length} 张照片的坐标
            {worldsInPoints.length > 1 ? ` · ${worldsInPoints.length} 个世界` : ''}
            {resolved.unlocated > 0 ? ` · ${resolved.unlocated} 张无法定位（缺世界底图）` : ''}
          </div>
        </div>
        <div className="nm-controls">
          <button
            className="nm-btn"
            type="button"
            disabled={typeof world !== 'number'}
            onClick={() => setFitTick((n) => n + 1)}
          >
            重置视图
          </button>
          <button
            className="nm-btn"
            type="button"
            disabled={scanning}
            onClick={() => setRefreshTick((n) => n + 1)}
          >
            {scanning ? '解析中…' : '重新扫描'}
          </button>
          {scanning && progress.total > 0 && (
            <span className="nm-progress">
              {progress.done}/{progress.total}
            </span>
          )}
        </div>
      </header>

      {(areas.length > 1 || regionChips.length > 0) && (
        <div className="nm-regions">
          {areas.length > 1 && (
            <Segmented
              items={areaItems}
              value={typeof world === 'number' ? `${world}:${effectiveGroup}` : ''}
              onSelect={(key) => {
                const area = areas.find((item) => item.key === key)
                if (area) selectArea(area)
              }}
            />
          )}
          {regionChips.length > 0 && (
            <div className="nm-region-list">
              {regionChips.map((region) => (
                <button
                  key={region.name}
                  type="button"
                  className={`nm-region${activeRegion === region.name ? ' on' : ''}`}
                  onClick={() => flyToRegion(region.name, region.lat, region.lng)}
                >
                  {region.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {decoder === 'missing' && (
        <div className="nm-notice">
          <span>
            <strong>未检测到可用的「Nikki 解码器」插件</strong>，无法解析新照片的坐标
            {pointIds.length > 0 ? '；当前显示的是上次缓存的位置。' : '。'}
            安装并启用后点「重新扫描」。
          </span>
        </div>
      )}
      {mapError && <p className="nm-hint">{mapError}</p>}
      {error && <p className="nm-hint">{error}</p>}

      <div className="nm-body">
        <div className="nm-wrap">
          {typeof world === 'number' ? (
            <div ref={mapElRef} className="nm-map" />
          ) : (
            <div className="nm-map-empty">正在确定地图世界…</div>
          )}
          {typeof world === 'number' && (
            <div className="nm-attribution">
              底图：{currentWorld?.name ?? worldLabel(world)}
              {world === 1 ? ' · 含多个地区' : ''} · 版权归叠纸游戏所有
            </div>
          )}
        </div>
      </div>

      <p className="nm-hint">
        拖动平移，滚轮缩放，点击圆点预览照片。上方胶囊切换区域，下方胶囊跳转具体地点；坐标来自游戏截图内嵌数据。
      </p>
    </div>
  )
}

export function activate(ctx: PluginContext): void {
  const BoundPage = (): ReactElement => <MapPage ctx={ctx} />
  ctx.registerPage({
    id: 'nikki:map',
    title: '足迹地图',
    component: BoundPage,
    menu: { label: '足迹地图', order: 120, icon: 'map' }
  })
}
