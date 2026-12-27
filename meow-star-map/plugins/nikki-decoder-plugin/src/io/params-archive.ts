import { createHash } from 'node:crypto'
import { z } from 'zod'
import { CODES, LIMITS, STATUS, type Warning } from '../contract'
import { baseFields, failureEnvelope, PluginError } from '../errors'
import { DECODER_VERSION } from '../version'
import { isObject } from '../document'

export const ARCHIVE_FORMAT = 'msm.nikki.params'
export const ARCHIVE_VERSION = 2

const hex64 = z.string().regex(/^[0-9a-f]{64}$/)
const hexBytes = z.string().regex(/^[0-9a-fA-F]{2,128}$/)

const takenSchema = z
  .object({
    day: z.number().int(),
    hour: z.number().int(),
    minute: z.number().int(),
    second: z.number().int()
  })
  .strict()

const locSchema = z.object({ x: z.number(), y: z.number(), z: z.number() }).strict()

const momoActionSchema = z
  .object({
    poseId: z.number().int(),
    poseTime: z.number().nullable(),
    horizontal: z.number(),
    distance: z.number(),
    height: z.number(),
    rotateMomo: z.number(),
    autoGroundSnap: z.boolean(),
    floatingEffect: z.boolean(),
    poseWithNikki: z.boolean()
  })
  .strict()

const nikkiPoseSchema = z
  .object({
    poseId: z.number().int(),
    playingPercent: z.number().nullable(),
    inIdle: z.boolean()
  })
  .strict()

const cameraSchema = z
  .object({
    focalLength: z.number(),
    aperture: z.string().max(64).nullable(),
    vignette: z.number().nullable(),
    filterId: z.string().max(128).nullable(),
    filterStrength: z.number().nullable(),
    lightId: z.string().max(128).nullable(),
    lightStrength: z.number().nullable(),
    rotation: z.number(),
    yaw: z.number(),
    pitch: z.number(),
    zoom: z.number(),
    position: locSchema.nullable(),
    momoAction: momoActionSchema.nullable().optional(),
    nikkiPose: nikkiPoseSchema.nullable().optional()
  })
  .strict()

const photoParamsSchema = z
  .object({
    uid: z
      .string()
      .regex(/^\d{9,16}$/)
      .optional(),
    format: z.string().min(1).max(32),
    cameraVersion: z.enum(['v1', 'v2', 'v3', 'unknown']),
    worldId: z.number().int().positive().nullable(),
    taken: takenSchema.nullable(),
    location: locSchema.nullable(),
    weather: z.number().nullable(),
    photoMode: z.number().nullable(),
    windIntensity: z.number().nullable(),
    windDirection: z.number().nullable(),
    multiplayer: z.boolean(),
    edited: z.boolean(),
    place: z.string().max(200).nullable(),
    city: z.string().max(200).nullable(),
    unknownSummary: z
      .object({ count: z.number().int().nonnegative(), sha256: hex64 })
      .strict()
      .optional(),
    camera: cameraSchema.nullable()
  })
  .strict()

const clothLocalSchema = z
  .object({
    timestamp: z.number().int().positive().nullable(),
    uidBytesHex: hexBytes.nullable().optional()
  })
  .strict()

const homeLocalSchema = z.object({ server: z.number().int().positive().nullable() }).strict()

const photoItemSchema = z
  .object({
    kind: z.literal('photo-params'),
    id: z.number().int().positive().optional(),
    data: photoParamsSchema
  })
  .strict()

const clothItemSchema = z
  .object({
    kind: z.literal('cloth-diy'),
    code: z.string().min(1).max(LIMITS.maxCandidateLength),
    local: clothLocalSchema,
    payload: z.string().max(LIMITS.maxPayloadLength).optional()
  })
  .strict()

const homeItemSchema = z
  .object({
    kind: z.literal('home-build'),
    code: z.string().min(1).max(LIMITS.maxCandidateLength),
    local: homeLocalSchema
  })
  .strict()

const archiveItemSchema = z.discriminatedUnion('kind', [
  photoItemSchema,
  clothItemSchema,
  homeItemSchema
])

const fullPhotoSchema = photoParamsSchema.extend({
  taken: takenSchema.extend({ second: z.number() }).nullable()
})
const details = (kinds: string[]) =>
  z.object({ kind: z.string().refine((kind) => kinds.includes(kind)) }).catchall(z.json())
