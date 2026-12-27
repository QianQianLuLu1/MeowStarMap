import { createHash } from 'node:crypto'
import { WARN, type Warning } from '../contract'
import { placeNameFor } from '../place-name'
import { parseDocument } from '../document'
import { apertureLabel } from '../labels'

export type CameraVersion = 'v1' | 'v2' | 'v3' | 'unknown'

export interface MomoActionParams {
  poseId: number
  poseTime: number | null
  horizontal: number
  distance: number
  height: number
  rotateMomo: number
  autoGroundSnap: boolean
  floatingEffect: boolean
  poseWithNikki: boolean
}

export interface NikkiPoseInfo {
  poseId: number
  playingPercent: number | null
  inIdle: boolean
}

export interface DecodedPhoto {
  uid: string
  format: string
  cameraVersion: CameraVersion
  worldId: number | null
  taken: { day: number; hour: number; minute: number; second: number } | null
  location: { x: number; y: number; z: number } | null
  weather: number | null
  photoMode: number | null
  windIntensity: number | null
  windDirection: number | null
  multiplayer: boolean
  edited: boolean
  /** 「世界 · 地点」完整地点名；缺少世界或坐标、或离线地图未收录时为 null */
  place: string | null
  /** 城市粒度（世界名，如 西西亚、蜗牛城）；无坐标时为 null */
  city: string | null
  unknownSummary: { count: number; sha256: string }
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
    momoAction?: MomoActionParams | null
    nikkiPose?: NikkiPoseInfo | null
  } | null
}

const KNOWN_TOP_KEYS = new Set([
  'CameraParams',
  'cameraParams',
  'camera_params',
  'ClockGamePlugin',
  'RegionPictures',
  'TemplateId',
  'Content',
  'social_photo',
  'socialPhoto',
  'SocialPhoto',
  'normal_photo_info',
  'normalPhotoInfo',
  'NormalPhotoInfo',
  'multi_player_handler',
  'multiPlayerHandler',
  'MultiPlayerHandler',
  'edit_photo_handler',
  'editPhotoHandler',
  'EditPhotoHandler',
  'photo_wall_plugin',
  'photoWallPlugin',
  'PhotoWallPlugin',
  'puzzle_game_plugin',
  'puzzleGamePlugin',
  'PuzzleGamePlugin',
  'risk_photo',
  'riskPhoto',
  'RiskPhoto',
  'interactive_photo',
  'interactivePhoto',
  'InteractivePhoto',
  'portrait_mode_handler',
  'portraitModeHandler',
  'PortraitModeHandler'
])

const MOMO_AXIS_SCALE = 400
const MOMO_ROTATE_SCALE = 180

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

function normalizeParamId(value: unknown): string | null {
  if (typeof value !== 'string')
    return typeof value === 'number' && value !== 0 ? String(value) : null
  const trimmed = value
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim()
  if (!trimmed || trimmed.toLowerCase() === 'none') return null
  return trimmed
}

