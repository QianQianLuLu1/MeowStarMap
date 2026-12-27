import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DecoderCache } from '../src/cache'
import { CODES, STATUS } from '../src/contract'
import type { BackgroundContext } from '../src/context'
import type { DllAccess, DllApi } from '../src/dll'
import { createSafeLogger } from '../src/log'
import { createShareHandlers } from '../src/share/handlers'

const fixtures = path.resolve(__dirname, 'fixtures')
const fixturePayload = (
  JSON.parse(readFileSync(path.join(fixtures, 'cloth-diy-payload.json'), 'utf8')) as {
    payload: string
  }
).payload

function buildApi(options?: {
  clothCodes?: string[]
  homeCodes?: string[]
  dualCode?: string
  timestamp?: number
  server?: number
  throwOnCloth?: boolean
}) {
  const calls = { clothFrom: 0, homeFrom: 0, freeCloth: 0, freeHome: 0 }
  const clothSet = new Set(options?.clothCodes ?? ['CLOTH-OK'])
  const homeSet = new Set(options?.homeCodes ?? ['HOME-OK'])
  if (options?.dualCode) {
    clothSet.add(options.dualCode)
    homeSet.add(options.dualCode)
  }
  const clothHandles = new WeakSet<object>()
  const homeHandles = new WeakSet<object>()
  const api: DllApi = {
    abi: 1,
    decodeFileBytes: () => ({ status: 5, body: Buffer.alloc(0) }),
    decryptBase64: () => ({ status: 5, text: null }),
    mediaKeyCameraParam: () => null,
    mediaKeyFromStr: () => null,
    freeMediaKey: () => {},
    clothDiyFromCodeStr(code) {
      calls.clothFrom += 1
      if (options?.throwOnCloth) throw new Error('native boom')
      if (!clothSet.has(code)) return null
      const handle = { cloth: code }
      clothHandles.add(handle)
      return handle
    },
    clothDiyTimestamp() {
      return options?.timestamp ?? 1700000000
    },
    clothDiyUidBytes() {
      return { status: 0, bytes: Buffer.from([0xab, 0xcd]) }
    },
    freeClothDiy(handle) {
      expect(typeof handle).toBe('object')
      calls.freeCloth += 1
    },
    homeBuildFromCodeStr(code) {
      calls.homeFrom += 1
      if (!homeSet.has(code)) return null
      const handle = { home: code }
      homeHandles.add(handle)
      return handle
    },
    homeBuildServer() {
      return options?.server ?? 42
    },
    freeHomeBuild(handle) {
      expect(typeof handle).toBe('object')
      calls.freeHome += 1
    }
  }
  return { api, calls, clothHandles, homeHandles }
}

function setup(apiOrAccess: DllApi | DllAccess) {
  const logs: string[] = []
  const ctx: BackgroundContext = {
    manifest: { name: 'nikki.decoder' },
    log: (_level, message) => logs.push(message),
    handlers: { register() {} },
    library: { get: async () => null }
  }
  const cache = new DecoderCache()
  const logger = createSafeLogger((_level, message) => logs.push(message))
  const getDll = (): DllAccess =>
    typeof apiOrAccess === 'object' && 'ok' in apiOrAccess
      ? apiOrAccess
      : { ok: true, api: apiOrAccess }
  const handlers = createShareHandlers(ctx, cache, logger, { getDll })
  return { handlers, cache, logs }
}