const archiveV2ItemSchema = z.discriminatedUnion('kind', [
  photoItemSchema.extend({
    data: fullPhotoSchema,
    details: details(['nikki-photo', 'clock-in', 'collage', 'diy']).optional()
  }),
  clothItemSchema.extend({ details: details(['diy']).optional() }),
  homeItemSchema.extend({ details: details(['home-build']).optional() }),
  z
    .object({
      kind: z.literal('camera-params'),
      cameraVersion: z.enum(['v1', 'v2', 'v3', 'unknown']),
      data: z.object({ focalLength: z.number() }).catchall(z.json())
    })
    .strict()
])

export type ArchiveItem = z.infer<typeof archiveItemSchema>
export type ArchiveItemV2 = z.infer<typeof archiveV2ItemSchema>

export type PhotoParamsItem = z.infer<typeof photoItemSchema>

export interface ArchiveIntegrity {
  algorithm: 'sha256'
  value: string
}

export interface ArchiveV1 {
  format: typeof ARCHIVE_FORMAT
  formatVersion: 1
  decoderVersion: string
  exportedAt?: string
  items: ArchiveItem[]
  integrity: ArchiveIntegrity
}

export interface ArchiveV2 extends Omit<ArchiveV1, 'formatVersion' | 'items'> {
  formatVersion: 2
  items: ArchiveItemV2[]
}

const sensitiveFields = new Set([
  'uid',
  'uidbyteshex',
  'roleid',
  'originimagepath',
  'filepath',
  'payload'
])

function sanitizeItem<T extends ArchiveItem | ArchiveItemV2>(item: T, version: number): T {
  if (version === 1) {
    if (item.kind === 'photo-params') delete item.data.uid
    if (item.kind === 'cloth-diy') delete item.local.uidBytesHex
    return item
  }
  // In v2 the structured fields replace the opaque payload for a redacted export.
  return JSON.parse(
    JSON.stringify(item, (key, value) =>
      sensitiveFields.has(key.toLowerCase().replaceAll('_', '')) ? undefined : value
    )
  ) as T
}

/** 规范化 JSON：对象键按字典序递归排序，保证同一内容字节级一致 */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalStringify(record[key])}`).join(',')}}`
}

export function computeIntegrity(body: Record<string, unknown>): ArchiveIntegrity {
  const value = createHash('sha256').update(canonicalStringify(body), 'utf8').digest('hex')
  return { algorithm: 'sha256', value }
}

function archiveBody(archive: {
  format: string
  formatVersion: number
  decoderVersion: string
  exportedAt?: string
  items: unknown[]
}): Record<string, unknown> {
  return {
    format: archive.format,
    formatVersion: archive.formatVersion,
    decoderVersion: archive.decoderVersion,
    ...(archive.exportedAt !== undefined ? { exportedAt: archive.exportedAt } : {}),
    items: archive.items
  }
}

function isValidIsoDate(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value))
}

/**
 * 导出参数归档（纯函数）。校验失败抛 PluginError（由 handler 统一转信封）。
 * 默认脱敏：photo uid 与搭配码 uidBytesHex 仅在 includeSensitive=true 时输出。
 */
