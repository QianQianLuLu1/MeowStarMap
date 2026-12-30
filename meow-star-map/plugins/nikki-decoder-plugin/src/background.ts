import { DecoderCache, type CacheScope } from './cache'
import { clearMediaCacheStore, persistMediaCache, restoreMediaCache } from './cache-store'
import { CODES, LIMITS, STATUS } from './contract'
import { failureEnvelope, PluginError } from './errors'
import { parseCameraInput } from './image/camera'
import { parsePayloadInput, parseShareHistory, parseShareQr } from './share/import'
import { importParamBox, exportParamBox } from './io/parambox'
import { ResultPages } from './io/results'
import { isObject } from './document'
import type { BackgroundContext } from './context'
import { createImageHandlers } from './image/handlers'
import { runAutoDecode } from './image/auto-decode'
import { createArchiveHandlers } from './io/handlers'
import { createSafeLogger } from './log'
import { createShareHandlers } from './share/handlers'

export type { BackgroundContext } from './context'

/**
 * nikki.decoder 主进程后台入口：轻量注册并异步恢复基础解码缓存，不在 activate 中加载 DLL。
 * 所有 handler 永远返回结构化结果，不向宿主抛错。
 */
export function activate(ctx: BackgroundContext): void {
  const cache = new DecoderCache()
  const logger = createSafeLogger((level, message) => {
    try {
      ctx.log(level, message)
    } catch {
      /* 日志失败不影响主流程 */
    }
  })

  const image = createImageHandlers(ctx, cache, logger)
  const share = createShareHandlers(ctx, cache, logger)
  const archive = createArchiveHandlers(cache, logger)
  const cacheReady = restoreMediaCache(ctx, cache).then((count) => {
    if (count > 0) logger.info({ event: 'cache', handler: 'restore', status: 'ok', count })
    return count
  })

  const pages = new ResultPages()
  const register = (
    name: string,
    handler: (payload: unknown) => unknown,
    scope: CacheScope = 'all'
  ) => {
    ctx.handlers.register(name, async (payload) => {
      try {
        await cacheReady
        if (
          payload !== undefined &&
          Buffer.byteLength(JSON.stringify(payload)) > LIMITS.maxRpcBytes
        ) {
          throw new PluginError(
            CODES.invalidInput,
            STATUS.limitExceeded,
            '请求超过 1MB，请使用本地工具'
          )
        }
        return pages.publish(await handler(payload), scope)
      } catch (error) {
        return failureEnvelope(error)
      }
    })
  }
  register('info', image.info)
  register('decode', image.decode, 'media')
  register('decode-many', image.decodeMany, 'media')
  register('decode-cached', image.decodeCachedMany, 'media')
  register(
    'auto-decode',
    async () => {
      const result = await runAutoDecode(
        ctx,
        image.decodeMany,
        logger.info,
        (item) => image.isCached(item, false, false)
      )
      if (result.processed > 0) {
        try {
          const saved = await persistMediaCache(ctx, cache)
          if (saved.entries > 0) {
            logger.info({
              event: 'cache',
              handler: 'persist',
              status: 'ok',
              count: saved.entries
            })
          }
        } catch {
          logger.warn({ event: 'cache', handler: 'persist', status: 'error' })
        }
      }
      return result
    },
    'media'
  )
  register('camera-params-parse', parseCameraInput, 'media')
  register('share-code-parse', share.shareCodeParse, 'share-code')
  register('share-payload-parse', parsePayloadInput, 'share-code')
  register('share-history-parse', parseShareHistory, 'share-code')
  register('share-qr-parse', (payload) => parseShareQr(ctx, payload), 'share-code')
  register('params-export', archive.paramsExport)
  register('params-import', archive.paramsImport)
  register('parambox-import', importParamBox)
  register('parambox-export', exportParamBox)
  register('result-read', (payload) => pages.read(payload))
  register('cache-clear', async (payload) => {
    const result = archive.cacheClear(payload)
    if (isObject(result) && result.ok === true) {
      pages.clear(result.scope as CacheScope)
      if (result.scope !== 'share-code') await clearMediaCacheStore(ctx)
    }
    return result
  })
}
