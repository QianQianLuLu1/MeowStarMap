import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import exifr from 'exifr'
import { placeNameFor } from './place-name'

const require = createRequire(import.meta.url)
interface KoffiLibrary {
  func(name: string, result?: unknown, args?: unknown[]): FfiFunction
  unload(): void
}
interface KoffiApi {
  load(file: string): KoffiLibrary
  struct(name: string, members: Record<string, unknown>): unknown
  pointer(type: string): unknown
  decode(pointer: unknown, type: string, length: number): unknown
}
const koffi = require('koffi') as KoffiApi

const EXPECTED_ABI_VERSION = 1
const MAX_FILE_SIZE = 10 * 1024 * 1024
const BASE_DIR = path.dirname(fileURLToPath(import.meta.url))
const DLL_PATH = [path.join(BASE_DIR, 'lib', 'nuan5_decryption.dll'), path.join(BASE_DIR, '..', 'lib', 'nuan5_decryption.dll')].find((candidate) => existsSync(candidate))

const STATUS_MESSAGES: Record<number, string> = {
  0: '成功',
  1: '空指针',
  2: '数据长度不是 16 的倍数',
  3: 'Base64 解码失败',
  4: '未找到起始标记',
  5: '未找到结束标记',
  6: 'IO 错误',
  7: 'UTF-8 非法',
  8: '搭配码无效',
  9: 'UID 不是数字串',
  10: '网络错误',
  11: '家园码无效',
  12: '反序列化失败'
}

interface CBytes {
  data: unknown
  len: number
  cap: number
}

interface MediaResult {
  status: number
  bytes: CBytes
}

interface DecodedExif {
  make: string | null
  model: string | null
  lens: string | null
  iso: number | null
  aperture: string | null
  exposureTime: string | null
  focalLength: string | null
  takenAt: string | null
}

/** 与宿主 media:get-metadata 的 EXIF 字段与格式保持一致 */
const EXIF_KEYS = [
  'Make',
  'Model',
  'LensModel',
  'ISO',
  'FNumber',
  'ExposureTime',
  'FocalLength',
  'DateTimeOriginal'
] as const

function exifText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null
  if (typeof value === 'number') return String(value)
  return null
}

function exifExposure(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
  if (value >= 1) return `${Math.round(value * 10) / 10}s`
  return `1/${Math.max(1, Math.round(1 / value))}s`
}

function normalizeExif(raw: Record<string, unknown> | null | undefined): DecodedExif | null {
  if (!raw) return null
  const exif: DecodedExif = {
    make: exifText(raw.Make),
    model: exifText(raw.Model),
    lens: exifText(raw.LensModel),
    iso: typeof raw.ISO === 'number' ? raw.ISO : null,
    aperture:
      typeof raw.FNumber === 'number'
        ? `f/${Math.round(raw.FNumber * 10) / 10}`
        : exifText(raw.FNumber),
    exposureTime: exifExposure(raw.ExposureTime),
    focalLength:
      typeof raw.FocalLength === 'number'
        ? `${Math.round(raw.FocalLength)}mm`
        : exifText(raw.FocalLength),
    takenAt:
      raw.DateTimeOriginal instanceof Date
        ? raw.DateTimeOriginal.toISOString()
        : exifText(raw.DateTimeOriginal)
  }
  return Object.values(exif).some((value) => value !== null) ? exif : null
}

async function readExif(fileData: Buffer): Promise<DecodedExif | null> {
  try {
    const raw = await exifr.parse(fileData, EXIF_KEYS as unknown as string[])
    return normalizeExif(raw as Record<string, unknown> | null)
  } catch {
    return null
  }
}

interface DecodedPhoto {
  uid: string
  worldId: number | null
  taken: { day: number; hour: number; minute: number; second: number } | null
  location: { x: number; y: number; z: number } | null
  weather: number | null
  photoMode: number | null
  multiplayer: boolean
  edited: boolean
  /** 「世界 · 地点」完整地点名；缺少世界或坐标、或离线地图未收录时为 null */
  place: string | null
  /** 城市粒度（世界名，如 西西亚、蜗牛城）；无坐标时为 null */
  city: string | null
  camera: {
    focalLength: number
    /** 照片里保存的 f 值文本（如 f/1.4）；旧格式没有该字段时为 null */
    aperture: string | null
    /** 照片里保存的晕影强度 0～1 */
    vignette: number | null
    filterId: string | null
    filterStrength: number | null
    lightId: string | null
    lightStrength: number | null
    rotation: number
    yaw: number
    pitch: number
    zoom: number
    position: { x: number; y: number; z: number } | null
  } | null
}

