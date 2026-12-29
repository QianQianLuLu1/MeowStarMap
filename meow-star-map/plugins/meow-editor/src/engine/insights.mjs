import {FILTER_NAMES,LIGHT_NAMES} from '../cameraNames.js'
// Only the aggregate and gallery IDs leave the worker. Paths, UIDs and EXIF payloads stay local.
import {gamePhoto} from '../game.js'
const pad = n => String(n).padStart(2, '0')
const byCount = (a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN')
const top = (map, n = 20) => [...map].sort(byCount).slice(0, n)
const clean = value => value == null ? '' : String(value).trim().slice(0, 100)

function dateKey(value) {
  if (!value) return null
  if (typeof value === 'string') {
    const exif = /^(\d{4})[:-](\d\d)[:-](\d\d)(?:$| )/.exec(value)
    if (exif) {
      const [, year, month, day] = exif
      const d = new Date(+year, Number(month) - 1, +day)
      return d.getFullYear() === +year && d.getMonth() + 1 === +month && d.getDate() === +day
        ? [year, month, day].join('-') : null
    }
  }
  const d = new Date(value)
  if (!Number.isFinite(d.getTime()) || d.getFullYear() < 1000 || d.getFullYear() > 9999) return null
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-')
}

function add(map, value) {
  const key = clean(value)
  if (key) map.set(key, (map.get(key) || 0) + 1)
}

function recordPlace(map, key, name, day, id) {
  if (!map.has(key)) map.set(key, { key, name, first: null, count: 0, ids: [] })
  const entry = map.get(key)
  entry.count++
  if (day && (!entry.first || day < entry.first)) entry.first = day
  entry.ids.push(id)
}

// Keep game worlds apart. In each one, use a uniform square grid in the game's XY space.
function worldGrid(world) {
  const bins = new Map()
  const size = Math.max(1, (world.x1 - world.x0) / 27, (world.y1 - world.y0) / 13)
  const cx = (world.x1 + world.x0) / 2
  const cy = (world.y1 + world.y0) / 2
  for (const [x, y, label, id] of world.points) {
    const col = Math.max(0, Math.min(27, Math.round(13.5 + (x - cx) / size)))
    const row = Math.max(0, Math.min(13, Math.round(6.5 + (y - cy) / size)))
    const key = 28 * row + col
    if (!bins.has(key)) bins.set(key, [col, row, 0, label, id, Math.round(x), Math.round(y)])
    bins.get(key)[2]++
  }
  return { key: world.key, name: world.name, count: world.points.length, bins: [...bins.values()] }
}

function localHour(value){
  if(typeof value==='string'){
    const m=/^\d{4}[:-]\d\d[:-]\d\d(?:$| (\d\d):)/.exec(value)
    if(m)return m[1]!=null&&Number(m[1])<24?Number(m[1]):null
  }
  if(value==null)return null
  const date=new Date(value)
  return Number.isFinite(date.getTime())?date.getHours():null
}
function collectPeriod(periods,key,file,game,time,tone){
  if(!periods.has(key))periods.set(key,{count:0,photos:0,videos:0,favorites:0,sourceId:file.id,
    hours:Array(24).fill(0),regions:new Map(),outfits:new Map(),tags:new Map(),colors:new Map(),albums:new Map()})
  const p=periods.get(key)
  p.count++
  if(file.isFavorite??file.favorite)p.favorites++
  if(file.fileType==='image')p.photos++
  else p.videos++
  if(time!=null)p.hours[time]++
  if(game)add(p.regions,game.place||game.city)
  if(/^#[a-f0-9]{6}$/i.test(tone))add(p.colors,tone)
  add(p.outfits,file.outfit)
  const album=({screenshot:'截图',selfiephoto:'自拍',profilephoto:'头像',posephoto:'摆拍',photostudio:'摄影棚',nikkiphotos_highquality:'高清照片',nikkiphotos_lowquality:'普通照片'})[String(file.albumKey||'').toLowerCase()]
  if(typeof album==='string')add(p.albums,album)
  for(const tag of new Set(file.tags||[]))add(p.tags,tag)
}
function packPeriods(map){
  return Object.fromEntries([...map].map(([key,p])=>[key,{...p,outfitKinds:p.outfits.size,
    regions:top(p.regions,8),outfits:top(p.outfits,8),tags:top(p.tags,10),colors:top(p.colors,6),albums:top(p.albums,6)}]))
}

export async function aggregate(rows, omitted={}) {
  const periods=new Map()
  const tags = new Map(), devices = new Map(), focal = new Map(), apertures = new Map()
  const filters=new Map(),lights=new Map()
  const weather = new Map(), outfits = new Map(), days = new Map(), months = new Map()
  const places = new Map(), worlds = new Map(), earth = new Map()
  let favorites = 0, images = 0, videos = 0, gameShots = 0, gpsShots = 0, exifShots = 0
  const skipped={missing:0,corrupted:0,readFailed:0,...omitted}
  let datedByFile = 0, decodeFailed=0
  for (const { file, decoded, metadata, gps, decodeError, tone } of rows) {
    if (!file || file.isDeleted || file.deleted) continue
    if (file.isMissing) { skipped.missing++; continue }
    if (file.isCorrupted) { skipped.corrupted++; continue }
    if(decodeError)decodeFailed++
    const game=gamePhoto(decoded)
    const image = file.fileType === 'image'
    if (image) images++
    else videos++
    if (file.isFavorite ?? file.favorite) favorites++
    const exif = metadata?.exif
    const takenAt = dateKey(exif?.takenAt)
    const day = takenAt || dateKey(file.createdAt) || dateKey(file.modifiedAt)
    if (day) {
      const hour=localHour(takenAt?exif.takenAt:dateKey(file.createdAt)?file.createdAt:file.modifiedAt)
      for(const key of [day.slice(0,4),day.slice(0,7)])collectPeriod(periods,key,file,game,hour,tone)
      if (!takenAt) datedByFile++
      if (!days.has(day)) days.set(day, [day, 0, []])
      const entry = days.get(day)
      entry[1]++
      if (image) entry[2].push(file.id)
      add(months, day.slice(0, 7))
    }
    for (const tag of new Set(file.tags || [])) add(tags, tag)
    add(outfits, file.outfit)
    if (!image) continue
    if (exif) exifShots++
    if (game) gameShots++
    const device = clean(exif?.model) || clean(exif?.make)
    add(devices, device || (game ? '游戏相机' : ''))
    const length = Number.parseFloat(game?.camera?.focalLength ?? exif?.focalLength)
    if (length > 0 && Number.isFinite(length)) add(focal, Math.round(length) + ' mm')
    const aperture = clean(game?.camera?.aperture || exif?.aperture).replace(/^f\s*\/?\s*/i, '')
    if (aperture) add(apertures, 'f/' + aperture)
    const cam=game?.camera
    if(cam?.filterId!=null)add(filters,Object.hasOwn(FILTER_NAMES,cam.filterId)?FILTER_NAMES[cam.filterId]:String(cam.filterId))
    if(cam?.lightId!=null)add(lights,Object.hasOwn(LIGHT_NAMES,cam.lightId)?LIGHT_NAMES[cam.lightId]:String(cam.lightId))
    if (game?.weather != null) add(weather, '天气 ' + game.weather)

    const name = clean(game?.place || game?.city)
    const worldId = clean(game?.worldId) || 'unknown'
    if (name) recordPlace(places, 'game:' + worldId + ':' + name, name, day, file.id)
    const { x, y } = game?.location || {}
    if (Number.isFinite(x) && Number.isFinite(y) && worldId !== 'unknown') {
      if (!worlds.has(worldId)) worlds.set(worldId, {
        key: worldId, name: clean(game?.city) || '世界 ' + worldId,
        x0: x, x1: x, y0: y, y1: y, points: []
      })
      const world = worlds.get(worldId)
      world.x0 = Math.min(world.x0, x)
      world.x1 = Math.max(world.x1, x)
      world.y0 = Math.min(world.y0, y)
      world.y1 = Math.max(world.y1, y)
      world.points.push([x, y, name, file.id])
    }
    const { latitude, longitude } = gps || {}
    if (Number.isFinite(latitude) && Number.isFinite(longitude)
      && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) {
      gpsShots++
      // Quantize coordinates here so neither UI nor cache retain exact EXIF location.
      const lat = Math.round(latitude * 10) / 10, lon = Math.round(longitude * 10) / 10
      const label = Math.abs(lat).toFixed(1) + '°' + (lat < 0 ? 'S' : 'N') + '  '
        + Math.abs(lon).toFixed(1) + '°' + (lon < 0 ? 'W' : 'E')
      const key = 'gps:' + lat + ',' + lon
      recordPlace(places, key, label, day, file.id)
      if (!earth.has(key)) earth.set(key, [lat, lon, 0, label, file.id])
      earth.get(key)[2]++
    }
  }
  return {
    periods:packPeriods(periods),generatedAt: Date.now(), images, videos, favorites, gameShots, gpsShots, exifShots, datedByFile, skipped, decodeFailed,
    missing: skipped.missing + skipped.corrupted + skipped.readFailed,
    days: [...days.values()].sort((a, b) => a[0].localeCompare(b[0])),
    months: [...months].sort((a, b) => a[0].localeCompare(b[0])),
    tags: top(tags, 52), devices: top(devices), weather: top(weather), focal: top(focal),
    filters:top(filters),lights:top(lights),
    apertures: top(apertures), outfits: top(outfits),
    worlds: [...worlds.values()].map(worldGrid).sort((a, b) => b.count - a.count),
    earth: [...earth.values()].sort((a, b) => b[2] - a[2]),
    places: [...places.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'))
  }
}
