import { formatDateTime } from '@shared/media/format'

export const DECODER_PLUGIN = 'nikki.decoder'
export const MAX_HANDLER_BYTES = 1024 * 1024

export interface DecoderCallInput {
  plugin: string
  name: string
  payload?: unknown
}

export type DecoderInvoke = (input: DecoderCallInput) => Promise<{ value: unknown }>

export interface NikkiParamsFile {
  id: number
  fileType?: string
  filePath?: string
  uid?: string
}

export interface ParamsRow {
  label: string
  value: string
}

export type ParamsGroupId = 'location' | 'time' | 'camera' | 'motion' | 'exif'

export interface ParamsGroup {
  id: ParamsGroupId
  title: string
  rows: ParamsRow[]
}

export type NikkiParamsPhase = 'ready' | 'empty' | 'unavailable' | 'error'

export interface NikkiParamsResult {
  phase: NikkiParamsPhase
  groups: ParamsGroup[]
  warnings: string[]
  message?: string
  code?: string
  status?: string
  decoderVersion?: string
  canRetry: boolean
}

type HandlerOutcome =
  | { kind: 'ok'; value: unknown }
  | { kind: 'too-large'; side: 'input' | 'output' }
  | { kind: 'call-failed'; error: unknown }

type JsonRecord = Record<string, unknown>

const WARNING_MESSAGES: Record<string, string> = {
  UID_IGNORED: '已忽略无效的 UID 参数',
  CAMERA_VERSION_UNKNOWN: '相机参数版本无法识别，仅展示可直接读取的字段',
  PHOTO_JSON_INVALID: '照片载荷无法完整解析，部分字段可能缺失',
  PARAMS_NOT_CONTAINED: '照片中未包含拍照参数',
  PARTIAL_FIELDS: '部分相机参数未能解析',
  INPUT_TRUNCATED: '批量参数超出上限，已截断',
  DUPLICATE_IDS: '已忽略重复的照片 ID'
}

const UNAVAILABLE_MESSAGES: Record<string, string> = {
  DLL_MISSING: '解码器组件缺失，当前安装可能不完整。',
  DLL_LOAD_FAILED: '解码器组件加载失败，请重新启动应用后再试。',
  ABI_MISMATCH: '解码器组件与当前系统不兼容。'
}

const CODE_MESSAGES: Record<string, string> = {
  INVALID_MEDIA_ID: '照片 ID 无效，无法解析。',
  MEDIA_NOT_FOUND: '找不到对应的照片记录。',
  UNSUPPORTED_MEDIA_TYPE: '仅图片支持拍照参数解析。',
  FILE_UNREADABLE: '照片文件不可读或已被移动。',
  FILE_TOO_LARGE: '照片文件超过 10MB，超出解码器上限。',
  FILE_TOO_SMALL: '照片文件内容不完整，无法解析。',
  UID_NOT_FOUND: '无法从照片路径识别账号 UID，无法解码拍照参数。',
  INVALID_UID: '账号 UID 无效，无法解码拍照参数。',
  CAMERA_KEY_FAILED: '解码器无法初始化相机密钥。',
  DLL_BAD_PAYLOAD: '照片参数结构不受支持或已损坏。',
  DLL_IO: '解码器读取文件失败。',
  DLL_NULL_POINTER: '解码器处理失败，请稍后重试。',
  INTERNAL_ERROR: '解码器内部错误，请稍后重试。',
  NETWORK_DISABLED: '解码器网络功能已禁用。',
  TIME_BUDGET_EXCEEDED: '解析超时，请重试。',
  CANCELLED: '解析已取消。'
}

