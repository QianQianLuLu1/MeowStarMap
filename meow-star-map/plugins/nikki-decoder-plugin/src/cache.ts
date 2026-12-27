import { LIMITS } from './contract'
import { CONTRACT_VERSION, DECODER_VERSION } from './version'

export class BoundedCache<K, V> {
  private readonly map = new Map<K, V>()

  constructor(private readonly max: number) {}

  get size(): number {
    return this.map.size
  }

  get(key: K): V | undefined {
    const value = this.map.get(key)
    if (value !== undefined) {
      // 刷新最近使用顺序
      this.map.delete(key)
      this.map.set(key, value)
    }
    return value
  }

  set(key: K, value: V): void {
    if (this.map.has(key)) this.map.delete(key)
    this.map.set(key, value)
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value as K | undefined
      if (oldest === undefined) break
      this.map.delete(oldest)
    }
  }

  delete(key: K): boolean {
    return this.map.delete(key)
  }

  clear(): number {
    const count = this.map.size
    this.map.clear()
    return count
  }
}

interface MediaEntry<V> {
  modifiedAt: string
  versionKey: string
  value: V
}

export type CacheScope = 'all' | 'media' | 'share-code'

/** 解码结果缓存：仅内存，键包含解码器/契约版本与媒体修改时间，不存敏感原文 */
export class DecoderCache {
  private readonly media = new BoundedCache<string, MediaEntry<unknown>>(LIMITS.mediaCacheSize)
  private readonly shareCodes = new BoundedCache<string, unknown>(LIMITS.shareCodeCacheSize)

  private static versionKey(): string {
    return `${DECODER_VERSION}:${CONTRACT_VERSION}`
  }

  getMedia<T>(id: number, modifiedAt: string, variant = 'basic'): T | undefined {
    const key = id + ':' + variant
    const entry = this.media.get(key)
    if (!entry) return undefined
    if (entry.modifiedAt !== modifiedAt || entry.versionKey !== DecoderCache.versionKey()) {
      this.media.delete(key)
      return undefined
    }
    return entry.value as T
  }

  setMedia(id: number, modifiedAt: string, value: unknown, variant = 'basic'): void {
    this.media.set(id + ':' + variant, { modifiedAt, versionKey: DecoderCache.versionKey(), value })
  }

  getShareCode<T>(fingerprintHex: string): T | undefined {
    const key = `${DecoderCache.versionKey()}:${fingerprintHex}`
    return this.shareCodes.get(key) as T | undefined
  }

  setShareCode(fingerprintHex: string, value: unknown): void {
    const key = `${DecoderCache.versionKey()}:${fingerprintHex}`
    this.shareCodes.set(key, value)
  }

  clear(scope: CacheScope = 'all'): number {
    if (scope === 'media') return this.media.clear()
    if (scope === 'share-code') return this.shareCodes.clear()
    return this.media.clear() + this.shareCodes.clear()
  }
}