describe('share-code-parse', () => {
  it('搭配码：本地解析 timestamp / uid，规范化包裹文本（正常）', async () => {
    const { api, calls } = buildApi()
    const { handlers } = setup(api)
    const result = (await handlers.shareCodeParse({ text: '  「CLOTH-OK」  ' })) as Record<
      string,
      unknown
    >
    expect(result).toMatchObject({
      ok: true,
      status: 'ok',
      type: 'cloth-diy',
      normalized: 'CLOTH-OK',
      contractVersion: 1,
      decoderVersion: '1.2.0'
    })
    expect(result.result).toEqual({ timestamp: 1700000000, uidBytesHex: 'abcd' })
    expect(calls.freeCloth).toBe(1)
  })

  it('家园码：本地解析 server（正常）', async () => {
    const { api } = buildApi({ server: 88, homeCodes: ['HOME-OKAY'] })
    const { handlers } = setup(api)
    const result = (await handlers.shareCodeParse({ text: '口令：HOME-OKAY' })) as Record<
      string,
      unknown
    >
    expect(result).toMatchObject({ ok: true, type: 'home-build', normalized: 'HOME-OKAY' })
    expect(result.result).toEqual({ server: 88 })
  })

  it('hint 只影响尝试顺序，不跳过校验（边界）', async () => {
    const { api } = buildApi({ dualCode: 'DUAL-CODE' })
    const { handlers } = setup(api)
    const cloth = (await handlers.shareCodeParse({
      text: 'DUAL-CODE',
      hint: 'cloth-diy'
    })) as Record<string, unknown>
    expect(cloth).toMatchObject({ ok: true, type: 'cloth-diy', normalized: 'DUAL-CODE' })
    const home = (await handlers.shareCodeParse({
      text: 'DUAL-CODE',
      hint: 'home-build'
    })) as Record<string, unknown>
    expect(home).toMatchObject({ ok: true, type: 'home-build', normalized: 'DUAL-CODE' })
    const bad = await handlers.shareCodeParse({ text: 'DUAL-CODE', hint: 'unknown-hint' })
    expect(bad).toMatchObject({ ok: false, status: STATUS.invalidInput, code: CODES.invalidInput })
  })

  it('多个不同有效码 → 歧义失败，不猜（异常/边界）', async () => {
    const { api } = buildApi()
    const { handlers } = setup(api)
    const result = (await handlers.shareCodeParse({ text: 'CLOTH-OK\nHOME-OK' })) as Record<
      string,
      unknown
    >
    expect(result).toMatchObject({
      ok: false,
      status: STATUS.invalidInput,
      code: CODES.shareCodeAmbiguous,
      type: 'unknown',
      normalized: null
    })
    expect((result.candidates as Array<{ valid: boolean }>).some((c) => c.valid)).toBe(true)
  })

  it('无效码 / 空文本 / 非字符串 / 超长文本分类正确（异常/边界）', async () => {
    const { api } = buildApi()
    const { handlers } = setup(api)
    expect(await handlers.shareCodeParse({ text: 'NOT-A-VALID-CODE' })).toMatchObject({
      ok: false,
      status: STATUS.invalidInput,
      code: CODES.invalidShareCode,
      normalized: null
    })
    expect(await handlers.shareCodeParse({ text: '   ' })).toMatchObject({
      ok: false,
      code: CODES.shareCodeEmpty
    })
    expect(await handlers.shareCodeParse({ text: 123 })).toMatchObject({
      ok: false,
      code: CODES.invalidInput
    })
    expect(await handlers.shareCodeParse(null)).toMatchObject({
      ok: false,
      code: CODES.invalidInput
    })
    expect(await handlers.shareCodeParse({ text: 'A'.repeat(256 * 1024 + 1) })).toMatchObject({
      ok: false,
      status: STATUS.limitExceeded
    })
    expect(
      await handlers.shareCodeParse({ text: 'CLOTH-OK', payload: 'x'.repeat(256 * 1024 + 1) })
    ).toMatchObject({ ok: false, status: STATUS.limitExceeded })
    expect(await handlers.shareCodeParse({ text: 'CLOTH-OK', payload: 12 })).toMatchObject({
      ok: false,
      status: STATUS.invalidInput
    })
  })

  it('附带 payload：搭配码结构化成功 / payload 非法降级 partial 保留本地字段（正常/异常）', async () => {
    const { api } = buildApi()
    const { handlers } = setup(api)
    const good = (await handlers.shareCodeParse({
      text: 'CLOTH-OK',
      payload: fixturePayload
    })) as Record<string, unknown>
    expect(good.ok).toBe(true)
    expect(good.status).toBe('ok')
    const goodResult = good.result as {
      timestamp: number
      payload: { status: string; diyAccessories: unknown[] }
    }
    expect(goodResult.timestamp).toBe(1700000000)
    expect(goodResult.payload.status).toBe('ok')
    expect(goodResult.payload.diyAccessories).toHaveLength(5)

    const bad = (await handlers.shareCodeParse({ text: 'CLOTH-OK', payload: '{broken' })) as Record<
      string,
      unknown
    >
    expect(bad.ok).toBe(true)
    expect(bad.status).toBe('partial')
    expect(bad.warnings).toContainEqual({ code: 'PAYLOAD_INVALID', field: 'payload' })
    expect((bad.result as { timestamp: number }).timestamp).toBe(1700000000)

    const homePayload = (await handlers.shareCodeParse({
      text: 'HOME-OK',
      payload: fixturePayload
    })) as Record<string, unknown>
    expect(homePayload.ok).toBe(true)
    expect(homePayload.status).toBe('partial')
    expect(homePayload.warnings).toContainEqual({ code: 'PARTIAL_FIELDS', field: 'payload' })
  })

  it('DLL 不可用 / DLL 抛错：返回结构化失败，不抛错（异常）', async () => {
    const unavailable = setup({
      ok: false,
      code: CODES.dllMissing,
      message: '未找到 nuan5_decryption.dll'
    })
    expect(await unavailable.handlers.shareCodeParse({ text: 'CLOTH-OK' })).toMatchObject({
      ok: false,
      status: STATUS.decoderUnavailable,
      code: CODES.dllMissing
    })
    const boom = setup(buildApi({ throwOnCloth: true }).api)
    expect(await boom.handlers.shareCodeParse({ text: 'CLOTH-OK' })).toMatchObject({
      ok: false,
      status: STATUS.decoderError,
      code: CODES.internalError
    })
  })

  it('缓存按规范化码哈希命中，重复调用不再触 DLL（边界）', async () => {
    const { api, calls } = buildApi()
    const { handlers } = setup(api)
    await handlers.shareCodeParse({ text: 'CLOTH-OK' })
    expect(calls.clothFrom).toBe(1)
    const second = (await handlers.shareCodeParse({ text: '  CLOTH-OK  ' })) as Record<
      string,
      unknown
    >
    expect(second).toMatchObject({ ok: true, type: 'cloth-diy', normalized: 'CLOTH-OK' })
    expect(calls.clothFrom).toBe(1)
    expect(calls.freeCloth).toBe(1)
    // 外层带括号的候选仍需尝试一次本地解析，剥壳后的码命中缓存
    const third = (await handlers.shareCodeParse({ text: '「CLOTH-OK」' })) as Record<
      string,
      unknown
    >
    expect(third).toMatchObject({ ok: true, type: 'cloth-diy', normalized: 'CLOTH-OK' })
    expect(calls.clothFrom).toBe(2)
  })

  it('日志不包含码串与 UID 字节（隐私）', async () => {
    const { api } = buildApi()
    const { handlers, logs } = setup(api)
    await handlers.shareCodeParse({ text: 'CLOTH-OK' })
    const joined = logs.join('\n')
    expect(joined).not.toContain('CLOTH-OK')
    expect(joined).not.toContain('abcd')
    expect(joined).not.toContain('1700000000')
  })
})
