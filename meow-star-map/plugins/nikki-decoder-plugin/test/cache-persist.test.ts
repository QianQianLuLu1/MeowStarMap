import { describe, expect, it } from 'vitest'
import { DecoderCache } from '../src/cache'
import { clearMediaCacheStore, persistMediaCache, restoreMediaCache } from '../src/cache-store'

function memoryFiles() {
  const files = new Map<string, string>()
  return {
    files: {
      readBase64: async (path: string) => files.get(path) ?? '',
      writeBase64: async (path: string, data: string) => {
        files.set(path, data)
      },
      remove: async (path: string) => {
        files.delete(path)
      }
    },
    stored: files
  }
}

describe('基础解码缓存持久化', () => {
  it('只持久化基础结果，恢复后按修改时间命中并随版本失效', async () => {
    const { files, stored } = memoryFiles()
    const cache = new DecoderCache()
    const value = { ok: true, status: 'ok', photo: { uid: '123456789', format: 'diy' } }
    cache.setMedia(1, 'm1', value, '["false",false,null,"u","p"]', true)
    cache.setMedia(2, 'm2', { ok: true, status: 'ok', photo: {}, details: {} }, '["true",true,null,"u","p"]', false)
    const saved = await persistMediaCache({ files }, cache)
    expect(saved.entries).toBe(1)
    expect(stored.size).toBe(1)

    const restored = new DecoderCache()
    expect(await restoreMediaCache({ files }, restored)).toBe(1)
    expect(restored.getMedia(1, 'm1', '["false",false,null,"u","p"]')).toEqual(value)
    expect(restored.getMedia(1, 'other', '["false",false,null,"u","p"]')).toBeUndefined()
    expect(restored.getMedia(2, 'm2', '["true",true,null,"u","p"]')).toBeUndefined()

    await clearMediaCacheStore({ files })
    expect(stored.size).toBe(0)
  })

  it('损坏或版本不匹配的缓存文件被忽略', async () => {
    const { files } = memoryFiles()
    await files.writeBase64('cache/media-cache.v1.json.gz', 'not-gzip')
    const cache = new DecoderCache()
    expect(await restoreMediaCache({ files }, cache)).toBe(0)
    expect(cache.snapshot().entries).toEqual([])
  })
})
