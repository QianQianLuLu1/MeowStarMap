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

  entries(): IterableIterator<[K, V]> {
    return this.map.entries()
  }
}

interface MediaEntry<V> {
  modifiedAt: string
  versionKey: string
  value: V
  persistable: boolean
}

export interface MediaCacheSnapshot {
  version: 1
  versionKey: string
  entries: Array<{ key: string; modifiedAt: string; value: unknown }>
}

export type CacheScope = 'all' | 'media' | 'share-code'

/** 解码结果缓存：键含解码器/契约版本与媒体修改时间，不存敏感原文；基础结果可持久化 */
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

  setMedia(
    id: number,
    modifiedAt: string,
    value: unknown,
    variant = 'basic',
    persistable = false
  ): void {
    this.media.set(id + ':' + variant, {
      modifiedAt,
      versionKey: DecoderCache.versionKey(),
      value,
      persistable
    })
  }

  snapshot(): MediaCacheSnapshot {
    const entries: MediaCacheSnapshot['entries'] = []
    for (const [key, entry] of this.media.entries()) {
      if (!entry.persistable || entry.versionKey !== DecoderCache.versionKey()) continue
      entries.push({ key, modifiedAt: entry.modifiedAt, value: entry.value })
    }
    return { version: 1, versionKey: DecoderCache.versionKey(), entries }
  }

  restore(raw: unknown): number {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 0
    const snapshot = raw as Partial<MediaCacheSnapshot>
    if (
      snapshot.version !== 1 ||
      snapshot.versionKey !== DecoderCache.versionKey() ||
      !Array.isArray(snapshot.entries)
    ) {
      return 0
    }
    let restored = 0
    for (const item of snapshot.entries.slice(0, LIMITS.mediaCacheSize)) {
      if (typeof item !== 'object' || item === null) continue
      const entry = item as { key?: unknown; modifiedAt?: unknown; value?: unknown }
      if (
        typeof entry.key !== 'string' ||
        typeof entry.modifiedAt !== 'string' ||
        typeof entry.value !== 'object' ||
        entry.value === null ||
        typeof (entry.value as { ok?: unknown }).ok !== 'boolean' ||
        typeof (entry.value as { status?: unknown }).status !== 'string'
      ) {
        continue
      }
      this.media.set(entry.key, {
        modifiedAt: entry.modifiedAt,
        versionKey: DecoderCache.versionKey(),
        value: entry.value,
        persistable: true
      })
      restored += 1
    }
    return restored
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
