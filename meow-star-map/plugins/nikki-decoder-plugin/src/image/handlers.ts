import { CODES, LIMITS, STATUS, WARN, type Warning } from '../contract'
import type { BackgroundContext, LibraryItem } from '../context'
import { getDll, withDllMutex, type DllAccess, type DllApi } from '../dll'
import { baseFields, mapDllStatus, type MappedError } from '../errors'
import type { SafeLogger } from '../log'
import { CAPABILITIES, SUPPORTED_FORMATS } from '../version'
import { buildPhoto, parseCameraParamsText, type DecodedPhoto } from './photo-parse'
import fsp from 'node:fs/promises'
import path from 'node:path'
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

/** 游戏会为同一张照片另存高质版本；元数据只在 NikkiPhotos_HighQuality 里 */
async function defaultFindHighQualityCopy(filePath: string): Promise<string | null> {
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
    if (stat?.isFile() && stat.size <= LIMITS.maxFileSize) return candidate
  }
  return null
}

const TASK_LABEL = '照片解码'

export interface ImageHandlerDeps {
  getDll?: () => DllAccess
  withMutex?: <T>(task: () => T | Promise<T>) => Promise<T>
  stat?: (filePath: string) => Promise<{ size: number; isFile(): boolean } | null>
  readFile?: (filePath: string) => Promise<Buffer | null>
  findHighQualityCopy?: (filePath: string) => Promise<string | null>
  readExif?: (fileData: Buffer) => Promise<DecodedExif | null>
  now?: () => number
  yieldTurn?: () => Promise<void>
}

interface ResolvedDeps {
  getDll: () => DllAccess
  withMutex: <T>(task: () => T | Promise<T>) => Promise<T>
  stat: (filePath: string) => Promise<{ size: number; isFile(): boolean } | null>
  readFile: (filePath: string) => Promise<Buffer | null>
  findHighQualityCopy: (filePath: string) => Promise<string | null>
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
    findHighQualityCopy: deps.findHighQualityCopy ?? defaultFindHighQualityCopy,
    readExif: deps.readExif ?? readExif,
    now: deps.now ?? (() => Date.now()),
    yieldTurn:
      deps.yieldTurn ?? (() => new Promise<void>((resolve) => setImmediate(resolve)))
  }
}

