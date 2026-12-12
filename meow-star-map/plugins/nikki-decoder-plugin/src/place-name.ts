import {
  CICIA_AFFINE,
  CICIA_HALF,
  CICIA_INDOOR,
  CICIA_WORLD_ID,
  PLACE_LABELS,
  PLACE_MAP_SIZE,
  PLACE_TRANSFORM,
  PLACE_WORLD_NAMES
} from './places.generated'

function normalizeAxis(value: number, bias: number, mapSize: number): number {
  if (!Number.isFinite(mapSize) || mapSize <= 0) return value
  const shifted = (((value + bias) % mapSize) + mapSize) % mapSize
  return shifted - bias
}

function nearestPlace(worldId: number, lat: number, lng: number): string | null {
  const labels = PLACE_LABELS[worldId]
  if (!labels || labels.length === 0) return null
  let best: string | null = null
  let bestDistance = Infinity
  for (const label of labels) {
    const distance = (label.lat - lat) ** 2 + (label.lng - lng) ** 2
    if (distance < bestDistance) {
      bestDistance = distance
      best = label.name
    }
  }
  return best
}

function withWorld(worldId: number, lat: number, lng: number): string | null {
  const worldName = PLACE_WORLD_NAMES[worldId] ?? ''
  const place = nearestPlace(worldId, lat, lng)
  if (place && worldName && place !== worldName) return `${worldName} · ${place}`
  return place ?? worldName ?? null
}

function ciciaFromOutdoor(x: number, y: number): { lat: number; lng: number } | null {
  const px = x / 100
  const py = y / 100
  const localX = CICIA_AFFINE.cos * px - CICIA_AFFINE.sin * py + CICIA_AFFINE.tx
  const localY = CICIA_AFFINE.sin * px + CICIA_AFFINE.cos * py + CICIA_AFFINE.ty
  if (Math.abs(localX) > CICIA_HALF || Math.abs(localY) > CICIA_HALF) return null
  return { lat: localY + CICIA_HALF, lng: localX + CICIA_HALF }
}

/** 把解码出的世界与游戏坐标换算成「世界 · 地点名」；无法识别时返回 null（调用方回退坐标） */
export function placeNameFor(worldId: number | null, x: number, y: number): string | null {
  if (worldId === null) return null
  const indoor = CICIA_INDOOR[worldId]
  if (indoor) return withWorld(CICIA_WORLD_ID, indoor.y + CICIA_HALF, indoor.x + CICIA_HALF)
  if (worldId === 1) {
    const world1Coords = PLACE_TRANSFORM[1]
    const world1Size = PLACE_MAP_SIZE[1]
    if (world1Coords && world1Size && x > world1Size - world1Coords.xBias) {
      const cicia = ciciaFromOutdoor(x, y)
      if (cicia) return withWorld(CICIA_WORLD_ID, cicia.lat, cicia.lng)
    }
  }
  const transform = PLACE_TRANSFORM[worldId]
  if (!transform) return PLACE_WORLD_NAMES[worldId] ?? null
  const mapSize = PLACE_MAP_SIZE[worldId] ?? 0
  const nx = normalizeAxis(x, transform.xBias, mapSize)
  const ny = normalizeAxis(y, transform.yBias, mapSize)
  const lng = nx * transform.xScale + transform.xBias
  const lat = ny * transform.yScale + transform.yBias
  return withWorld(worldId, lat, lng)
}