interface LibraryItem {
  id: number
  filePath: string
  fileType: string
  modifiedAt: string
}

interface BackgroundContext {
  manifest: { name: string }
  log(level: 'info' | 'warn' | 'error', message: string): void
  handlers: { register(name: string, handler: (payload: unknown) => unknown | Promise<unknown>): void }
  library: { get(id: number): Promise<LibraryItem | null> }
}

type FfiFunction = (...args: unknown[]) => unknown
type AnyFn = FfiFunction

let fns:
  | {
      mediaDecrypt: AnyFn
      mediaDecodeFileBytesUnchecked: AnyFn
      mediaKeyCameraParam: AnyFn
      mediaKeyFromStr: AnyFn
      freeMediaKey: AnyFn
      freeCBytes: AnyFn
    }
  | null = null

let mutexChain: Promise<unknown> = Promise.resolve()
function withMutex<T>(task: () => T | Promise<T>): Promise<T> {
  const next = mutexChain.then(task)
  mutexChain = next.catch(() => {})
  return next
}

function ensureDll(): NonNullable<typeof fns> {
  if (fns) return fns
  if (!DLL_PATH) throw new Error('未找到 nuan5_decryption.dll')
  const loaded = koffi.load(DLL_PATH)
  const abi = (loaded.func('abi_version', 'uint32_t', []) as AnyFn)() as number
  if (abi !== EXPECTED_ABI_VERSION) {
    loaded.unload()
    throw new Error(`解码库 ABI 不匹配：${abi}（需要 ${EXPECTED_ABI_VERSION}）`)
  }
  const CBytesStruct = koffi.struct('NikCbBytes', {
    data: koffi.pointer('uint8_t'),
    len: 'size_t',
    cap: 'size_t'
  })
  const MediaStruct = koffi.struct('NikMediaResult', { status: 'uint32_t', bytes: CBytesStruct })
  fns = {
    mediaDecrypt: loaded.func('media_decrypt', MediaStruct, [
      koffi.pointer('uint8_t'),
      'size_t',
      koffi.pointer('void')
    ]) as AnyFn,
    mediaDecodeFileBytesUnchecked: loaded.func('media_decode_file_bytes_unchecked', MediaStruct, [
      koffi.pointer('uint8_t'),
      'size_t',
      koffi.pointer('uint8_t'),
      'size_t',
      koffi.pointer('void')
    ]) as AnyFn,
    mediaKeyCameraParam: loaded.func('media_key_camera_param', koffi.pointer('void'), []) as AnyFn,
    mediaKeyFromStr: loaded.func('media_key_from_str', koffi.pointer('void'), ['string']) as AnyFn,
    freeMediaKey: loaded.func('free_media_key', 'void', [koffi.pointer('void')]) as AnyFn,
    freeCBytes: loaded.func('free_c_bytes', 'void', [CBytesStruct]) as AnyFn
  }
  return fns
}

function readBytes(bytes: CBytes): Buffer {
  if (!bytes.data || bytes.len === 0) return Buffer.alloc(0)
  return Buffer.from(koffi.decode(bytes.data, 'uint8_t', bytes.len) as number[])
}

function pick(obj: Record<string, unknown> | null, ...keys: string[]): unknown {
  if (!obj) return undefined
  for (const key of keys) {
    if (obj[key] !== undefined) return obj[key]
  }
  return undefined
}

function num(value: unknown): number {
  return typeof value === 'number' ? value : typeof value === 'string' ? Number(value) || 0 : 0
}

function numOrNull(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

export function extractUidFromPath(filePath: string): string | null {
  const segments = filePath.replace(/\\/g, '/').split('/')
  for (let i = segments.length - 2; i >= 0; i -= 1) {
    if (/^\d{9,16}$/.test(segments[i])) return segments[i]
  }
  return null
}

function normalizeParamId(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed && trimmed !== 'None' ? trimmed : null
  }
  if (typeof value === 'number' && Number.isFinite(value) && value !== 0) return String(value)
  return null
}

