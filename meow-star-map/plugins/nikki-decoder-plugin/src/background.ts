import { DecoderCache, type CacheScope } from './cache'
import { CODES, LIMITS, STATUS } from './contract'
import { failureEnvelope, PluginError } from './errors'
import { parseCameraInput } from './image/camera'
import { parsePayloadInput, parseShareHistory, parseShareQr } from './share/import'
import { importParamBox, exportParamBox } from './io/parambox'
import { ResultPages } from './io/results'
import { isObject } from './document'
import type { BackgroundContext } from './context'
import { createImageHandlers } from './image/handlers'
import { createArchiveHandlers } from './io/handlers'
import { createSafeLogger } from './log'
import { createShareHandlers } from './share/handlers'

export type { BackgroundContext } from './context'

/**
 * nikki.decoder 主进程后台入口：只做轻量注册，不在 activate 中加载 DLL 或读文件。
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

  const pages = new ResultPages()
  const register = (
    name: string,
    handler: (payload: unknown) => unknown,
    scope: CacheScope = 'all'
  ) => {
    ctx.handlers.register(name, async (payload) => {
      try {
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
  register('cache-clear', (payload) => {
    const result = archive.cacheClear(payload)
    if (isObject(result) && result.ok === true) pages.clear(result.scope as CacheScope)
    return result
  })
}