function numericParamToken(value: unknown, csvForm: boolean): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (csvForm && typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function integerParamToken(value: unknown, csvForm: boolean): number | null {
  const parsed = numericParamToken(value, csvForm)
  return parsed !== null && Number.isInteger(parsed) ? parsed : null
}

function isEnablePlaceholder(value: unknown, csvForm: boolean): boolean {
  if (typeof value !== 'string') return false
  return !csvForm || numericParamToken(value, true) === null
}

function parseMomoDisableFields(
  arr: unknown[],
  csvForm: boolean,
  poseTime: number | null
): MomoActionParams | null {
  const poseId = integerParamToken(arr[32], csvForm)
  const horizontal = numericParamToken(arr[33], csvForm)
  const distance = numericParamToken(arr[34], csvForm)
  const height = numericParamToken(arr[35], csvForm)
  const rotateMomo = numericParamToken(arr[36], csvForm)
  const groundSnap = integerParamToken(arr[37], csvForm)
  const floating = integerParamToken(arr[38], csvForm)
  const withNikki = integerParamToken(arr[39], csvForm)
  if (
    poseId === null ||
    horizontal === null ||
    distance === null ||
    height === null ||
    rotateMomo === null ||
    groundSnap === null ||
    floating === null ||
    withNikki === null
  ) {
    return null
  }
  return {
    poseId,
    poseTime,
    horizontal: horizontal * MOMO_AXIS_SCALE,
    distance: distance * MOMO_AXIS_SCALE,
    height: height * MOMO_AXIS_SCALE,
    rotateMomo: rotateMomo * MOMO_ROTATE_SCALE,
    autoGroundSnap: groundSnap === 1,
    floatingEffect: floating === 1,
    poseWithNikki: withNikki === 1
  }
}

function parseNikkiPoseFields(arr: unknown[], csvForm: boolean): NikkiPoseInfo | null {
  const poseId = integerParamToken(arr[40], csvForm)
  const inIdle = integerParamToken(arr[42], csvForm)
  if (poseId === null || inIdle === null) return null
  return {
    poseId,
    playingPercent: numericParamToken(arr[41], csvForm),
    inIdle: inIdle === 1
  }
}

export interface CameraTail {
  version: Exclude<CameraVersion, 'unknown'>
  momoAction: MomoActionParams | null
  nikkiPose: NikkiPoseInfo | null
}

/**
 * 相机参数版本按结构判定（长度 + flag + 元素类型一致性），不信任数组第 0 位的 version。
 * 长度互斥：V1=31；V2=32（Enable）或 40（Disable）；V3=44。不匹配返回 null → unknown。
 */
export function detectCameraTail(arr: unknown[], csvForm: boolean): CameraTail | null {
  const len = arr.length
  if (len === 31) return { version: 'v1', momoAction: null, nikkiPose: null }

  if (len === 32 || len === 40) {
    const flag = integerParamToken(arr[31], csvForm)
    if (flag === null) return null
    if (flag === 1) {
      if (len !== 40) return null
      const momo = parseMomoDisableFields(arr, csvForm, null)
      return momo ? { version: 'v2', momoAction: momo, nikkiPose: null } : null
    }
    if (len !== 32) return null
    return { version: 'v2', momoAction: null, nikkiPose: null }
  }

  if (len === 44) {
    const flag = integerParamToken(arr[31], csvForm)
    if (flag === null) return null
    const nikkiPose = parseNikkiPoseFields(arr, csvForm)
    if (flag === 1) {
      const poseTime = numericParamToken(arr[43], csvForm)
      if (poseTime === null) return null
      const momo = parseMomoDisableFields(arr, csvForm, poseTime)
      if (!momo) return null
      return { version: 'v3', momoAction: momo, nikkiPose }
    }
    for (let i = 32; i <= 39; i += 1) {
      if (!isEnablePlaceholder(arr[i], csvForm)) return null
    }
    if (!isEnablePlaceholder(arr[43], csvForm)) return null
    return { version: 'v3', momoAction: null, nikkiPose }
  }

  return null
}

export interface CameraParamsText {
  ok: boolean
  arr: unknown[] | null
  csvForm: boolean
}

/** 解析 CameraParams 解密文本：JSON 对象/数组/CSV；长度不足 31 或非法 JSON 视为不可识别 */
export function parseCameraParamsText(text: string): CameraParamsText {
  const trimmed = text.replace(/[\u0000\s]+$/, '').trim()
  if (!trimmed) return { ok: false, arr: null, csvForm: false }
  try {
    if (trimmed.startsWith('{')) {
      const obj = JSON.parse(trimmed) as Record<string, unknown>
      const camera = obj.camera
      if (!Array.isArray(camera) || camera.length < 31)
        return { ok: false, arr: null, csvForm: false }
      return { ok: true, arr: camera, csvForm: false }
    }
    if (trimmed.startsWith('[')) {
      const parsed = JSON.parse(trimmed) as unknown
      if (!Array.isArray(parsed) || parsed.length < 31) {
        return { ok: false, arr: null, csvForm: false }
      }
      return { ok: true, arr: parsed, csvForm: false }
    }
    const arr = trimmed.split(',').map((value) => value.trim())
    if (arr.length < 31) return { ok: false, arr: null, csvForm: false }
    return { ok: true, arr, csvForm: true }
  } catch {
    return { ok: false, arr: null, csvForm: false }
  }
}

export interface PhotoJsonResult {
  json: Record<string, unknown>
  valid: boolean
}

/** 游戏侧 JSON 的 InteractivePhoto 用 [:id:bool,...] 映射，且 payload 尾部有 NUL 填充 */
export function parsePhotoJson(text: string): PhotoJsonResult {
  if (!text || !text.trim()) return { json: {}, valid: false }
  const normalized = text
  const start = normalized.indexOf('{')
  if (start < 0) return { json: {}, valid: false }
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
      if (++depth > 96) return { json: {}, valid: false }
    } else if (char === '}' || char === ']') {
      depth -= 1
      if (depth === 0) {
        try {
          const parsed = parseDocument(normalized.slice(start, index + 1))
          return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
            ? { json: parsed as Record<string, unknown>, valid: true }
            : { json: {}, valid: false }
        } catch {
          return { json: {}, valid: false }
        }
      }
    }
  }
  return { json: {}, valid: false }
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`
}

function summarizeUnknown(json: Record<string, unknown>): { count: number; sha256: string } {
  const unknown: Record<string, unknown> = {}
  for (const key of Object.keys(json)) {
    if (!KNOWN_TOP_KEYS.has(key)) unknown[key] = json[key]
  }
  const keys = Object.keys(unknown)
  return {
    count: keys.length,
    sha256: createHash('sha256').update(stableStringify(unknown)).digest('hex')
  }
}

function detectPhotoFormat(jsonValid: boolean, hasSocial: boolean, hasNormal: boolean): string {
  if (!jsonValid) return 'unknown'
  if (hasSocial && hasNormal) return 'v3+'
  if (hasSocial) return 'v3'
  if (hasNormal) return 'normal'
  return 'v1'
}

export interface BuildPhotoResult {
  photo: DecodedPhoto
  warnings: Warning[]
  jsonValid: boolean
}

export function buildPhoto(
  uid: string,
  photoText: string,
  cameraArr: unknown[] | null,
  csvForm = false,
  parsed?: PhotoJsonResult
): BuildPhotoResult {
  const warnings: Warning[] = []
  const { json, valid: jsonValid } = parsed ?? parsePhotoJson(photoText)
  if (!jsonValid) warnings.push({ code: WARN.photoJsonInvalid })

  const social = pick(json, 'social_photo', 'socialPhoto', 'SocialPhoto')
  const socialPhoto =
    typeof social === 'object' && social !== null ? (social as Record<string, unknown>) : null
  const photoInfoRaw = socialPhoto
    ? pick(socialPhoto, 'photo_info', 'photoInfo', 'PhotoInfo')
    : null
  const photoInfo =
    typeof photoInfoRaw === 'object' && photoInfoRaw !== null && !Array.isArray(photoInfoRaw)
      ? (photoInfoRaw as Record<string, unknown>)
      : null

  const normalRaw = pick(json, 'normal_photo_info', 'normalPhotoInfo', 'NormalPhotoInfo')
  const normal =
    typeof normalRaw === 'object' && normalRaw !== null && !Array.isArray(normalRaw)
      ? (normalRaw as Record<string, unknown>)
      : null
  const timeRaw = pick(socialPhoto, 'time', 'Time') ?? pick(normal, 'time', 'Time')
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
  const worldId =
    worldRaw !== null && Number.isSafeInteger(worldRaw) && worldRaw > 0 ? worldRaw : null

  const location =
    photoInfo &&
    numOrNull(pick(photoInfo, 'nikki_loc_x', 'nikkiLocX')) !== null &&
    numOrNull(pick(photoInfo, 'nikki_loc_y', 'nikkiLocY')) !== null
      ? {
          x: num(pick(photoInfo, 'nikki_loc_x', 'nikkiLocX')),
          y: num(pick(photoInfo, 'nikki_loc_y', 'nikkiLocY')),
          z: num(pick(photoInfo, 'nikki_loc_z', 'nikkiLocZ'))
        }
      : null

  const photoMode = normal ? numOrNull(pick(normal, 'photo_mode', 'photoMode', 'PhotoMode')) : null
  const windIntensity = normal
    ? numOrNull(pick(normal, 'wind_intensity', 'windIntensity', 'WindIntensity'))
    : null
  const windDirection = normal
    ? numOrNull(pick(normal, 'wind_direction', 'windDirection', 'WindDirection'))
    : null

  const weatherRaw =
    pick(socialPhoto, 'weather_type', 'weatherType', 'WeatherType') ??
    pick(normal, 'weather_type', 'weatherType', 'WeatherType')
  const weather = numOrNull(weatherRaw)

  const multiplayer = !!pick(
    json,
    'multi_player_handler',
    'multiPlayerHandler',
    'MultiPlayerHandler'
  )
  const edited = !!pick(json, 'edit_photo_handler', 'editPhotoHandler', 'EditPhotoHandler')

  let cameraVersion: CameraVersion = 'unknown'
  let momoAction: MomoActionParams | null = null
  let nikkiPose: NikkiPoseInfo | null = null
  if (cameraArr) {
    const tail = detectCameraTail(cameraArr, csvForm)
    if (tail) {
      cameraVersion = tail.version
      momoAction = tail.momoAction
      nikkiPose = tail.nikkiPose
    } else {
      warnings.push({ code: WARN.cameraVersionUnknown, field: 'cameraVersion' })
    }
  }

  let camera: DecodedPhoto['camera'] = null
  if (cameraArr) {
    const cameraLoc =
      photoInfo &&
      numOrNull(pick(photoInfo, 'camera_actor_loc_x', 'cameraActorLocX')) !== null &&
      numOrNull(pick(photoInfo, 'camera_actor_loc_y', 'cameraActorLocY')) !== null
        ? {
            x: num(pick(photoInfo, 'camera_actor_loc_x', 'cameraActorLocX')),
            y: num(pick(photoInfo, 'camera_actor_loc_y', 'cameraActorLocY')),
            z: num(pick(photoInfo, 'camera_actor_loc_z', 'cameraActorLocZ'))
          }
        : null
    let zoom = 0
    if (location && cameraLoc) {
      const distance = Math.sqrt(
        (location.x - cameraLoc.x) ** 2 +
          (location.y - cameraLoc.y) ** 2 +
          (location.z - cameraLoc.z) ** 2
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
    const section = numOrNull(
      pick(photoInfo, 'apertureSection', 'ApertureSection', 'aperture_section')
    )
    const raw = numOrNull(cameraArr[15])
    const aperture = apertureLabel(
      section ?? raw,
      apertureRaw ?? (section === null && raw !== null && !Number.isInteger(raw) ? raw : null)
    )
    camera = {
      focalLength,
      aperture,
      vignette:
        numOrNull(photoInfo ? pick(photoInfo, 'vignetteIntensity', 'VignetteIntensity') : null) ??
        numOrNull(cameraArr[19]),
      filterId,
      filterStrength:
        (photoInfo ? numOrNull(pick(photoInfo, 'filterStrength', 'FilterStrength')) : null) ??
        numOrNull(cameraArr[30]),
      lightId,
      lightStrength:
        (photoInfo ? numOrNull(pick(photoInfo, 'lightStrength', 'LightStrength')) : null) ??
        numOrNull(cameraArr[18]),
      rotation: photoInfo ? num(pick(photoInfo, 'camera_actor_rot_roll', 'cameraActorRotRoll')) : 0,
      yaw: photoInfo ? num(pick(photoInfo, 'camera_actor_rot_yaw', 'cameraActorRotYaw')) : 0,
      pitch: photoInfo ? num(pick(photoInfo, 'camera_actor_rot_pitch', 'cameraActorRotPitch')) : 0,
      zoom,
      position: cameraLoc,
      momoAction,
      nikkiPose
    }
  }

  const place = worldId !== null && location ? placeNameFor(worldId, location.x, location.y) : null
  const city = place ? place.split(' · ')[0] : null
  const hasSocial = socialPhoto !== null
  const hasNormal = normal !== null

  return {
    photo: {
      uid,
      format: detectPhotoFormat(jsonValid, hasSocial, hasNormal),
      cameraVersion,
      worldId,
      taken,
      location,
      weather,
      photoMode,
      windIntensity,
      windDirection,
      multiplayer,
      edited,
      place,
      city,
      unknownSummary: summarizeUnknown(json),
      camera
    },
    warnings,
    jsonValid
  }
}