function toCamera(text: string) {
  // 解密结果尾部有 NUL 填充，直接 JSON.parse 会整体失败
  const trimmed = text.replace(/[\u0000\s]+$/, '')
  let arr: unknown[]
  try {
    if (trimmed.startsWith('{')) {
      const camera = (JSON.parse(trimmed) as Record<string, unknown>).camera
      if (!Array.isArray(camera)) return null
      arr = camera
    } else if (trimmed.startsWith('[')) {
      const parsed = JSON.parse(trimmed) as unknown
      if (!Array.isArray(parsed)) return null
      arr = parsed
    } else {
      arr = trimmed.split(',').map((value) => value.trim())
    }
  } catch {
    return null
  }
  if (arr.length < 31) return null
  return arr
}

function parsePhotoJson(text: string): Record<string, unknown> {
  if (!text) return {}
  // 游戏侧 JSON 的 InteractivePhoto 用 [:id:bool,...] 映射，且 payload 尾部有 NUL 填充
  const normalized = text.replace(/\[:([^\]]*)\]/g, (_, inner: string) => {
    const entries = inner
      .split(',')
      .filter(Boolean)
      .map((pair) => {
        const split = pair.indexOf(':')
        if (split < 0) return null
        const key = pair.slice(0, split).trim().replace(/^"|"$/g, '')
        return `${JSON.stringify(key)}:${pair.slice(split + 1).trim()}`
      })
      .filter((entry): entry is string => entry !== null)
    return `{${entries.join(',')}}`
  })
  const start = normalized.indexOf('{')
  if (start < 0) return {}
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < normalized.length; index += 1) {
    const char = normalized[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
    } else if (char === '{' || char === '[') {
      depth += 1
    } else if (char === '}' || char === ']') {
      depth -= 1
      if (depth === 0) {
        try {
          return JSON.parse(normalized.slice(start, index + 1)) as Record<string, unknown>
        } catch {
          return {}
        }
      }
    }
  }
  try {
    return JSON.parse(normalized) as Record<string, unknown>
  } catch {
    return {}
  }
}

