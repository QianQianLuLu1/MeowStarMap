// 生成 src/places.generated.ts：地名与坐标换算参数
// 数据源：plugins/nikki-map-plugin 的 maps.generated.ts 与 map-config.json（避免两份数据漂移）
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const mapSrc = join(here, '../../nikki-map-plugin/src')
const mapsText = readFileSync(join(mapSrc, 'maps.generated.ts'), 'utf8')
const arrStart = mapsText.indexOf('BUNDLED_WORLDS')
const start = mapsText.indexOf('[', arrStart)
const end = mapsText.lastIndexOf(']') + 1
const worlds = eval(mapsText.slice(start, end))
const config = JSON.parse(readFileSync(join(mapSrc, 'map-config.json'), 'utf8'))

const names = {}
const mapSizes = {}
const labels = {}
for (const world of worlds) {
  names[world.id] = world.name
  mapSizes[world.id] = world.mapSize
  labels[world.id] = world.labels.map((label) => ({
    name: label.name,
    lat: Number(label.lat.toFixed(2)),
    lng: Number(label.lng.toFixed(2))
  }))
}

const transform = {}
for (const world of config.worlds) {
  const id = Number(world.worldId)
  if (!labels[id] || labels[id].length === 0) continue
  transform[id] = world.coordinate
}

const out = `// 由 scripts/build-places.mjs 生成，请勿手改
// 数据源：plugins/nikki-map-plugin/src 的 maps.generated.ts 与 map-config.json
export interface PlaceLabel {
  name: string
  lat: number
  lng: number
}

export const PLACE_WORLD_NAMES: Record<number, string> = ${JSON.stringify(names, null, 2)}

export const PLACE_MAP_SIZE: Record<number, number> = ${JSON.stringify(mapSizes, null, 2)}

export const PLACE_TRANSFORM: Record<
  number,
  { xScale: number; yScale: number; xBias: number; yBias: number }
> = ${JSON.stringify(transform, null, 2)}

export const PLACE_LABELS: Record<number, PlaceLabel[]> = ${JSON.stringify(labels, null, 2)}

// 西西亚：与 nikki-map-plugin/src/index.tsx 的 CICIA_* 常量保持一致
export const CICIA_WORLD_ID = 90000001
export const CICIA_HALF = 16875 / 2
export const CICIA_AFFINE = { cos: 2.2309527, sin: 0.1016958, tx: -12035.4383, ty: 5662.4991 }
export const CICIA_INDOOR: Record<number, { x: number; y: number }> = {
  12000049: { x: 3925, y: -3192 },
  12000052: { x: 5560, y: -3387 }
}
`

writeFileSync(join(here, '../src/places.generated.ts'), out)
console.log(
  `已生成 places.generated.ts：${Object.keys(labels).length} 个世界、${Object.values(labels).reduce((sum, list) => sum + list.length, 0)} 个地点`
)