export function exportArchive(input: {
  items: unknown[]
  formatVersion?: 1
  [key: string]: unknown
}): ArchiveV1
export function exportArchive(input: {
  items: unknown[]
  formatVersion: 2
  [key: string]: unknown
}): ArchiveV2
export function exportArchive(input: unknown): ArchiveV1 | ArchiveV2
export function exportArchive(input: unknown): ArchiveV1 | ArchiveV2 {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new PluginError(CODES.invalidInput, STATUS.invalidInput, '参数必须为对象')
  }
  const record = input as Record<string, unknown>
  const version = record.formatVersion === undefined ? 1 : record.formatVersion
  if (version !== 1 && version !== 2) {
    throw new PluginError(
      CODES.archiveVersionUnsupported,
      STATUS.versionUnknown,
      '导出格式仅支持版本 1 或 2'
    )
  }
  const schema = version === 2 ? archiveV2ItemSchema : archiveItemSchema
  const rawItems = record.items
  if (!Array.isArray(rawItems)) {
    throw new PluginError(CODES.invalidInput, STATUS.invalidInput, 'items 必须为数组')
  }
  if (rawItems.length === 0) {
    throw new PluginError(CODES.invalidInput, STATUS.invalidInput, 'items 至少需要 1 项')
  }
  if (rawItems.length > LIMITS.maxExportItems) {
    throw new PluginError(
      CODES.invalidInput,
      STATUS.limitExceeded,
      `items 超过 ${LIMITS.maxExportItems} 项上限`
    )
  }
  const includeSensitive = record.includeSensitive
  if (includeSensitive !== undefined && typeof includeSensitive !== 'boolean') {
    throw new PluginError(CODES.invalidInput, STATUS.invalidInput, 'includeSensitive 必须为布尔值')
  }
  const sensitive = includeSensitive === true
  const exportedAt = record.exportedAt
  if (exportedAt !== undefined && !isValidIsoDate(exportedAt)) {
    throw new PluginError(CODES.invalidInput, STATUS.invalidInput, 'exportedAt 不是合法时间字符串')
  }

  const items: (ArchiveItem | ArchiveItemV2)[] = []
  for (let index = 0; index < rawItems.length; index += 1) {
    const item = rawItems[index]
    const normalized =
      isObject(item) && item.kind === 'photo-params' && isObject(item.data) && item.data.uid === ''
        ? {
            ...item,
            data: Object.fromEntries(Object.entries(item.data).filter(([key]) => key !== 'uid'))
          }
        : item
    const parsed = schema.safeParse(normalized)
    if (!parsed.success) {
      throw new PluginError(CODES.invalidInput, STATUS.invalidInput, `第 ${index} 项不符合导出格式`)
    }
    items.push(sensitive ? parsed.data : sanitizeItem(parsed.data, version))
  }

  const base = {
    format: ARCHIVE_FORMAT as typeof ARCHIVE_FORMAT,
    formatVersion: version,
    decoderVersion: DECODER_VERSION,
    ...(exportedAt !== undefined ? { exportedAt } : {}),
    items
  }
  const integrity = computeIntegrity(archiveBody(base))
  const archive = { ...base, integrity } as ArchiveV1 | ArchiveV2
  if (Buffer.byteLength(JSON.stringify(archive), 'utf8') > LIMITS.maxArchiveBytes) {
    throw new PluginError(
      CODES.archiveTooLarge,
      STATUS.limitExceeded,
      `归档序列化后超过 ${Math.floor(LIMITS.maxArchiveBytes / 1024)}KB 上限`
    )
  }
  return archive
}

const ARCHIVE_TOP_KEYS = new Set([
  'format',
  'formatVersion',
  'decoderVersion',
  'exportedAt',
  'items',
  'integrity'
])

/**
 * 导入参数归档：校验格式/版本/完整性/逐项 schema。
 * 永不抛错；单条非法进入 rejected[]，其余进入 accepted[]（部分成功）。
 */