function buildPhoto(uid: string, photoText: string, cameraArr: unknown[] | null): DecodedPhoto {
  const json = parsePhotoJson(photoText)
  const social = pick(json, 'social_photo', 'socialPhoto', 'SocialPhoto')
  const socialPhoto =
    typeof social === 'object' && social !== null ? (social as Record<string, unknown>) : null
  const photoInfoRaw = socialPhoto ? pick(socialPhoto, 'photo_info', 'photoInfo', 'PhotoInfo') : null
  const photoInfo =
    typeof photoInfoRaw === 'object' && photoInfoRaw !== null
      ? (photoInfoRaw as Record<string, unknown>)
      : null

  const timeRaw = socialPhoto ? pick(socialPhoto, 'time', 'Time') : null
  const time =
    typeof timeRaw === 'object' && timeRaw !== null ? (timeRaw as Record<string, unknown>) : null
  const taken = time
    ? {
        day: num(pick(time, 'day', 'Day')),
        hour: num(pick(time, 'hour', 'Hour')),
        minute: num(pick(time, 'min', 'minute', 'Min', 'Minute')),
        second: num(pick(time, 'sec', 'second', 'Sec', 'Second'))
      }
    : null

  const trackRaw = socialPhoto ? pick(socialPhoto, 'TrackInfo', 'track_info', 'trackInfo') : null
  const track =
    typeof trackRaw === 'object' && trackRaw !== null && !Array.isArray(trackRaw)
      ? (trackRaw as Record<string, unknown>)
      : null
  const worldRaw = track ? numOrNull(pick(track, 'WorldID', 'world_id', 'worldId')) : null
  const worldId = worldRaw !== null && Number.isSafeInteger(worldRaw) && worldRaw > 0 ? worldRaw : null

  const location = photoInfo
    ? {
        x: num(pick(photoInfo, 'nikki_loc_x', 'nikkiLocX')),
        y: num(pick(photoInfo, 'nikki_loc_y', 'nikkiLocY')),
        z: num(pick(photoInfo, 'nikki_loc_z', 'nikkiLocZ'))
      }
    : null

  const normalRaw = pick(json, 'normal_photo_info', 'normalPhotoInfo', 'NormalPhotoInfo')
  const normal =
    typeof normalRaw === 'object' && normalRaw !== null && !Array.isArray(normalRaw)
      ? (normalRaw as Record<string, unknown>)
      : null
  const photoMode = normal ? numOrNull(pick(normal, 'photo_mode', 'photoMode', 'PhotoMode')) : null

  const weatherRaw = socialPhoto ? pick(socialPhoto, 'weather_type', 'weatherType', 'WeatherType') : null
  const weather = numOrNull(weatherRaw)

  const multiplayer = !!pick(json, 'multi_player_handler', 'multiPlayerHandler', 'MultiPlayerHandler')
  const edited = !!pick(json, 'edit_photo_handler', 'editPhotoHandler', 'EditPhotoHandler')

  let camera: DecodedPhoto['camera'] = null
  if (cameraArr) {
    const cameraLoc = photoInfo
      ? {
          x: num(pick(photoInfo, 'camera_actor_loc_x', 'cameraActorLocX')),
          y: num(pick(photoInfo, 'camera_actor_loc_y', 'cameraActorLocY')),
          z: num(pick(photoInfo, 'camera_actor_loc_z', 'cameraActorLocZ'))
        }
      : null
    let zoom = 0
    if (location && cameraLoc) {
      const distance = Math.sqrt(
        (location.x - cameraLoc.x) ** 2 + (location.y - cameraLoc.y) ** 2 + (location.z - cameraLoc.z) ** 2
      )
      zoom = -0.0035 * distance + 6.45
    }
    const filterId =
      normalizeParamId(photoInfo ? pick(photoInfo, 'filterId', 'FilterId') : null) ??
      normalizeParamId(cameraArr[29])
    const lightId =
      normalizeParamId(photoInfo ? pick(photoInfo, 'lightId', 'LightId') : null) ??
      normalizeParamId(cameraArr[17])
    // CameraParams 的 focalLength 是 0～1 滑杆值，界面口径为 10～55mm；PhotoInfo 里有实际毫米值
    const focalFromInfo = photoInfo
      ? numOrNull(pick(photoInfo, 'cameraFocalLength', 'CameraFocalLength'))
      : null
    const rawFocal = num(cameraArr[14])
    const focalLength =
      focalFromInfo ?? (rawFocal >= 0 && rawFocal <= 1 ? 10 + rawFocal * 45 : rawFocal)
    const apertureRaw = photoInfo ? pick(photoInfo, 'apertureValue', 'ApertureValue') : null
    const aperture =
      typeof apertureRaw === 'string' && apertureRaw.trim() && apertureRaw.trim() !== 'None'
        ? apertureRaw.trim()
        : null
    camera = {
      focalLength,
      aperture,
      vignette: photoInfo
        ? numOrNull(pick(photoInfo, 'vignetteIntensity', 'VignetteIntensity'))
        : null,
      filterId,
      filterStrength: photoInfo
        ? numOrNull(pick(photoInfo, 'filterStrength', 'FilterStrength'))
        : numOrNull(cameraArr[30]),
      lightId,
      lightStrength: photoInfo
        ? numOrNull(pick(photoInfo, 'lightStrength', 'LightStrength'))
        : numOrNull(cameraArr[18]),
      rotation: photoInfo ? num(pick(photoInfo, 'camera_actor_rot_roll', 'cameraActorRotRoll')) : 0,
      yaw: photoInfo ? num(pick(photoInfo, 'camera_actor_rot_yaw', 'cameraActorRotYaw')) : 0,
      pitch: photoInfo ? num(pick(photoInfo, 'camera_actor_rot_pitch', 'cameraActorRotPitch')) : 0,
      zoom,
      position: cameraLoc
    }
  }
  const place =
    worldId !== null && location ? placeNameFor(worldId, location.x, location.y) : null
  const city = place ? place.split(' · ')[0] : null
  return { uid, worldId, taken, location, weather, photoMode, multiplayer, edited, place, city, camera }
}

