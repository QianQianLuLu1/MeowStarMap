import { CODES, LIMITS, STATUS, WARN, type Warning } from '../contract'
import type { BackgroundContext, LibraryItem } from '../context'
import { getBridge, getDll, withDllMutex, type DllAccess, type DllApi } from '../dll'
import { baseFields, mapDllStatus, type MappedError } from '../errors'
import type { SafeLogger } from '../log'
import { CAPABILITIES, NATIVE_CAPABILITIES, SUPPORTED_FORMATS, UPSTREAM_COMMIT } from '../version'
import type { DecodedPhoto } from './photo-parse'
import { cameraReader } from './camera'
import { projectPhoto, type PhotoProjection } from './details'
import fsp from 'node:fs/promises'
import { createCopyFinder, type CopyFinder } from './copies'
import exifr from 'exifr'

export interface DecodedExif {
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

export function normalizeExif(raw: Record<string, unknown> | null | undefined): DecodedExif | null {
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

export async function readExif(fileData: Buffer): Promise<DecodedExif | null> {
  try {
    const raw = await exifr.parse(fileData, EXIF_KEYS as unknown as string[])
    return normalizeExif(raw as Record<string, unknown> | null)
  } catch {
    return null
  }
}

export function extractUidFromPath(filePath: string): string | null {
  const segments = filePath.replace(/\\/g, '/').split('/')
  for (let i = segments.length - 2; i >= 0; i -= 1) {
    if (/^\d{9,16}$/.test(segments[i])) return segments[i]
  }
  return null
}

/** 低清副本/系统截图本身不携带载荷：解出成功但所有字段为空 */
function isSparsePhoto(photo: DecodedPhoto): boolean {
  return (
    photo.format !== 'collage' &&
    photo.format !== 'diy' &&
    photo.format !== 'clock-in' &&
    photo.worldId === null &&
    photo.taken === null &&
    photo.location === null &&
    photo.camera === null
  )
}

async function defaultStat(filePath: string): Promise<{ size: number; isFile(): boolean } | null> {
  return fsp.stat(filePath).catch(() => null)
}

async function defaultReadFile(filePath: string): Promise<Buffer | null> {
  return fsp.readFile(filePath).catch(() => null)
}

const TASK_LABEL = '照片解码'

export interface ImageHandlerDeps {
  getDll?: () => DllAccess
  withMutex?: <T>(task: () => T | Promise<T>) => Promise<T>
  stat?: (filePath: string) => Promise<{ size: number; isFile(): boolean } | null>
  readFile?: (filePath: string) => Promise<Buffer | null>
  findHighQualityCopy?: CopyFinder
  readExif?: (fileData: Buffer) => Promise<DecodedExif | null>
  now?: () => number
  yieldTurn?: () => Promise<void>
}

interface ResolvedDeps {
  getDll: () => DllAccess
  withMutex: <T>(task: () => T | Promise<T>) => Promise<T>
  stat: (filePath: string) => Promise<{ size: number; isFile(): boolean } | null>
  readFile: (filePath: string) => Promise<Buffer | null>
  readExif: (fileData: Buffer) => Promise<DecodedExif | null>
  now: () => number
  yieldTurn: () => Promise<void>
}

function resolveDeps(deps: ImageHandlerDeps = {}): ResolvedDeps {
  return {
    getDll: deps.getDll ?? getDll,
    withMutex: deps.withMutex ?? withDllMutex,
    stat: deps.stat ?? defaultStat,
    readFile: deps.readFile ?? defaultReadFile,
    readExif: deps.readExif ?? readExif,
    now: deps.now ?? (() => Date.now()),
    yieldTurn: deps.yieldTurn ?? (() => new Promise<void>((resolve) => setImmediate(resolve)))
  }
}

export interface DecodeSuccess {
  ok: true
  status: 'ok' | 'partial'
  photo: DecodedPhoto
  details?: PhotoProjection['details']
  exif: DecodedExif | null
  contractVersion: number
  decoderVersion: string
  warnings?: Warning[]
}

export interface DecodeFailure {
  ok: false
  status: MappedError['status']
  code: string
  error: string
  exif: DecodedExif | null
  contractVersion: number
  decoderVersion: string
  warnings?: Warning[]
}

export type DecodeResult = DecodeSuccess | DecodeFailure

interface AttemptSuccess extends PhotoProjection {
  ok: true
}

interface AttemptFailure {
  ok: false
  mapped: MappedError
}

function fail(
  code: string,
  status: DecodeFailure['status'],
  message: string,
  exif: DecodedExif | null,
  warnings?: Warning[]
): DecodeFailure {
  return {
    ok: false,
    status,
    code,
    error: message,
    exif,
    ...baseFields(warnings ? { warnings } : undefined)
  }
}

async function decodeOne(
  deps: ResolvedDeps,
  findCopy: CopyFinder,
  uidOverride: string | undefined,
  complete: boolean,
  item: LibraryItem | null
): Promise<DecodeResult> {
  if (!item) return fail(CODES.mediaNotFound, STATUS.notFound, '媒体不存在', null)
  if (item.fileType !== 'image') {
    return fail(CODES.unsupportedMediaType, STATUS.unsupportedType, '仅支持图片', null)
  }
  const stat = await deps.stat(item.filePath)
  if (!stat?.isFile()) return fail(CODES.fileUnreadable, STATUS.decoderError, '文件不可读', null)
  if (stat.size > LIMITS.maxFileSize) {
    return fail(CODES.fileTooLarge, STATUS.limitExceeded, '文件超过 10MB 上限', null)
  }
  if (stat.size < LIMITS.minFileSize) {
    return fail(CODES.fileTooSmall, STATUS.corruptedFormat, '文件过小', null)
  }
  const fileData = await deps.readFile(item.filePath)
  if (!fileData) return fail(CODES.fileUnreadable, STATUS.decoderError, '文件不可读', null)
  if (fileData.length > LIMITS.maxFileSize)
    return fail(CODES.fileTooLarge, STATUS.limitExceeded, '文件超过 10MB 上限', null)
  const exif = await deps.readExif(fileData)

  const warnings: Warning[] = []
  let uidOverrideValid: string | null = null
  if (uidOverride !== undefined) {
    if (/^\d{9,16}$/.test(uidOverride)) uidOverrideValid = uidOverride
    else warnings.push({ code: WARN.uidIgnored, field: 'uid' })
  }
  const uid =
    uidOverrideValid ??
    extractUidFromPath(item.filePath) ??
    (item.accountUid && /^\d{9,16}$/.test(item.accountUid) ? item.accountUid : null)

  const attempt = (data: Buffer, account: string | null) =>
    deps.withMutex<AttemptSuccess | AttemptFailure>(() => {
      const access = deps.getDll()
      if (!access.ok)
        return {
          ok: false,
          mapped: { code: access.code, status: STATUS.decoderUnavailable, message: access.message }
        }
      const api: DllApi = access.api
      const camKey = api.mediaKeyCameraParam()
      if (!camKey)
        return {
          ok: false,
          mapped: {
            code: CODES.cameraKeyFailed,
            status: STATUS.decoderError,
            message: '相机密钥创建失败'
          }
        }
      let uidKey: unknown = null
      try {
        uidKey = account ? api.mediaKeyFromStr(account) : null
        const first = api.decodeFileBytes(data, uidKey || camKey)
        const result =
          uidKey && (first.status !== 0 || !first.body.length)
            ? api.decodeFileBytes(data, camKey)
            : first
        if (result.status !== 0 || !result.body.length) {
          return { ok: false, mapped: mapDllStatus(first.status || result.status) }
        }
        const projected = projectPhoto(
          account ?? '',
          result.body.toString('utf8'),
          cameraReader(api, camKey),
          complete
        )
        return { ok: true, ...projected }
      } finally {
        if (uidKey && uidKey !== camKey) api.freeMediaKey(uidKey)
        api.freeMediaKey(camKey)
      }
    })

  const primary = await attempt(fileData, uid)
  if (primary.ok && !isSparsePhoto(primary.photo)) {
    return success(primary, exif, [...warnings, ...primary.warnings])
  }
  if (
    !primary.ok &&
    (primary.mapped.status === STATUS.decoderUnavailable ||
      primary.mapped.code === CODES.cameraKeyFailed)
  ) {
    return fail(primary.mapped.code, primary.mapped.status, primary.mapped.message, exif, warnings)
  }
  const siblingPath = await findCopy(item.filePath, uid)
  if (siblingPath && siblingPath !== item.filePath) {
    const meta = await deps.stat(siblingPath)
    if (meta?.isFile() && meta.size >= LIMITS.minFileSize && meta.size <= LIMITS.maxFileSize) {
      const sibling = await deps.readFile(siblingPath)
      if (sibling && sibling.length >= LIMITS.minFileSize && sibling.length <= LIMITS.maxFileSize) {
        const fallback = await attempt(sibling, uid ?? extractUidFromPath(siblingPath))
        if (fallback.ok && !isSparsePhoto(fallback.photo)) {
          return success(fallback, exif, [...warnings, ...fallback.warnings])
        }
      }
    }
  }
  if (primary.ok) return success(primary, exif, [...warnings, ...primary.warnings])
  if (!uid)
    return fail(
      CODES.uidNotFound,
      STATUS.invalidInput,
      '无法识别 UID，请手动指定账号',
      exif,
      warnings
    )
  return fail(primary.mapped.code, primary.mapped.status, primary.mapped.message, exif, warnings)
}

function success(
  { photo, details }: PhotoProjection,
  exif: DecodedExif | null,
  warnings: Warning[]
): DecodeSuccess {
  const unique: Warning[] = []
  const seen = new Set<string>()
  for (const warning of warnings) {
    const key = `${warning.code}:${warning.field ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(warning)
  }
  return {
    ok: true,
    status: unique.length > 0 ? 'partial' : 'ok',
    photo,
    ...(details ? { details } : {}),
    exif,
    ...baseFields({ warnings: unique })
  }
}

interface DecodeManySummary {
  requested: number
  processed: number
  ok: number
  partial: number
  failed: number
  byStatus: Record<string, number>
  truncatedInput: boolean
  truncated: boolean
  deduplicated: number
  pendingIds: number[]
}

export function createImageHandlers(
  ctx: BackgroundContext,
  cache: import('../cache').DecoderCache,
  logger: SafeLogger,
  deps: ImageHandlerDeps = {}
): {
  info: () => unknown
  decode: (payload: unknown) => Promise<unknown>
  decodeMany: (payload: unknown) => Promise<unknown>
} {
  const resolved = resolveDeps(deps)
  const activeCancels = new Set<() => void>()
  let hasOnCancel = false
  const task = ctx.task
  if (task?.onCancel) {
    try {
      task.onCancel(() => {
        for (const cancel of [...activeCancels]) cancel()
      })
      hasOnCancel = true
    } catch {
      hasOnCancel = false
    }
  }

  const reportTask = (update: {
    percent: number
    message: string
    state: 'running' | 'done' | 'cancelled' | 'error'
  }): void => {
    try {
      ctx.task?.report?.({ label: TASK_LABEL, ...update })
    } catch {
      // 进度上报失败不影响解码结果
    }
  }

  const info = (): unknown => {
    const access = resolved.getDll()
    const parser = getBridge()
    const formats = {
      upstreamCommit: UPSTREAM_COMMIT,
      bridge: { ok: !!parser, abi: parser?.abi ?? null },
      capabilities: [...CAPABILITIES, ...(parser ? NATIVE_CAPABILITIES : [])],
      supportedFormats: SUPPORTED_FORMATS,
      offline: true
    }
    if (!access.ok) {
      return {
        ok: false,
        status: STATUS.decoderUnavailable,
        code: access.code,
        error: access.message,
        platform: process.platform,
        ...formats,
        ...baseFields()
      }
    }
    return {
      ok: true,
      status: STATUS.ok,
      abi: access.api.abi,
      platform: process.platform,
      ...formats,
      ...baseFields()
    }
  }

  const copies = () => deps.findHighQualityCopy ?? createCopyFinder(ctx.library)
  const read = async (
    id: number,
    uid: string | undefined,
    complete: boolean,
    findCopy: CopyFinder
  ): Promise<DecodeResult> => {
    const item = await ctx.library.get(id).catch(() => null)
    const variant = JSON.stringify([complete, uid, item?.accountUid, item?.filePath])
    const valid = uid === undefined || /^\d{9,16}$/.test(uid)
    if (item && valid) {
      const cached = cache.getMedia<DecodeSuccess>(id, item.modifiedAt, variant)
      if (cached) return cached
    }
    const result = await decodeOne(resolved, findCopy, uid, complete, item)
    if (
      result.ok &&
      item &&
      valid &&
      !result.warnings?.some((w) => w.code === CODES.bridgeUnavailable) &&
      (!complete || Buffer.byteLength(JSON.stringify(result)) <= 128 * 1024)
    ) {
      cache.setMedia(id, item.modifiedAt, result, variant)
    }
    return result
  }

  const decode = async (payload: unknown): Promise<unknown> => {
    const started = resolved.now()
    const input = (payload ?? {}) as { id?: unknown; uid?: unknown; includeDetails?: boolean }
    const id = Number(input.id)
    if (!Number.isInteger(id) || id <= 0 || !Number.isSafeInteger(id)) {
      const result = fail(CODES.invalidMediaId, STATUS.invalidInput, '缺少合法媒体 id', null)
      logger.warn({
        event: 'handler',
        handler: 'decode',
        status: result.status,
        code: result.code,
        elapsedMs: resolved.now() - started
      })
      return result
    }
    const uid =
      typeof input.uid === 'string'
        ? input.uid
        : input.uid === undefined
          ? undefined
          : String(input.uid)
    let result: DecodeResult
    try {
      result = await read(id, uid, input.includeDetails !== false, copies())
    } catch (error) {
      result = fail(CODES.internalError, STATUS.decoderError, '解码器内部错误', null)
      logger.error({
        event: 'handler',
        handler: 'decode',
        status: result.status,
        code: result.code,
        elapsedMs: resolved.now() - started
      })
      void error
    }
    logger.info({
      event: 'handler',
      handler: 'decode',
      status: result.status,
      code: result.ok ? undefined : result.code,
      elapsedMs: resolved.now() - started
    })
    return result
  }

  const decodeMany = async (payload: unknown): Promise<unknown> => {
    const started = resolved.now()
    const input = (payload ?? {}) as { ids?: unknown; includeDetails?: boolean }
    const rawIds = Array.isArray(input.ids)
      ? input.ids.map((value) => Number(value)).filter((id) => Number.isSafeInteger(id) && id > 0)
      : []
    const seen = new Set<number>()
    const uniqueIds: number[] = []
    for (const id of rawIds) {
      if (!seen.has(id)) {
        seen.add(id)
        uniqueIds.push(id)
      }
    }
    const deduplicated = rawIds.length - uniqueIds.length
    const truncatedInput = uniqueIds.length > LIMITS.maxBatchIds
    const ids = uniqueIds.slice(0, LIMITS.maxBatchIds)
    const batchWarnings: Warning[] = []
    if (deduplicated > 0) batchWarnings.push({ code: WARN.duplicateIds })
    if (truncatedInput) batchWarnings.push({ code: WARN.inputTruncated })
    if (ids.length === 0) {
      return {
        ok: true,
        status: STATUS.ok,
        results: [],
        summary: {
          requested: rawIds.length,
          processed: 0,
          ok: 0,
          partial: 0,
          failed: 0,
          byStatus: {},
          truncatedInput,
          truncated: false,
          deduplicated,
          pendingIds: []
        },
        ...baseFields()
      }
    }

    const findCopy = copies()
    const results: Array<Record<string, unknown>> = []
    let bytesUsed = 0
    let sizeLimited = false
    let cancelled = false
    let timedOut = false
    let terminalPercent = 0
    let failedCount = 0
    let unexpectedError = false
    const markCancelled = (): void => {
      cancelled = true
    }
    const isCancelled = (): boolean => {
      if (cancelled) return true
      if (hasOnCancel) return false
      try {
        return ctx.task?.isCancelled?.() === true
      } catch {
        return false
      }
    }
    activeCancels.add(markCancelled)
    try {
      reportTask({ percent: 0, message: `准备解码 0/${ids.length}`, state: 'running' })
      for (let index = 0; index < ids.length; index += 1) {
        if (isCancelled()) {
          cancelled = true
          break
        }
        if (index > 0 && resolved.now() - started > LIMITS.timeBudgetMs) {
          timedOut = true
          break
        }
        const id = ids[index]
        let result: DecodeResult
        try {
          result = await read(id, undefined, input.includeDetails === true, findCopy)
        } catch {
          result = fail(CODES.internalError, STATUS.decoderError, '解码器内部错误', null)
        }
        const entry = { id, ...result }
        const bytes = Buffer.byteLength(JSON.stringify(entry)) + 1
        if (index > 0 && bytesUsed + bytes > LIMITS.maxRpcBytes - 24 * 1024) {
          sizeLimited = true
          break
        }
        bytesUsed += bytes
        results.push(entry)
        if (isCancelled()) {
          cancelled = true
          break
        }
        terminalPercent = Math.round(((index + 1) / ids.length) * 100)
        reportTask({
          percent: terminalPercent,
          message: `解码 ${index + 1}/${ids.length}`,
          state: 'running'
        })
        await resolved.yieldTurn()
      }

      const byStatus: Record<string, number> = {}
      let okCount = 0
      let partialCount = 0
      for (const item of results) {
        const status = String(item.status ?? (item.ok ? 'ok' : 'decoder-error'))
        byStatus[status] = (byStatus[status] ?? 0) + 1
        if (item.ok === true && status === 'ok') okCount += 1
        else if (item.ok === true) partialCount += 1
        else failedCount += 1
      }
      const pendingIds = uniqueIds.slice(results.length)
      const summary: DecodeManySummary = {
        requested: rawIds.length,
        processed: results.length,
        ok: okCount,
        partial: partialCount,
        failed: failedCount,
        byStatus,
        truncatedInput,
        truncated: cancelled || timedOut || sizeLimited || truncatedInput,
        deduplicated,
        pendingIds
      }
      const status = cancelled
        ? STATUS.cancelled
        : timedOut || sizeLimited || partialCount > 0 || truncatedInput
          ? STATUS.partial
          : STATUS.ok
      if (sizeLimited) batchWarnings.push({ code: CODES.resultTooLarge, field: 'results' })
      if (timedOut) batchWarnings.push({ code: CODES.timeBudgetExceeded })
      if (cancelled) batchWarnings.push({ code: CODES.cancelled })

      logger.info({
        event: 'handler',
        handler: 'decode-many',
        status,
        elapsedMs: resolved.now() - started,
        count: results.length
      })
      return {
        ok: !cancelled,
        status,
        results,
        summary,
        ...(pendingIds.length > 0 ? { pendingIds } : {}),
        ...baseFields({ warnings: batchWarnings })
      }
    } catch (error) {
      unexpectedError = true
      throw error
    } finally {
      activeCancels.delete(markCancelled)
      if (unexpectedError) {
        reportTask({ percent: terminalPercent, message: '解码失败', state: 'error' })
      } else if (cancelled) {
        reportTask({
          percent: Math.round((results.length / ids.length) * 100),
          message: `已取消 ${results.length}/${ids.length}`,
          state: 'cancelled'
        })
      } else {
        const base =
          timedOut || sizeLimited || truncatedInput
            ? `已解码 ${results.length}/${ids.length}，其余待续`
            : `解码完成 ${results.length}/${ids.length}`
        reportTask({
          percent: Math.round((results.length / ids.length) * 100),
          message: failedCount > 0 ? `${base}（失败 ${failedCount}）` : base,
          state: 'done'
        })
      }
    }
  }

  return { info, decode, decodeMany }
}
