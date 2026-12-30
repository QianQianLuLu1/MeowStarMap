import { describe, expect, it } from 'vitest'
import { CODES, LIMITS, STATUS } from '../src/contract'
import { DecoderCache } from '../src/cache'
import { failureEnvelope, mapDllStatus, PluginError } from '../src/errors'
import { formatLogLine } from '../src/log'

describe('errors.mapDllStatus', () => {
  it('已定义状态逐一映射（正常）', () => {
    expect(mapDllStatus(1)).toMatchObject({
      code: CODES.dllNullPointer,
      status: STATUS.decoderError
    })
    for (const status of [2, 3, 4, 5, 7, 12]) {
      expect(mapDllStatus(status)).toMatchObject({
        code: CODES.dllBadPayload,
        status: STATUS.corruptedFormat
      })
    }
    expect(mapDllStatus(6)).toMatchObject({ code: CODES.dllIo, status: STATUS.decoderError })
    expect(mapDllStatus(8)).toMatchObject({
      code: CODES.invalidShareCode,
      status: STATUS.invalidInput,
      message: '搭配码无效'
    })
    expect(mapDllStatus(9)).toMatchObject({ code: CODES.invalidUid, status: STATUS.invalidInput })
    expect(mapDllStatus(10)).toMatchObject({
      code: CODES.networkDisabled,
      status: STATUS.decoderError
    })
    expect(mapDllStatus(11)).toMatchObject({
      code: CODES.invalidShareCode,
      status: STATUS.invalidInput,
      message: '家园码无效'
    })
  })

  it('未知状态保守回落 decoder-error（边界）', () => {
    const mapped = mapDllStatus(99)
    expect(mapped.status).toBe(STATUS.decoderError)
    expect(mapped.message).toContain('99')
  })

  it('非 PluginError 统一脱敏为 INTERNAL_ERROR（异常）', () => {
    const envelope = failureEnvelope(new Error('C:\\secret\\path\\photo.jpg'))
    expect(envelope.ok).toBe(false)
    expect(envelope.code).toBe(CODES.internalError)
    expect(envelope.error).toBe('解码器内部错误')
    expect(JSON.stringify(envelope)).not.toContain('secret')
  })

  it('PluginError 保留 code/status/message', () => {
    const envelope = failureEnvelope(
      new PluginError(CODES.invalidMediaId, STATUS.invalidInput, '缺少合法媒体 id')
    )
    expect(envelope).toMatchObject({
      ok: false,
      status: 'invalid-input',
      code: 'INVALID_MEDIA_ID',
      error: '缺少合法媒体 id',
      contractVersion: 1,
      decoderVersion: '1.2.0'
    })
  })
})

describe('log 脱敏', () => {
  it('只输出白名单字段并丢弃敏感键（正常/异常）', () => {
    const raw = {
      event: 'decode',
      handler: 'decode',
      status: 'ok',
      code: 'OK',
      elapsedMs: 12.6,
      count: 3,
      formatVersion: 'v3',
      filePath: 'D:\\Photos\\100234567\\photo.jpg',
      codeText: 'SECRET-SHARE-CODE',
      uid: '100234567'
    }
    const line = formatLogLine(raw as unknown as Parameters<typeof formatLogLine>[0])
    expect(line).toContain('"elapsedMs":13')
    expect(line).toContain('"formatVersion":"v3"')
    expect(line).not.toContain('Photos')
    expect(line).not.toContain('SECRET')
    expect(line).not.toContain('100234567')
  })

  it('超长字符串截断（边界）', () => {
    const line = formatLogLine({ event: 'x'.repeat(500) })
    expect(line.length).toBeLessThan(200)
  })
})

describe('DecoderCache', () => {
  it('媒体缓存命中与 modifiedAt 失配失效（正常/边界）', () => {
    const cache = new DecoderCache()
    cache.setMedia(1, 't1', { ok: true })
    expect(cache.getMedia(1, 't1')).toEqual({ ok: true })
    expect(cache.getMedia(1, 't2')).toBeUndefined()
    expect(cache.getMedia(1, 't1')).toBeUndefined()
  })

  it('容量上限淘汰最旧条目，按作用域清理（边界）', () => {
    const cache = new DecoderCache()
    const total = LIMITS.mediaCacheSize + 5
    for (let i = 0; i < total; i += 1) cache.setMedia(i, 't', i)
    expect(cache.getMedia(0, 't')).toBeUndefined()
    expect(cache.getMedia(total - 1, 't')).toBe(total - 1)
    cache.setShareCode('abc', { type: 'cloth-diy' })
    expect(cache.getShareCode('abc')).toEqual({ type: 'cloth-diy' })
    expect(cache.clear('share-code')).toBe(1)
    expect(cache.getShareCode('abc')).toBeUndefined()
    expect(cache.getMedia(total - 1, 't')).toBe(total - 1)
    expect(cache.clear('all')).toBeGreaterThan(0)
  })
})