/** 低清副本/系统截图本身不携带载荷：解出成功但所有字段为空 */
function isSparsePhoto(photo: DecodedPhoto): boolean {
  return (
    photo.worldId === null &&
    photo.taken === null &&
    photo.location === null &&
    photo.camera === null
  )
}

/** 游戏会为同一张照片另存高质版本；元数据只在 NikkiPhotos_HighQuality 里 */
async function findHighQualityCopy(filePath: string): Promise<string | null> {
  const dir = path.dirname(filePath)
  const base = path.basename(filePath)
  const dirName = path.basename(dir).toLowerCase()
  const candidates: string[] = []
  if (dirName.startsWith('nikkiphotos_')) {
    candidates.push(path.join(path.dirname(dir), 'NikkiPhotos_HighQuality', base))
  } else if (dirName === 'screenshot') {
    const root = path.join(path.dirname(dir), 'Saved', 'GamePlayPhotos')
    const accounts = await fsp.readdir(root).catch(() => [] as string[])
    for (const account of accounts) {
      candidates.push(path.join(root, account, 'NikkiPhotos_HighQuality', base))
    }
  }
  for (const candidate of candidates) {
    if (candidate === filePath) continue
    const stat = await fsp.stat(candidate).catch(() => null)
    if (stat?.isFile() && stat.size <= MAX_FILE_SIZE) return candidate
  }
  return null
}

type DecodeAttempt =
  | { ok: true; photo: DecodedPhoto }
  | { ok: false; status: number }

