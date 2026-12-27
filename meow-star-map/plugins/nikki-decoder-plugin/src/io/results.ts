import { randomUUID } from 'node:crypto'
import { CODES, LIMITS, STATUS } from '../contract'
import { isObject } from '../document'
import { baseFields, failureEnvelope, PluginError } from '../errors'
import type { CacheScope } from '../cache'

const chunkSize = 512 * 1024
const ttl = 120_000
const capacity = 48 * 1024 * 1024

interface Snapshot {
  data: Buffer
  scope: CacheScope
  expiresAt: number
  timer: NodeJS.Timeout
}

/** A short-lived capability references the exact original UTF-8 result, including its envelope. */
export class ResultPages {
  private readonly pages = new Map<string, Snapshot>()
  private used = 0

  private remove(token: string) {
    const item = this.pages.get(token)
    if (item) {
      clearTimeout(item.timer)
      this.used -= item.data.length
      this.pages.delete(token)
    }
  }

  clear(scope: CacheScope = 'all') {
    for (const [token, page] of this.pages)
      if (scope === 'all' || scope === page.scope) this.remove(token)
  }

  publish(value: unknown, scope: CacheScope): unknown {
    const json = JSON.stringify(value)
    const size = Buffer.byteLength(json)
    if (size <= LIMITS.maxRpcBytes) return value
    if (size > LIMITS.maxNativeBytes) {
      return failureEnvelope(
        new PluginError(CODES.resultTooLarge, STATUS.limitExceeded, '结果超过 32MB，请缩小输入范围')
      )
    }
    while (this.used + size > capacity || this.pages.size >= 8) {
      const oldest = this.pages.keys().next().value
      if (!oldest) break
      this.remove(oldest)
    }
    const token = randomUUID()
    const expiresAt = Date.now() + ttl
    const timer = setTimeout(() => this.remove(token), ttl)
    timer.unref()
    this.pages.set(token, { data: Buffer.from(json), scope, expiresAt, timer })
    this.used += size
    const original = isObject(value) ? value : {}
    const summary = {
      ok: original.ok === true,
      status: original.ok ? STATUS.partial : original.status,
      ...(original.ok ? {} : { code: original.code, error: original.error }),
      ...baseFields({ warnings: [{ code: CODES.resultChunked }] }),
      resultRef: { token, expiresAt, bytes: size, chunks: Math.ceil(size / chunkSize) }
    }
    const preview = {
      ...summary,
      photo: original.photo,
      exif: original.exif,
      summary: original.summary,
      pendingIds: original.pendingIds
    }
    return Buffer.byteLength(JSON.stringify(preview)) <= LIMITS.maxRpcBytes ? preview : summary
  }

  read(payload: unknown) {
    if (
      !isObject(payload) ||
      typeof payload.token !== 'string' ||
      !Number.isSafeInteger(payload.index) ||
      Number(payload.index) < 0
    ) {
      return failureEnvelope(
        new PluginError(CODES.invalidInput, STATUS.invalidInput, '分段读取参数无效')
      )
    }
    const page = this.pages.get(payload.token)
    if (!page || page.expiresAt <= Date.now()) {
      this.remove(payload.token)
      return failureEnvelope(
        new PluginError(CODES.resultExpired, STATUS.notFound, '结果已过期或已清理，请重新解析')
      )
    }
    const index = Number(payload.index)
    const start = index * chunkSize
    if (start >= page.data.length)
      return failureEnvelope(
        new PluginError(CODES.invalidInput, STATUS.invalidInput, '读取序号超出分段范围')
      )
    return {
      ok: true,
      status: STATUS.ok,
      index,
      ...baseFields(),
      dataBase64: page.data.subarray(start, start + chunkSize).toString('base64')
    }
  }
}
