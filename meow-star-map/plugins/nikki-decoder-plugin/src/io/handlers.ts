import { CODES, STATUS } from '../contract'
import type { DecoderCache, CacheScope } from '../cache'

import { failureEnvelope, baseFields, PluginError } from '../errors'
import type { SafeLogger } from '../log'
import { exportArchive, importArchivePayload } from './params-archive'

const CACHE_SCOPES: CacheScope[] = ['all', 'media', 'share-code']

export function createArchiveHandlers(
  cache: DecoderCache,
  logger: SafeLogger,
  now: () => number = () => Date.now()
): {
  paramsExport: (payload: unknown) => unknown
  paramsImport: (payload: unknown) => unknown
  cacheClear: (payload: unknown) => unknown
} {
  const paramsExport = (payload: unknown): unknown => {
    const started = now()
    try {
      const archive = exportArchive(payload)
      logger.info({
        event: 'handler',
        handler: 'params-export',
        status: STATUS.ok,
        elapsedMs: now() - started,
        count: archive.items.length,
        formatVersion: archive.formatVersion
      })
      return {
        ok: true,
        status: STATUS.ok,
        archive,
        ...baseFields()
      }
    } catch (error) {
      const envelope = failureEnvelope(error)
      logger.warn({
        event: 'handler',
        handler: 'params-export',
        status: envelope.status,
        code: envelope.code,
        elapsedMs: now() - started
      })
      return envelope
    }
  }

  const paramsImport = (payload: unknown): unknown => {
    const started = now()
    const result = importArchivePayload(payload)
    logger.info({
      event: 'handler',
      handler: 'params-import',
      status: String(result.status),
      code: typeof result.code === 'string' ? result.code : undefined,
      elapsedMs: now() - started,
      count:
        typeof result.summary === 'object' && result.summary !== null
          ? Number((result.summary as Record<string, unknown>).accepted ?? 0)
          : undefined
    })
    return result
  }

  const cacheClear = (payload: unknown): unknown => {
    try {
      if (payload !== undefined && payload !== null && (typeof payload !== 'object' || Array.isArray(payload))) {
        return failureEnvelope(new PluginError(CODES.invalidInput, STATUS.invalidInput, '参数必须为对象'))
      }
      const scopeRaw = (payload as Record<string, unknown> | null | undefined)?.scope
      if (scopeRaw !== undefined && !CACHE_SCOPES.includes(scopeRaw as CacheScope)) {
        return failureEnvelope(
          new PluginError(CODES.invalidInput, STATUS.invalidInput, 'scope 只能是 all/media/share-code')
        )
      }
      const scope: CacheScope = (scopeRaw as CacheScope | undefined) ?? 'all'
      const cleared = cache.clear(scope)
      return {
        ok: true,
        status: STATUS.ok,
        scope,
        cleared,
        ...baseFields()
      }
    } catch {
      return failureEnvelope(new PluginError(CODES.internalError, STATUS.decoderError, '解码器内部错误'))
    }
  }


  return { paramsExport, paramsImport, cacheClear }
}