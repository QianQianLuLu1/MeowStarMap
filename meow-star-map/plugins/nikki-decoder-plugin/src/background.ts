import { DecoderCache } from './cache'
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

  ctx.handlers.register('info', () => image.info())
  ctx.handlers.register('decode', (payload) => image.decode(payload))
  ctx.handlers.register('decode-many', (payload) => image.decodeMany(payload))
  ctx.handlers.register('share-code-parse', (payload) => share.shareCodeParse(payload))
  ctx.handlers.register('params-export', (payload) => archive.paramsExport(payload))
  ctx.handlers.register('params-import', (payload) => archive.paramsImport(payload))
  ctx.handlers.register('cache-clear', (payload) => archive.cacheClear(payload))
}