const STATUS_MESSAGES: Record<string, string> = {
  'invalid-input': '无法识别照片所属账号，请检查文件位置。',
  'limit-exceeded': '照片超出解码器限制，无法解析。',
  'not-found': '找不到对应的照片记录。',
  'corrupted-format': '照片文件已损坏或格式不受支持。',
  'version-unknown': '照片版本暂不受支持，请升级解码器或应用。',
  'unsupported-type': '仅图片支持拍照参数解析。',
  'decoder-error': '解码器处理失败，请稍后重试。',
  cancelled: '解析已取消。'
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function asBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

function jsonByteSize(value: unknown): number {
  try {
    const json = JSON.stringify(value)
    if (json === undefined) return 0
    return new TextEncoder().encode(json).byteLength
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

function formatNumber(value: number, digits = 2): string {
  const rounded = Number(value.toFixed(digits))
  return Object.is(rounded, -0) ? '0' : String(rounded)
}

function formatPercent(value: number, digits = 0): string {
  return `${formatNumber(value * 100, digits)}%`
}

function formatPoint(value: unknown): string | null {
  if (!isRecord(value)) return null
  const parts = [asNumber(value.x), asNumber(value.y), asNumber(value.z)]
    .filter((part): part is number => part !== null)
    .map((part) => formatNumber(part, 2))
  return parts.length > 0 ? parts.join(', ') : null
}

function maskUid(uid: string): string {
  return uid.length <= 8 ? '••••' : `${uid.slice(0, 4)}••••${uid.slice(-4)}`
}

function pushRow(rows: ParamsRow[], label: string, value: string | null): void {
  if (value !== null && value !== '') rows.push({ label, value })
}

function pad2(value: number): string {
  return String(Math.trunc(value)).padStart(2, '0')
}

function formatTaken(value: unknown): string | null {
  if (!isRecord(value)) return null
  const day = asNumber(value.day)
  const hour = asNumber(value.hour)
  const minute = asNumber(value.minute)
  const second = asNumber(value.second)
  const dayText = day !== null ? `第 ${formatNumber(day, 0)} 天` : null
  let clockText: string | null = null
  if (hour !== null && minute !== null) {
    clockText = `${pad2(hour)}:${pad2(minute)}${second !== null ? `:${pad2(second)}` : ''}`
  }
  const parts = [dayText, clockText].filter((part): part is string => part !== null)
  return parts.length > 0 ? parts.join(' · ') : null
}

function buildLocationRows(photo: JsonRecord): ParamsRow[] {
  const rows: ParamsRow[] = []
  pushRow(rows, '地点', asText(photo.place))
  pushRow(rows, '城市', asText(photo.city))
  const worldId = asNumber(photo.worldId)
  if (worldId !== null) pushRow(rows, '世界', formatNumber(worldId, 0))
  pushRow(rows, '坐标', formatPoint(photo.location))
  const weather = asNumber(photo.weather)
  if (weather !== null) pushRow(rows, '天气', formatNumber(weather, 0))
  const photoMode = asNumber(photo.photoMode)
  if (photoMode !== null) pushRow(rows, '拍照模式', formatNumber(photoMode, 0))
  const windIntensity = asNumber(photo.windIntensity)
  if (windIntensity !== null) pushRow(rows, '风力强度', formatNumber(windIntensity, 2))
  const windDirection = asNumber(photo.windDirection)
  if (windDirection !== null) pushRow(rows, '风向', formatNumber(windDirection, 2))
  if (asBoolean(photo.multiplayer) === true) pushRow(rows, '多人拍摄', '是')
  if (asBoolean(photo.edited) === true) pushRow(rows, '已编辑', '是')
  return rows
}

function buildTimeRows(photo: JsonRecord): ParamsRow[] {
  const rows: ParamsRow[] = []
  pushRow(rows, '游戏时间', formatTaken(photo.taken))
  const uid = asText(photo.uid)
  if (uid) pushRow(rows, '账号 UID', maskUid(uid))
  pushRow(rows, '照片格式', asText(photo.format))
  pushRow(rows, '相机版本', asText(photo.cameraVersion))
  if (isRecord(photo.unknownSummary)) {
    const count = asNumber(photo.unknownSummary.count)
    if (count !== null && count > 0) pushRow(rows, '未识别字段', `${formatNumber(count, 0)} 项`)
  }
  return rows
}

function buildCameraRows(photo: JsonRecord): ParamsRow[] {
  if (!isRecord(photo.camera)) return []
  const camera = photo.camera
  const rows: ParamsRow[] = []
  const focalLength = asNumber(camera.focalLength)
  if (focalLength !== null && focalLength > 0) {
    pushRow(rows, '焦距', `${formatNumber(focalLength, 1)}mm`)
  }
  const zoom = asNumber(camera.zoom)
  if (zoom !== null && zoom > 0) pushRow(rows, '变焦', `${formatNumber(zoom, 1)}×`)
  pushRow(rows, '光圈', asText(camera.aperture))
  const vignette = asNumber(camera.vignette)
  if (vignette !== null) pushRow(rows, '晕影', formatPercent(vignette))
  pushRow(rows, '滤镜', asText(camera.filterId))
  const filterStrength = asNumber(camera.filterStrength)
  if (filterStrength !== null) pushRow(rows, '滤镜强度', formatPercent(filterStrength))
  pushRow(rows, '灯光', asText(camera.lightId))
  const lightStrength = asNumber(camera.lightStrength)
  if (lightStrength !== null) pushRow(rows, '灯光强度', formatPercent(lightStrength))
  const rotation = asNumber(camera.rotation)
  if (rotation !== null) pushRow(rows, '镜头旋转', `${formatNumber(rotation, 1)}°`)
  const yaw = asNumber(camera.yaw)
  if (yaw !== null) pushRow(rows, '偏航', formatNumber(yaw, 1))
  const pitch = asNumber(camera.pitch)
  if (pitch !== null) pushRow(rows, '俯仰', formatNumber(pitch, 1))
  pushRow(rows, '相机位置', formatPoint(camera.position))
  return rows
}

function formatFlag(value: unknown): string | null {
  const flag = asBoolean(value)
  if (flag === null) return null
  return flag ? '是' : '否'
}

function buildMotionRows(photo: JsonRecord): ParamsRow[] {
  if (!isRecord(photo.camera)) return []
  const rows: ParamsRow[] = []
  if (isRecord(photo.camera.momoAction)) {
    const action = photo.camera.momoAction
    const poseId = asNumber(action.poseId)
    if (poseId !== null) pushRow(rows, '动作姿势', formatNumber(poseId, 0))
    const poseTime = asNumber(action.poseTime)
    if (poseTime !== null) pushRow(rows, '动作时长', formatNumber(poseTime, 2))
    const horizontal = asNumber(action.horizontal)
    if (horizontal !== null) pushRow(rows, '水平偏移', formatNumber(horizontal, 2))
    const distance = asNumber(action.distance)
    if (distance !== null) pushRow(rows, '动作距离', formatNumber(distance, 2))
    const height = asNumber(action.height)
    if (height !== null) pushRow(rows, '动作高度', formatNumber(height, 2))
    const rotateMomo = asNumber(action.rotateMomo)
    if (rotateMomo !== null) pushRow(rows, '动作旋转', `${formatNumber(rotateMomo, 1)}°`)
    pushRow(rows, '自动贴地', formatFlag(action.autoGroundSnap))
    pushRow(rows, '漂浮效果', formatFlag(action.floatingEffect))
    pushRow(rows, '与妮姬合影', formatFlag(action.poseWithNikki))
  }
  if (isRecord(photo.camera.nikkiPose)) {
    const pose = photo.camera.nikkiPose
    const poseId = asNumber(pose.poseId)
    if (poseId !== null) pushRow(rows, '妮姬姿势', formatNumber(poseId, 0))
    const playingPercent = asNumber(pose.playingPercent)
    if (playingPercent !== null) {
      pushRow(rows, '播放进度', `${formatNumber(playingPercent, 1)}%`)
    }
    pushRow(rows, '待机状态', formatFlag(pose.inIdle))
  }
  return rows
}

function buildExifRows(value: unknown): ParamsRow[] {
  if (!isRecord(value)) return []
  const rows: ParamsRow[] = []
  const make = asText(value.make)
  const model = asText(value.model)
  const camera = [make, model].filter((part): part is string => part !== null).join(' ')
  if (camera) pushRow(rows, '相机', camera)
  pushRow(rows, '镜头', asText(value.lens))
  const iso = asNumber(value.iso)
  if (iso !== null) pushRow(rows, 'ISO', formatNumber(iso, 0))
  pushRow(rows, '光圈', asText(value.aperture))
  pushRow(rows, '快门', asText(value.exposureTime))
  pushRow(rows, '焦距', asText(value.focalLength))
  const takenAt = asText(value.takenAt)
  if (takenAt) pushRow(rows, '拍摄时间', formatDateTime(takenAt))
  return rows
}

function collectGroups(photo: unknown, exif: unknown): ParamsGroup[] {
  const photoRecord = isRecord(photo) ? photo : null
  const candidates: Array<{ id: ParamsGroupId; title: string; rows: ParamsRow[] }> = [
    { id: 'location', title: '位置与场景', rows: photoRecord ? buildLocationRows(photoRecord) : [] },
    { id: 'time', title: '游戏时间与照片', rows: photoRecord ? buildTimeRows(photoRecord) : [] },
    { id: 'camera', title: '相机参数', rows: photoRecord ? buildCameraRows(photoRecord) : [] },
    { id: 'motion', title: '动作参数', rows: photoRecord ? buildMotionRows(photoRecord) : [] },
    { id: 'exif', title: '其他 EXIF', rows: buildExifRows(exif) }
  ]
  return candidates.filter((group) => group.rows.length > 0)
}

function parseWarnings(raw: unknown): { messages: string[]; codes: Set<string> } {
  const codes = new Set<string>()
  const messages: string[] = []
  if (!Array.isArray(raw)) return { messages, codes }
  for (const item of raw) {
    if (!isRecord(item)) continue
    const code = asText(item.code)
    if (!code) continue
    codes.add(code)
    const message = WARNING_MESSAGES[code] ?? code
    if (!messages.includes(message)) messages.push(message)
  }
  return { messages, codes }
}

function unwrapHandlerValue(response: unknown): unknown {
  return isRecord(response) && 'value' in response ? response.value : undefined
}

async function invokeHandler(
  invokeFn: DecoderInvoke,
  name: 'info' | 'decode',
  payload?: unknown
): Promise<HandlerOutcome> {
  const input: DecoderCallInput =
    payload === undefined
      ? { plugin: DECODER_PLUGIN, name }
      : { plugin: DECODER_PLUGIN, name, payload }
  if (jsonByteSize(input) > MAX_HANDLER_BYTES) {
    return { kind: 'too-large', side: 'input' }
  }
  try {
    const response = await invokeFn(input)
    const value = unwrapHandlerValue(response)
    if (jsonByteSize(value) > MAX_HANDLER_BYTES) {
      return { kind: 'too-large', side: 'output' }
    }
    return { kind: 'ok', value }
  } catch (error) {
    const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
    if (/1\s*MB/i.test(message) && /(超过|过大|超限|exceed)/i.test(message)) {
      return { kind: 'too-large', side: 'output' }
    }
    return { kind: 'call-failed', error }
  }
}

function unavailableMessage(details: JsonRecord): string {
  const platform = asText(details.platform)
  if (platform && platform !== 'win32') return '当前系统不支持本地解码器（仅支持 Windows x64）。'
  const code = asText(details.code)
  if (code && UNAVAILABLE_MESSAGES[code]) return UNAVAILABLE_MESSAGES[code]
  return asText(details.error) ?? '未检测到可用的 Nikki 解码器插件或解码服务不可用。'
}

function decodeFailureMessage(details: JsonRecord, status?: string, code?: string): string {
  if (code && CODE_MESSAGES[code]) return CODE_MESSAGES[code]
  if (status && STATUS_MESSAGES[status]) return STATUS_MESSAGES[status]
  return asText(details.error) ?? '参数解析失败，请稍后重试。'
}

function emptyMessage(file: NikkiParamsFile, warningCodes: Set<string>): string {
  const filePath = file.filePath ?? ''
  if (/[\\/]NikkiPhotos_LowQuality[\\/]/i.test(filePath)) {
    return '这是低质量副本（NikkiPhotos_LowQuality），文件本身不携带游戏数据；同一张照片的高质量版本才能读取拍照参数。'
  }
  if (/[\\/]ScreenShot[\\/]/i.test(filePath)) {
    return '这是游戏系统截图（X6Game\\ScreenShot），截图本身不带拍照参数。'
  }
  if (warningCodes.has('PARAMS_NOT_CONTAINED') || warningCodes.has('PHOTO_JSON_INVALID')) {
    return '照片中未包含可解析的拍照参数，可能经过编辑、压缩，或不在游戏拍照目录中。'
  }
  return '这张照片没有可解析的拍照参数，可能经过编辑、压缩，或不在游戏拍照目录中。'
}

function errorResult(
  message: string,
  options: { code?: string; status?: string; decoderVersion?: string; canRetry: boolean }
): NikkiParamsResult {
  return {
    phase: 'error',
    groups: [],
    warnings: [],
    message,
    code: options.code,
    status: options.status,
    decoderVersion: options.decoderVersion,
    canRetry: options.canRetry
  }
}

function unavailableResult(
  message: string,
  options: { code?: string; status?: string; decoderVersion?: string; canRetry?: boolean } = {}
): NikkiParamsResult {
  return {
    phase: 'unavailable',
    groups: [],
    warnings: [],
    message,
    code: options.code,
    status: options.status,
    decoderVersion: options.decoderVersion,
    canRetry: options.canRetry ?? true
  }
}

export async function requestNikkiParams(
  invokeFn: DecoderInvoke,
  file: NikkiParamsFile
): Promise<NikkiParamsResult> {
  try {
    if (file.fileType === 'video') {
      return {
        phase: 'empty',
        groups: [],
        warnings: [],
        message: '视频不包含拍照参数。',
        canRetry: false
      }
    }
    if (!Number.isSafeInteger(file.id) || file.id <= 0) {
      return errorResult('照片 ID 无效，无法解析。', { canRetry: false })
    }

    const infoOutcome = await invokeHandler(invokeFn, 'info')
    if (infoOutcome.kind === 'too-large') {
      return errorResult('解码器返回结果超过 1MB 上限，已停止展示。', { canRetry: true })
    }
    if (infoOutcome.kind === 'call-failed') {
      return unavailableResult('未检测到已启用的 Nikki 解码器插件或解码服务不可用。')
    }
    if (!isRecord(infoOutcome.value)) {
      return errorResult('解码器返回了无法识别的检测结果。', { canRetry: true })
    }

    const info = infoOutcome.value
    const infoStatus = asText(info.status) ?? undefined
    const infoCode = asText(info.code) ?? undefined
    const infoVersion = asText(info.decoderVersion) ?? undefined
    if (info.ok !== true || infoStatus === 'decoder-unavailable') {
      return unavailableResult(unavailableMessage(info), {
        code: infoCode,
        status: infoStatus,
        decoderVersion: infoVersion
      })
    }

    const validUid = typeof file.uid === 'string' && /^\d{9,16}$/.test(file.uid) ? file.uid : undefined
    const decodePayload: { id: number; uid?: string } = validUid
      ? { id: file.id, uid: validUid }
      : { id: file.id }
    const decodeOutcome = await invokeHandler(invokeFn, 'decode', decodePayload)
    if (decodeOutcome.kind === 'too-large') {
      return errorResult('解析结果超过 1MB 上限，已停止展示。', {
        status: infoStatus,
        decoderVersion: infoVersion,
        canRetry: true
      })
    }
    if (decodeOutcome.kind === 'call-failed') {
      return errorResult('解析请求失败，请确认解码器插件已启用后重试。', {
        status: infoStatus,
        decoderVersion: infoVersion,
        canRetry: true
      })
    }
    if (!isRecord(decodeOutcome.value)) {
      return errorResult('解码器返回了无法识别的结果。', {
        status: infoStatus,
        decoderVersion: infoVersion,
        canRetry: true
      })
    }

    const decoded = decodeOutcome.value
    const status = asText(decoded.status) ?? undefined
    const code = asText(decoded.code) ?? undefined
    const decoderVersion = asText(decoded.decoderVersion) ?? infoVersion
    const warnings = parseWarnings(decoded.warnings)

    if (decoded.ok !== true) {
      if (status === 'decoder-unavailable') {
        return unavailableResult(unavailableMessage(decoded), { code, status, decoderVersion })
      }
      if (status === 'unsupported-type') {
        return {
          phase: 'empty',
          groups: [],
          warnings: warnings.messages,
          message: '仅图片支持拍照参数解析。',
          code,
          status,
          decoderVersion,
          canRetry: false
        }
      }
      return errorResult(decodeFailureMessage(decoded, status, code), {
        code,
        status,
        decoderVersion,
        canRetry: true
      })
    }

    const groups = collectGroups(decoded.photo, decoded.exif)
    const hasPhotoParams = groups.some(
      (group) =>
        group.id === 'location' ||
        group.id === 'camera' ||
        group.id === 'motion' ||
        (group.id === 'time' && group.rows.some((row) => row.label === '游戏时间'))
    )
    if (!hasPhotoParams) {
      return {
        phase: 'empty',
        groups: [],
        warnings: warnings.messages,
        message: emptyMessage(file, warnings.codes),
        status,
        decoderVersion,
        canRetry: true
      }
    }
    return {
      phase: 'ready',
      groups,
      warnings: warnings.messages,
      status,
      decoderVersion,
      canRetry: true
    }
  } catch {
    return errorResult('参数解析失败，请稍后重试。', { canRetry: true })
  }
}