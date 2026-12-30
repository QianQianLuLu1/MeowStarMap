import { gunzipSync, gzipSync } from 'node:zlib'
import type { DecoderCache } from './cache'
import type { BackgroundContext } from './context'

const CACHE_PATH = 'cache/media-cache.v1.json.gz'
const MAX_DECOMPRESSED_BYTES = 64 * 1024 * 1024
const MAX_COMPRESSED_BYTES = 6 * 1024 * 1024

/** 从插件私有目录恢复基础解码缓存；版本不匹配、损坏或缺失时静默忽略 */
export async function restoreMediaCache(
  ctx: Pick<BackgroundContext, 'files'>,
  cache: DecoderCache
): Promise<number> {
  if (!ctx.files) return 0
  try {
    const encoded = await ctx.files.readBase64(CACHE_PATH)
    if (!encoded) return 0
    const compressed = Buffer.from(encoded, 'base64')
    if (compressed.length === 0 || compressed.length > MAX_COMPRESSED_BYTES) return 0
    const raw = gunzipSync(compressed, { maxOutputLength: MAX_DECOMPRESSED_BYTES })
    return cache.restore(JSON.parse(raw.toString('utf8')))
  } catch {
    return 0
  }
}

export async function persistMediaCache(
  ctx: Pick<BackgroundContext, 'files'>,
  cache: DecoderCache
): Promise<{ entries: number; bytes: number }> {
  if (!ctx.files) return { entries: 0, bytes: 0 }
  const snapshot = cache.snapshot()
  const compressed = gzipSync(Buffer.from(JSON.stringify(snapshot), 'utf8'))
  if (compressed.length > MAX_COMPRESSED_BYTES) {
    throw new Error('解码缓存超过持久化上限')
  }
  await ctx.files.writeBase64(CACHE_PATH, compressed.toString('base64'))
  return { entries: snapshot.entries.length, bytes: compressed.length }
}

export async function clearMediaCacheStore(ctx: Pick<BackgroundContext, 'files'>): Promise<void> {
  if (!ctx.files) return
  try {
    await ctx.files.remove(CACHE_PATH)
  } catch {
    /* 文件不存在或删除失败不阻断内存清理 */
  }
}