export interface DecodeSuccess {
  ok: true
  status: 'ok' | 'partial'
  photo: DecodedPhoto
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

interface AttemptSuccess {
  ok: true
  photo: DecodedPhoto
  warnings: Warning[]
}

interface AttemptFailure {
  ok: false
  mapped: MappedError
}

function fail(code: string, status: DecodeFailure['status'], message: string, exif: DecodedExif | null, warnings?: Warning[]): DecodeFailure {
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
  ctx: BackgroundContext,
  deps: ResolvedDeps,
  id: number,
  uidOverride?: string
): Promise<DecodeResult> {
  const item = await ctx.library.get(id)
  if (!item) return fail(CODES.mediaNotFound, STATUS.notFound, '媒体不存在', null)
  if (item.fileType !== 'image') {
    return fail(CODES.unsupportedMediaType, STATUS.unsupportedType, '仅支持图片', null)
  }
  const stat = await deps.stat(item.filePath)
  if (!stat) return fail(CODES.fileUnreadable, STATUS.decoderError, '文件不可读', null)
  if (stat.size > LIMITS.maxFileSize) {
    return fail(CODES.fileTooLarge, STATUS.limitExceeded, '文件超过 10MB 上限', null)
  }
  if (stat.size < LIMITS.minFileSize) {
    return fail(CODES.fileTooSmall, STATUS.corruptedFormat, '文件过小', null)
  }
  const fileData = await deps.readFile(item.filePath)
  if (!fileData) return fail(CODES.fileUnreadable, STATUS.decoderError, '文件不可读', null)
  const exif = await deps.readExif(fileData)

  // 低清副本解不出数据时改用同名高质照片；两者是同一张照片，只差分辨率与载荷
  const siblingPath = await deps.findHighQualityCopy(item.filePath)
  const siblingData = siblingPath ? await deps.readFile(siblingPath) : null

  const warnings: Warning[] = []
  let uidOverrideValid: string | null = null
  if (uidOverride !== undefined) {
    if (/^\d{9,16}$/.test(uidOverride)) uidOverrideValid = uidOverride
    else warnings.push({ code: WARN.uidIgnored, field: 'uid' })
  }
  const uid =
    uidOverrideValid ??
    extractUidFromPath(item.filePath) ??
    // 系统截图路径不含 UID 目录，用高质副本的路径反推
    (siblingPath ? extractUidFromPath(siblingPath) : null)
  if (!uid) {
    return fail(
      CODES.uidNotFound,
      STATUS.invalidInput,
      '无法从路径识别 UID（可在插件参数中手动指定）',
      exif,
      warnings
    )
  }

  return deps.withMutex(async () => {
    const access = deps.getDll()
    if (!access.ok) {
      return fail(access.code, STATUS.decoderUnavailable, access.message, exif, warnings)
    }
    const api: DllApi = access.api
    const camKey = api.mediaKeyCameraParam()
    if (!camKey) return fail(CODES.cameraKeyFailed, STATUS.decoderError, '相机密钥创建失败', exif, warnings)

    const attempt = (buffer: Buffer, pathUid: string): AttemptSuccess | AttemptFailure => {
      let uidKey = api.mediaKeyFromStr(pathUid)
      const usedFallback = !uidKey
      if (!uidKey) uidKey = camKey
      try {
        const first = api.decodeFileBytes(buffer, uidKey)
        let body = first.status === 0 && first.body.length > 0 ? first.body : null
        if (first.status !== 0 && !usedFallback) {
          const retry = api.decodeFileBytes(buffer, camKey)
          body = retry.status === 0 && retry.body.length > 0 ? retry.body : null
        }
        if (!body) {
          return { ok: false, mapped: mapDllStatus(first.status) }
        }

        const attemptWarnings: Warning[] = []
        const photoText = body.toString('utf-8')
        const match = photoText.match(/"CameraParams":"([^"]+)"/)
        if (!match) {
          const built = buildPhoto(pathUid, photoText, null)
          attemptWarnings.push(...built.warnings, { code: CODES.paramsNotContained })
          return { ok: true, photo: built.photo, warnings: attemptWarnings }
        }
        const b64 = Buffer.from(match[1].replace(/\\\//g, '/'), 'utf-8')
        const second = api.decryptBase64(b64, camKey)
        let cameraArr: unknown[] | null = null
        let csvForm = false
        if (second.status === 0 && second.text) {
          const parsedCamera = parseCameraParamsText(second.text)
          if (parsedCamera.ok && parsedCamera.arr) {
            cameraArr = parsedCamera.arr
            csvForm = parsedCamera.csvForm
          } else {
            attemptWarnings.push({ code: WARN.partialFields, field: 'cameraParams' })
          }
        } else {
          attemptWarnings.push({ code: WARN.partialFields, field: 'cameraParams' })
        }
        const built = buildPhoto(pathUid, photoText, cameraArr, csvForm)
        attemptWarnings.push(...built.warnings)
        return { ok: true, photo: built.photo, warnings: attemptWarnings }
      } finally {
        if (uidKey !== camKey) api.freeMediaKey(uidKey)
      }
    }

    try {
      const primary = attempt(fileData, uid)
      if (primary.ok && !isSparsePhoto(primary.photo)) {
        return success(primary.photo, exif, [...warnings, ...primary.warnings])
      }
      if (siblingData && siblingPath) {
        const siblingUid = extractUidFromPath(siblingPath) ?? uid
        const fallback = attempt(siblingData, siblingUid)
        if (fallback.ok && !isSparsePhoto(fallback.photo)) {
          return success(fallback.photo, exif, [...warnings, ...fallback.warnings])
        }
      }
      if (primary.ok) return success(primary.photo, exif, [...warnings, ...primary.warnings])
      return fail(
        primary.mapped.code,
        primary.mapped.status,
        primary.mapped.message,
        exif,
        warnings
      )
    } finally {
      api.freeMediaKey(camKey)
    }
  })
}

function success(photo: DecodedPhoto, exif: DecodedExif | null, warnings: Warning[]): DecodeSuccess {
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
    if (!access.ok) {
      return {
        ok: false,
        status: STATUS.decoderUnavailable,
        code: access.code,
        error: access.message,
        platform: process.platform,
        ...baseFields()
      }
    }
    return {
      ok: true,
      status: STATUS.ok,
      abi: access.api.abi,
      platform: process.platform,
      capabilities: [...CAPABILITIES],
      supportedFormats: SUPPORTED_FORMATS,
      ...baseFields()
    }
  }

  const decode = async (payload: unknown): Promise<unknown> => {
    const started = resolved.now()
    const input = (payload ?? {}) as { id?: unknown; uid?: unknown }
    const id = Number(input.id)
    if (!Number.isInteger(id) || id <= 0 || !Number.isSafeInteger(id)) {
      const result = fail(CODES.invalidMediaId, STATUS.invalidInput, '缺少合法媒体 id', null)
      logger.warn({ event: 'handler', handler: 'decode', status: result.status, code: result.code, elapsedMs: resolved.now() - started })
      return result
    }
    const uid = typeof input.uid === 'string' ? input.uid : input.uid === undefined ? undefined : String(input.uid)
    let result: DecodeResult
    try {
      result = await decodeOne(ctx, resolved, id, uid)
      if (result.ok) {
        const item = await ctx.library.get(id)
        if (item) cache.setMedia(id, item.modifiedAt, result)
      }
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
    const input = (payload ?? {}) as { ids?: unknown }
    const rawIds = Array.isArray(input.ids)
      ? input.ids.map((value) => Number(value)).filter((id) => Number.isInteger(id) && id > 0)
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

    const results: Array<Record<string, unknown>> = []
    const pendingIds: number[] = []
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
          pendingIds.push(...ids.slice(index))
          break
        }
        if (index > 0 && resolved.now() - started > LIMITS.timeBudgetMs) {
          timedOut = true
          pendingIds.push(...ids.slice(index))
          break
        }
        const id = ids[index]
        const item: LibraryItem | null = await ctx.library.get(id).catch(() => null)
        const cached = item ? cache.getMedia<DecodeSuccess>(id, item.modifiedAt) : undefined
        if (cached) {
          results.push({ id, ...cached })
        } else {
          try {
            const result = await decodeOne(ctx, resolved, id)
            if (result.ok) {
              if (item) cache.setMedia(id, item.modifiedAt, result)
              results.push({ id, ...result })
            } else {
              results.push({ id, ...result })
            }
          } catch {
            const failure = fail(CODES.internalError, STATUS.decoderError, '解码器内部错误', null)
            results.push({ id, ...failure })
          }
        }
        if (isCancelled()) {
          cancelled = true
          pendingIds.push(...ids.slice(index + 1))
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
      const summary: DecodeManySummary = {
        requested: rawIds.length,
        processed: results.length,
        ok: okCount,
        partial: partialCount,
        failed: failedCount,
        byStatus,
        truncatedInput,
        truncated: cancelled || timedOut || truncatedInput,
        deduplicated,
        pendingIds
      }
      const status = cancelled
        ? STATUS.cancelled
        : timedOut || partialCount > 0 || truncatedInput
          ? STATUS.partial
          : STATUS.ok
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
        const base = timedOut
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