async function decodeOne(ctx: BackgroundContext, id: number, uidOverride?: string) {
  const item = await ctx.library.get(id)
  if (!item) return { ok: false as const, error: '媒体不存在', exif: null }
  if (item.fileType !== 'image') return { ok: false as const, error: '仅支持图片', exif: null }
  const stat = await fsp.stat(item.filePath).catch(() => null)
  if (!stat) return { ok: false as const, error: '文件不可读', exif: null }
  if (stat.size > MAX_FILE_SIZE) {
    return { ok: false as const, error: '文件超过 10MB 上限', exif: null }
  }
  const fileData = await fsp.readFile(item.filePath).catch(() => null)
  if (!fileData) return { ok: false as const, error: '文件不可读', exif: null }
  const exif = await readExif(fileData)

  // 低清副本解不出数据时改用同名高质照片；两者是同一张照片，只差分辨率与载荷
  const siblingPath = await findHighQualityCopy(item.filePath)
  const siblingData = siblingPath ? await fsp.readFile(siblingPath).catch(() => null) : null

  const uid =
    (uidOverride && /^\d{9,16}$/.test(uidOverride) ? uidOverride : null) ??
    extractUidFromPath(item.filePath) ??
    // 系统截图路径不含 UID 目录，用高质副本的路径反推
    (siblingPath ? extractUidFromPath(siblingPath) : null)
  if (!uid) {
    return { ok: false as const, error: '无法从路径识别 UID（可在插件参数中手动指定）', exif }
  }

  return withMutex(async () => {
    const api = ensureDll()
    const camKey = api.mediaKeyCameraParam() as unknown
    if (!camKey) return { ok: false as const, error: '相机密钥创建失败', exif }

    const attempt = (buffer: Buffer, pathUid: string): DecodeAttempt => {
      let uidKey = api.mediaKeyFromStr(pathUid) as unknown
      const usedFallback = !uidKey
      if (!uidKey) uidKey = camKey
      try {
        const flag = Buffer.from([0xff, 0xd9])
        const first = api.mediaDecodeFileBytesUnchecked(
          flag,
          flag.length,
          buffer,
          buffer.length,
          uidKey
        ) as MediaResult
        let body = first.status === 0 ? readBytes(first.bytes) : null
        try {
          api.freeCBytes(first.bytes)
        } catch {
          /* ignore */
        }
        if (first.status !== 0 && !usedFallback) {
          const retry = api.mediaDecodeFileBytesUnchecked(
            flag,
            flag.length,
            buffer,
            buffer.length,
            camKey
          ) as MediaResult
          body = retry.status === 0 ? readBytes(retry.bytes) : null
          try {
            api.freeCBytes(retry.bytes)
          } catch {
            /* ignore */
          }
        }
        if (!body) return { ok: false, status: first.status }

        const photoText = body.toString('utf-8')
        const match = photoText.match(/"CameraParams":"([^"]+)"/)
        if (!match) return { ok: true, photo: buildPhoto(pathUid, photoText, null) }
        const b64 = Buffer.from(match[1].replace(/\\\//g, '/'), 'utf-8')
        const second = api.mediaDecrypt(b64, b64.length, camKey) as MediaResult
        let cameraText: string | null = null
        if (second.status === 0) {
          cameraText = readBytes(second.bytes).toString('utf-8')
        }
        try {
          api.freeCBytes(second.bytes)
        } catch {
          /* ignore */
        }
        return { ok: true, photo: buildPhoto(pathUid, photoText, cameraText ? toCamera(cameraText) : null) }
      } finally {
        try {
          if (uidKey !== camKey) api.freeMediaKey(uidKey)
        } catch {
          /* ignore */
        }
      }
    }

    try {
      const primary = attempt(fileData, uid)
      if (primary.ok && !isSparsePhoto(primary.photo)) {
        return { ok: true as const, photo: primary.photo, exif }
      }
      if (siblingData && siblingPath) {
        const siblingUid = extractUidFromPath(siblingPath) ?? uid
        const fallback = attempt(siblingData, siblingUid)
        if (fallback.ok && !isSparsePhoto(fallback.photo)) {
          return { ok: true as const, photo: fallback.photo, exif }
        }
      }
      if (primary.ok) return { ok: true as const, photo: primary.photo, exif }
      return {
        ok: false as const,
        status: primary.status,
        error: STATUS_MESSAGES[primary.status] ?? `解码失败（${primary.status}）`,
        exif
      }
    } finally {
      try {
        api.freeMediaKey(camKey)
      } catch {
        /* ignore */
      }
    }
  })
}

export function activate(ctx: BackgroundContext): void {
  const cache = new Map<number, { modifiedAt: string; result: unknown }>()

  ctx.handlers.register('info', () => {
    try {
      const abi = ensureDll()
      return { ok: true, abi: abi ? EXPECTED_ABI_VERSION : 0, platform: process.platform }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ctx.handlers.register('decode', async (payload) => {
    const input = (payload ?? {}) as { id?: unknown; uid?: unknown }
    const id = Number(input.id)
    if (!Number.isInteger(id) || id <= 0) return { ok: false, error: '缺少合法媒体 id' }
    const uid = typeof input.uid === 'string' ? input.uid : undefined
    try {
      const result = await decodeOne(ctx, id, uid)
      if (result.ok) {
        const item = await ctx.library.get(id)
        if (item) cache.set(id, { modifiedAt: item.modifiedAt, result })
      }
      return result
    } catch (error) {
      ctx.log('error', `解码失败：${String(error)}`)
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })

  ctx.handlers.register('decode-many', async (payload) => {
    const input = (payload ?? {}) as { ids?: unknown }
    const ids = Array.isArray(input.ids)
      ? input.ids.map(Number).filter((id) => Number.isInteger(id) && id > 0).slice(0, 200)
      : []
    if (ids.length === 0) return { results: [] }
    const results: Array<{
      id: number
      ok: boolean
      photo?: DecodedPhoto
      error?: string
      exif?: DecodedExif | null
    }> = []
    for (const id of ids) {
      const item = await ctx.library.get(id)
      const cached = cache.get(id)
      if (cached && item && cached.modifiedAt === item.modifiedAt) {
        results.push({ id, ...(cached.result as { ok: true; photo: DecodedPhoto }) })
        continue
      }
      try {
        const result = await decodeOne(ctx, id)
        if (result.ok) {
          if (item) cache.set(id, { modifiedAt: item.modifiedAt, result })
          results.push({ id, ok: true, photo: result.photo, exif: result.exif })
        } else {
          results.push({ id, ok: false, error: result.error, exif: result.exif })
        }
      } catch (error) {
        results.push({ id, ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    }
    while (cache.size > 300) {
      const oldest = cache.keys().next().value
      if (oldest === undefined) break
      cache.delete(oldest)
    }
    return { results }
  })
}
