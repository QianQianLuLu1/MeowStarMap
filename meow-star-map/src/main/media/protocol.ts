import path from 'node:path'
import { net, protocol } from 'electron'
import { pathToFileURL } from 'node:url'
import type { SqliteDatabase } from '../database/sqlite'
import type { ThumbnailQuality, ThumbnailService } from './thumbnail-service'

export const MEDIA_SCHEME = 'media'

/** 必须在 app ready 之前调用；corsEnabled 让渲染层能对底图做 canvas 取样（亮度自适应） */
export function registerMediaSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true
      }
    }
  ])
}

const THUMB_QUALITIES = new Set<ThumbnailQuality>(['low', 'standard', 'high'])

function notFound(): Response {
  return new Response('', { status: 404 })
}

/**
 * media://thumb/?path=...&q=standard —— 按需生成并返回缩略图
 * media://photo/?path=...            —— 返回原图/原视频
 *
 * 只服务数据库中已入库的路径，避免渲染层任意读盘。
 */
export function registerMediaProtocol(deps: {
  db: SqliteDatabase
  thumbnails: ThumbnailService
  log: (message: string) => void
}): void {
  const inLibrary = deps.db.prepare<{ ok: number }>(
    'SELECT 1 AS ok FROM media_files WHERE file_path = ? LIMIT 1'
  )

  protocol.handle(MEDIA_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      const target = url.searchParams.get('path')
      if (!target || !path.isAbsolute(target)) return notFound()
      if (!inLibrary.get(target)) return notFound()

      if (url.hostname === 'photo') {
        return net.fetch(pathToFileURL(target).toString())
      }
      if (url.hostname === 'thumb') {
        const rawQuality = url.searchParams.get('q') ?? 'standard'
        const quality: ThumbnailQuality = THUMB_QUALITIES.has(rawQuality as ThumbnailQuality)
          ? (rawQuality as ThumbnailQuality)
          : 'standard'
        const thumbnailPath = await deps.thumbnails.getThumbnail(target, quality)
        return net.fetch(pathToFileURL(thumbnailPath).toString())
      }
      return notFound()
    } catch (error) {
      deps.log(`[media] 协议请求失败 ${request.url}: ${String(error)}`)
      return notFound()
    }
  })
}
