import crypto from 'node:crypto'
import fs from 'node:fs'
import type { Stats } from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

export type ThumbnailQuality = 'low' | 'standard' | 'high'

interface QualitySpec {
  suffix: string
  maxEdge: number
  quality: number
}

const QUALITY_SPECS: Record<ThumbnailQuality, QualitySpec> = {
  low: { suffix: '_low', maxEdge: 64, quality: 30 },
  standard: { suffix: '', maxEdge: 320, quality: 85 },
  high: { suffix: '_high', maxEdge: 512, quality: 90 }
}

/** 源图长边不超过该值时直接引用原图，省一次解码（旧版同口径） */
const SELF_THUMBNAIL_MAX_EDGE = 512
const HASH_READ_SIZE = 1024 * 1024

/** 全局生成并发上限：图库一次可能请求上百张，sharp 解码不能无限并发 */
const MAX_CONCURRENT_GENERATIONS = 4
/** L1：已解析缩略图路径的内存缓存上限；命中后不再计算 hash 或触发生成 */
const MAX_RESOLVED_ENTRIES = 4000

/**
 * 按内容 hash 命名的缩略图缓存：文件移动后缓存仍有效。
 * 生成走 sharp，多档位（64/320/512）按需产生。
 */
export class ThumbnailService {
  private locks = new Map<string, Promise<string>>()
  private targetLocks = new Map<string, Promise<string>>()
  private hashCache = new Map<string, { hash: string; mtime: number; size: number }>()
  /** `${quality}:${filePath}` → 已解析路径，附带源文件 mtime/size 用于失效 */
  private resolvedCache = new Map<
    string,
    { path: string; mtime: number; size: number }
  >()
  private activeGenerations = 0
  private waiters: Array<() => void> = []

  constructor(
    private readonly cacheDir: string,
    private readonly log: (message: string) => void = () => {}
  ) {}

  async getThumbnail(filePath: string, quality: ThumbnailQuality = 'standard'): Promise<string> {
    const key = `${quality}:${filePath}`
    let stats: Stats
    try {
      stats = await fsp.stat(filePath)
    } catch (error) {
      this.resolvedCache.delete(key)
      throw error
    }
    const memory = this.resolvedCache.get(key)
    if (memory && memory.mtime === stats.mtimeMs && memory.size === stats.size) {
      // LRU 触碰：重新插入到末尾
      this.resolvedCache.delete(key)
      this.resolvedCache.set(key, memory)
      return memory.path
    }
    if (memory) this.resolvedCache.delete(key)

    const existing = this.locks.get(key)
    if (existing) return existing
    const task = this.generateCoalesced(filePath, quality)
      .then((thumbnailPath) => {
        this.rememberResolved(key, thumbnailPath, stats.mtimeMs, stats.size)
        return thumbnailPath
      })
      .finally(() => this.locks.delete(key))
    this.locks.set(key, task)
    return task
  }

  private rememberResolved(
    key: string,
    thumbnailPath: string,
    mtime: number,
    size: number
  ): void {
    this.resolvedCache.delete(key)
    this.resolvedCache.set(key, { path: thumbnailPath, mtime, size })
    while (this.resolvedCache.size > MAX_RESOLVED_ENTRIES) {
      const oldest = this.resolvedCache.keys().next().value as string | undefined
      if (!oldest) break
      this.resolvedCache.delete(oldest)
    }
  }

  /** 同一内容 hash 的缓存目标合并生成：重复图片/多路径引用不会同时解码 */
  private async generateCoalesced(
    filePath: string,
    quality: ThumbnailQuality
  ): Promise<string> {
    const hash = await this.contentHash(filePath)
    const targetKey = `${quality}:${hash}`
    const existing = this.targetLocks.get(targetKey)
    if (existing) return existing
    const task = this.withGenerationSlot(() => this.generate(filePath, quality, hash)).finally(
      () => this.targetLocks.delete(targetKey)
    )
    this.targetLocks.set(targetKey, task)
    return task
  }

  private async withGenerationSlot<T>(task: () => Promise<T>): Promise<T> {
    if (this.activeGenerations >= MAX_CONCURRENT_GENERATIONS) {
      await new Promise<void>((resolve) => this.waiters.push(resolve))
    }
    this.activeGenerations += 1
    try {
      return await task()
    } finally {
      this.activeGenerations -= 1
      this.waiters.shift()?.()
    }
  }

  /**
   * 源文件删除前清理其三档缓存缩略图。缓存按内容 hash 命名、不落库路径，
   * 因此必须在文件还在时算 hash；文件已不可读则静默返回（缓存留待后续 GC）。
   */
  async purge(filePath: string): Promise<void> {
    let hash: string
    try {
      hash = await this.contentHash(filePath)
    } catch {
      return
    }
    this.hashCache.delete(filePath)
    for (const key of [...this.resolvedCache.keys()]) {
      if (key.slice(key.indexOf(':') + 1) === filePath) this.resolvedCache.delete(key)
    }
    for (const spec of Object.values(QUALITY_SPECS)) {
      await fsp
        .rm(path.join(this.cacheDir, `${hash}${spec.suffix}.jpg`), { force: true })
        .catch(() => {})
    }
  }

  private async generate(
    filePath: string,
    quality: ThumbnailQuality,
    hash: string
  ): Promise<string> {
    const spec = QUALITY_SPECS[quality]
    const target = path.join(this.cacheDir, `${hash}${spec.suffix}.jpg`)
    if (await exists(target)) return target

    const sharpModule = await import('sharp')
    const sharp = sharpModule.default
    const metadata = await sharp(filePath).metadata()
    const maxEdge = Math.max(metadata.width ?? 0, metadata.height ?? 0)
    if (maxEdge > 0 && maxEdge <= SELF_THUMBNAIL_MAX_EDGE && quality !== 'low') {
      return filePath
    }

    await fsp.mkdir(this.cacheDir, { recursive: true })
    const temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`
    try {
      await sharp(filePath)
        .rotate()
        .resize(spec.maxEdge, spec.maxEdge, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: spec.quality })
        .toFile(temp)
      try {
        await fsp.rename(temp, target)
      } catch (error) {
        // 另一路已经生成同名缓存：直接复用，不把正常竞争当失败
        if (await exists(target)) {
          await fsp.rm(temp, { force: true }).catch(() => {})
          return target
        }
        throw error
      }
      return target
    } catch (error) {
      await fsp.rm(temp, { force: true }).catch(() => {})
      this.log(`[thumbnail] 生成失败 ${filePath}: ${String(error)}`)
      throw error
    }
  }

  private async contentHash(filePath: string): Promise<string> {
    const stats = await fsp.stat(filePath)
    const cached = this.hashCache.get(filePath)
    if (cached && cached.mtime === stats.mtimeMs && cached.size === stats.size) return cached.hash

    const handle = await fsp.open(filePath, 'r')
    try {
      const buffer = Buffer.alloc(Math.min(HASH_READ_SIZE, stats.size))
      await handle.read(buffer, 0, buffer.length, 0)
      const hash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16)
      this.hashCache.set(filePath, { hash, mtime: stats.mtimeMs, size: stats.size })
      return hash
    } finally {
      await handle.close()
    }
  }
}

async function exists(target: string): Promise<boolean> {
  try {
    await fsp.access(target, fs.constants.F_OK)
    return true
  } catch {
    return false
  }
}