export function importArchivePayload(payload: unknown): Record<string, unknown> {
  try {
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      return failureEnvelope(
        new PluginError(CODES.invalidInput, STATUS.invalidInput, '参数必须为对象')
      )
    }
    const rawArchive = (payload as Record<string, unknown>).archive
    if (rawArchive === undefined) {
      return failureEnvelope(
        new PluginError(CODES.invalidInput, STATUS.invalidInput, '缺少 archive 字段')
      )
    }
    let parsedArchive: unknown = rawArchive
    if (typeof rawArchive === 'string') {
      if (Buffer.byteLength(rawArchive, 'utf8') > LIMITS.maxArchiveBytes * 2) {
        return failureEnvelope(
          new PluginError(CODES.archiveTooLarge, STATUS.limitExceeded, '归档文本超过大小上限')
        )
      }
      try {
        parsedArchive = JSON.parse(rawArchive)
      } catch {
        return failureEnvelope(
          new PluginError(CODES.archiveInvalidFormat, STATUS.corruptedFormat, '归档不是合法 JSON')
        )
      }
    }
    if (
      typeof parsedArchive !== 'object' ||
      parsedArchive === null ||
      Array.isArray(parsedArchive)
    ) {
      return failureEnvelope(
        new PluginError(CODES.archiveInvalidFormat, STATUS.corruptedFormat, '归档必须为对象')
      )
    }
    const archive = parsedArchive as Record<string, unknown>

    for (const key of Object.keys(archive)) {
      if (!ARCHIVE_TOP_KEYS.has(key)) {
        return failureEnvelope(
          new PluginError(
            CODES.archiveInvalidFormat,
            STATUS.corruptedFormat,
            '归档包含未知顶层字段'
          )
        )
      }
    }
    if (archive.format !== ARCHIVE_FORMAT) {
      return failureEnvelope(
        new PluginError(CODES.archiveInvalidFormat, STATUS.corruptedFormat, '归档格式标识不受支持')
      )
    }
    const version = archive.formatVersion
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
      return failureEnvelope(
        new PluginError(CODES.archiveInvalidFormat, STATUS.corruptedFormat, '归档格式版本无效')
      )
    }
    if (version > ARCHIVE_VERSION) {
      return failureEnvelope(
        new PluginError(
          CODES.archiveVersionUnsupported,
          STATUS.versionUnknown,
          `归档版本 ${version} 高于当前支持的版本 ${ARCHIVE_VERSION}`
        )
      )
    }
    if (Buffer.byteLength(JSON.stringify(archive), 'utf8') > LIMITS.maxArchiveBytes) {
      return failureEnvelope(
        new PluginError(
          CODES.archiveTooLarge,
          STATUS.limitExceeded,
          `归档超过 ${Math.floor(LIMITS.maxArchiveBytes / 1024)}KB 上限`
        )
      )
    }
    if (
      typeof archive.decoderVersion !== 'string' ||
      archive.decoderVersion.length === 0 ||
      archive.decoderVersion.length > 64
    ) {
      return failureEnvelope(
        new PluginError(
          CODES.archiveInvalidFormat,
          STATUS.corruptedFormat,
          '归档缺少 decoderVersion'
        )
      )
    }
    if (archive.exportedAt !== undefined && !isValidIsoDate(archive.exportedAt)) {
      return failureEnvelope(
        new PluginError(CODES.archiveInvalidFormat, STATUS.corruptedFormat, '归档 exportedAt 无效')
      )
    }
    const rawItems = archive.items
    if (!Array.isArray(rawItems)) {
      return failureEnvelope(
        new PluginError(CODES.archiveInvalidFormat, STATUS.corruptedFormat, '归档 items 必须为数组')
      )
    }
    if (rawItems.length > LIMITS.maxArchiveItems) {
      return failureEnvelope(
        new PluginError(
          CODES.invalidInput,
          STATUS.limitExceeded,
          `归档条目超过 ${LIMITS.maxArchiveItems} 项上限`
        )
      )
    }
    const integrity = archive.integrity
    if (
      typeof integrity !== 'object' ||
      integrity === null ||
      (integrity as Record<string, unknown>).algorithm !== 'sha256' ||
      typeof (integrity as Record<string, unknown>).value !== 'string' ||
      !hex64.safeParse((integrity as Record<string, unknown>).value).success
    ) {
      return failureEnvelope(
        new PluginError(
          CODES.archiveIntegrityFailed,
          STATUS.corruptedFormat,
          '归档完整性信息缺失或格式错误'
        )
      )
    }
    const body = archiveBody({
      format: archive.format as string,
      formatVersion: version,
      decoderVersion: archive.decoderVersion,
      ...(archive.exportedAt !== undefined ? { exportedAt: archive.exportedAt as string } : {}),
      items: rawItems
    })
    const expected = computeIntegrity(body)
    if (expected.value !== (integrity as Record<string, unknown>).value) {
      return failureEnvelope(
        new PluginError(CODES.archiveIntegrityFailed, STATUS.corruptedFormat, '归档完整性校验失败')
      )
    }

    const schema = version === 2 ? archiveV2ItemSchema : archiveItemSchema
    const accepted: Array<{ index: number; item: ArchiveItem | ArchiveItemV2 }> = []
    const rejected: Array<{ index: number; code: string; error: string }> = []
    rawItems.forEach((rawItem, index) => {
      const parsed = schema.safeParse(rawItem)
      if (parsed.success) {
        accepted.push({ index, item: parsed.data })
      } else {
        rejected.push({ index, code: CODES.archiveItemInvalid, error: '条目字段不符合归档格式' })
      }
    })
    const summary = {
      total: rawItems.length,
      accepted: accepted.length,
      rejected: rejected.length
    }
    if (rejected.length === 0) {
      return {
        ok: true,
        status: STATUS.ok,
        accepted,
        rejected,
        summary,
        ...baseFields()
      }
    }
    if (accepted.length > 0) {
      const warnings: Warning[] = [{ code: CODES.archiveItemInvalid }]
      return {
        ok: true,
        status: STATUS.partial,
        accepted,
        rejected,
        summary,
        ...baseFields({ warnings })
      }
    }
    return {
      ok: false,
      status: STATUS.invalidInput,
      code: CODES.archiveItemInvalid,
      error: '归档条目均不符合格式',
      accepted,
      rejected,
      summary,
      ...baseFields()
    }
  } catch {
    return failureEnvelope(
      new PluginError(CODES.internalError, STATUS.decoderError, '解码器内部错误')
    )
  }
}
