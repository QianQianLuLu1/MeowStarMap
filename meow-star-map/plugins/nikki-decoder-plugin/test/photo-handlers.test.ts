import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DecoderCache } from '../src/cache'
import { CODES, STATUS } from '../src/contract'
import type { BackgroundContext, LibraryItem } from '../src/context'
import type { DllAccess, DllApi } from '../src/dll'
import { createImageHandlers, type ImageHandlerDeps } from '../src/image/handlers'
import { createSafeLogger } from '../src/log'

const fixtures = path.resolve(__dirname, 'fixtures')
const load = (name: string): unknown => JSON.parse(readFileSync(path.join(fixtures, name), 'utf8'))
const photo = load('photo-v3.json') as Record<string, unknown>
const cameraV3 = load('camera-v3.json') as unknown[]
const photoText = JSON.stringify(photo)
const cameraParamsBase64 = Buffer.from(JSON.stringify(cameraV3), 'utf8').toString('base64')
const photoTextWithParams = JSON.stringify({ ...photo, CameraParams: cameraParamsBase64 })

type TaskUpdate = {
  label?: string
  percent?: number
  message?: string
  state?: 'running' | 'done' | 'error' | 'cancelled'
}

function makeApi(overrides: Partial<DllApi> = {}): DllApi {
  const base: DllApi = {
    abi: 1,
    decodeFileBytes() {
      return { status: 0, body: Buffer.from(photoTextWithParams, 'utf8') }
    },
    decryptBase64() {
      return { status: 0, text: JSON.stringify(cameraV3) }
    },
    mediaKeyCameraParam() {
      return { key: 'cam' }
    },
    mediaKeyFromStr() {
      return { key: 'uid' }
    },
    freeMediaKey() {},
    clothDiyFromCodeStr() {
      return null
    },
    clothDiyTimestamp() {
      return 0
    },
    clothDiyUidBytes() {
      return { status: 1, bytes: Buffer.alloc(0) }
    },
    freeClothDiy() {},
    homeBuildFromCodeStr() {
      return null
    },
    homeBuildServer() {
      return 0
    },
    freeHomeBuild() {}
  }
  return { ...base, ...overrides }
}

function makeSetup(options?: {
  api?: DllApi | DllAccess
  item?: Partial<LibraryItem> | null
  size?: number
  task?: BackgroundContext['task']
  deps?: ImageHandlerDeps
}) {
  const logs: string[] = []
  const items = new Map<number, LibraryItem>()
  const defaultItem: LibraryItem = {
    id: 1,
    filePath: 'D:\\Photos\\100234567\\photo.jpg',
    fileType: 'image',
    modifiedAt: 't1',
    ...options?.item
  }
  items.set(1, defaultItem)
  if (options?.item === null) items.delete(1)
  items.set(2, {
    id: 2,
    filePath: 'D:\\Photos\\100234567\\missing.jpg',
    fileType: 'image',
    modifiedAt: 't2'
  })
  const ctx: BackgroundContext = {
    manifest: { name: 'nikki.decoder' },
    log: (_level, message) => logs.push(message),
    handlers: { register() {} },
    library: {
      async get(id) {
        if (id === 2 && options?.item !== null) {
          // 2 号默认不在库中，用于验证 not-found
          return null
        }
        return items.get(id) ?? null
      }
    },
    task: options?.task
  }
  const cache = new DecoderCache()
  const logger = createSafeLogger((_level, message) => logs.push(message))
  const api = options?.api ?? makeApi()
  const getDll = (): DllAccess => {
    if (api && typeof api === 'object' && 'ok' in api) return api
    return { ok: true, api: api as DllApi }
  }
  const deps: ImageHandlerDeps = {
    getDll,
    withMutex: async (task) => task(),
    stat: async () => ({ size: options?.size ?? 1024, isFile: () => true }),
    readFile: async () => Buffer.from('fake-image-bytes'),
    findHighQualityCopy: async () => null,
    readExif: async () => null,
    ...options?.deps
  }
  const handlers = createImageHandlers(ctx, cache, logger, deps)
  return { handlers, logs, cache, api }
}

describe('info', () => {
  it('DLL 可用：返回 abi、契约版本、能力与支持格式（正常）', () => {
    const { handlers } = makeSetup()
    const result = handlers.info() as Record<string, unknown>
    expect(result).toMatchObject({
      ok: true,
      status: STATUS.ok,
      abi: 1,
      contractVersion: 1,
      decoderVersion: '1.1.0'
    })
    expect(result.capabilities).toContain('photo-decode')
    expect(result.supportedFormats).toMatchObject({ archive: 1 })
  })

  it('DLL 缺失：info 仍可答，返回 decoder-unavailable（异常）', () => {
    const { handlers } = makeSetup({
      api: { ok: false, code: CODES.dllMissing, message: '未找到 nuan5_decryption.dll' }
    })
    const result = handlers.info() as Record<string, unknown>
    expect(result).toMatchObject({
      ok: false,
      status: STATUS.decoderUnavailable,
      code: CODES.dllMissing
    })
  })
})

describe('decode', () => {
  it('正常解码：旧字段齐全 + 新字段（contractVersion/cameraVersion/status）', async () => {
    const { handlers } = makeSetup()
    const result = (await handlers.decode({ id: 1 })) as Record<string, unknown>
    expect(result.ok).toBe(true)
    expect(result.status).toBe('ok')
    expect(result.contractVersion).toBe(1)
    expect(result.decoderVersion).toBe('1.1.0')
    const p = result.photo as Record<string, unknown>
    expect(p.uid).toBe('100234567')
    expect(p.cameraVersion).toBe('v3')
    expect(p.taken).toEqual({ day: 42, hour: 13, minute: 5, second: 9 })
    expect(result.exif).toBeNull()
  })

  it('非法 id / 不存在媒体 / 超限文件各自分类（异常）', async () => {
    const { handlers } = makeSetup()
    expect(await handlers.decode({ id: 'abc' })).toMatchObject({
      ok: false,
      status: STATUS.invalidInput,
      code: CODES.invalidMediaId
    })
    expect(await handlers.decode({ id: 2 })).toMatchObject({
      ok: false,
      status: STATUS.notFound,
      code: CODES.mediaNotFound
    })
    const big = makeSetup({ size: 11 * 1024 * 1024 })
    expect(await big.handlers.decode({ id: 1 })).toMatchObject({
      ok: false,
      status: STATUS.limitExceeded,
      code: CODES.fileTooLarge
    })
  })

  it('DLL 不可用 / DLL 状态失败：结构化失败不抛错（异常）', async () => {
    const noDll = makeSetup({
      api: { ok: false, code: CODES.dllLoadFailed, message: '解码库加载失败' }
    })
    expect(await noDll.handlers.decode({ id: 1 })).toMatchObject({
      ok: false,
      status: STATUS.decoderUnavailable,
      code: CODES.dllLoadFailed
    })
    const badCode = makeSetup({
      api: makeApi({ decodeFileBytes: () => ({ status: 5, body: Buffer.alloc(0) }) })
    })
    expect(await badCode.handlers.decode({ id: 1 })).toMatchObject({
      ok: false,
      status: STATUS.corruptedFormat,
      code: CODES.dllBadPayload,
      error: '未找到数据结束标记'
    })
  })

  it('非法 uid 参数被忽略并给出 UID_IGNORED 警告（边界）', async () => {
    const { handlers } = makeSetup()
    const result = (await handlers.decode({ id: 1, uid: 'not-a-uid' })) as Record<string, unknown>
    expect(result.ok).toBe(true)
    expect(result.status).toBe('partial')
    expect(result.warnings).toContainEqual({ code: 'UID_IGNORED', field: 'uid' })
    expect((result.photo as Record<string, unknown>).uid).toBe('100234567')
  })

  it('无 CameraParams：状态 partial + PARAMS_NOT_CONTAINED；相机参数非法 → PARTIAL_FIELDS（边界）', async () => {
    const noParams = makeSetup({
      api: makeApi({ decodeFileBytes: () => ({ status: 0, body: Buffer.from(photoText) }) })
    })
    const r1 = (await noParams.handlers.decode({ id: 1 })) as Record<string, unknown>
    expect(r1.status).toBe('partial')
    expect(r1.warnings).toContainEqual({ code: 'PARAMS_NOT_CONTAINED' })

    const badCamera = makeSetup({
      api: makeApi({ decryptBase64: () => ({ status: 0, text: 'not-json' }) })
    })
    const r2 = (await badCamera.handlers.decode({ id: 1 })) as Record<string, unknown>
    expect(r2.status).toBe('partial')
    expect(r2.warnings).toContainEqual({ code: 'PARTIAL_FIELDS', field: 'cameraParams' })
  })
})

describe('decode-many', () => {
  it('去重、缓存命中、非法 id 被过滤（正常/边界）', async () => {
    let calls = 0
    const api = makeApi({
      decodeFileBytes: () => {
        calls += 1
        return { status: 0, body: Buffer.from(photoText, 'utf8') }
      }
    })
    const { handlers } = makeSetup({ api })
    const first = (await handlers.decodeMany({ ids: [1, 1, 'bad', 2] })) as Record<string, unknown>
    expect(first.ok).toBe(true)
    expect(first.status).toBe('partial')
    const results = first.results as Array<Record<string, unknown>>
    expect(results).toHaveLength(2)
    expect(results[0]).toMatchObject({ id: 1, ok: true })
    expect(results[1]).toMatchObject({ id: 2, ok: false, code: CODES.mediaNotFound })
    expect((first.summary as Record<string, unknown>).deduplicated).toBe(1)
    const callsAfterFirst = calls
    const second = (await handlers.decodeMany({ ids: [1] })) as Record<string, unknown>
    expect(calls).toBe(callsAfterFirst)
    expect((second.results as Array<Record<string, unknown>>)[0]).toMatchObject({ id: 1, ok: true })
  })

  it('超过 200 个 id 截断并标记 truncatedInput（边界）', async () => {
    const { handlers } = makeSetup()
    const ids = Array.from({ length: 205 }, (_, index) => index + 1)
    const result = (await handlers.decodeMany({ ids })) as Record<string, unknown>
    expect((result.results as unknown[]).length).toBe(200)
    expect((result.summary as Record<string, unknown>).truncatedInput).toBe(true)
    expect((result.warnings as Array<{ code: string }>).some((w) => w.code === 'INPUT_TRUNCATED')).toBe(true)
  })

  it('软时间预算耗尽：返回已处理结果 + pendingIds（异常）', async () => {
    let calls = 0
    const { handlers } = makeSetup({
      deps: {
        now: () => (calls++ === 0 ? 0 : calls * 30_000)
      }
    })
    const result = (await handlers.decodeMany({ ids: [1, 2] })) as Record<string, unknown>
    expect(result.status).toBe('partial')
    expect((result.results as unknown[]).length).toBe(1)
    expect(result.pendingIds).toEqual([2])
    expect((result.warnings as Array<{ code: string }>).some((w) => w.code === CODES.timeBudgetExceeded)).toBe(true)
  })

  it('任务取消：停止后续条目并返回 cancelled（异常）', async () => {
    let checks = 0
    const { handlers } = makeSetup({
      task: {
        isCancelled: () => {
          checks += 1
          return checks > 1
        }
      }
    })
    const result = (await handlers.decodeMany({ ids: [1, 2] })) as Record<string, unknown>
    expect(result.status).toBe('cancelled')
    expect(result.ok).toBe(false)
    expect((result.results as unknown[]).length).toBe(1)
    expect(result.pendingIds).toEqual([2])
  })

  it('空 ids：ok 且 results 为空数组（边界）', async () => {
    const { handlers } = makeSetup()
    expect(await handlers.decodeMany({ ids: [] })).toMatchObject({
      ok: true,
      status: 'ok',
      results: []
    })
    expect(await handlers.decodeMany(null)).toMatchObject({ ok: true, results: [] })
  })

  it('任务上报：统一标签、逐项进度，并以 done 收尾（正常）', async () => {
    const updates: TaskUpdate[] = []
    const { handlers } = makeSetup({
      task: {
        report: (update) => {
          updates.push(update)
        }
      }
    })
    await handlers.decodeMany({ ids: [1, 2] })
    expect(updates.every((update) => update.label === '照片解码')).toBe(true)
    expect(updates[0]).toMatchObject({ state: 'running', percent: 0 })
    expect(updates.filter((update) => update.state === 'running').map((update) => update.percent)).toEqual([
      0, 50, 100
    ])
    expect(updates.filter((update) => update.state === 'done')).toHaveLength(1)
    expect(updates[updates.length - 1]).toMatchObject({
      label: '照片解码',
      percent: 100,
      state: 'done',
      message: expect.stringContaining('解码完成 2/2')
    })
  })

  it('任务上报：预算耗尽仍以 done 收尾，不残留 running（异常）', async () => {
    const updates: TaskUpdate[] = []
    let calls = 0
    const { handlers } = makeSetup({
      task: {
        report: (update) => {
          updates.push(update)
        }
      },
      deps: {
        now: () => (calls++ === 0 ? 0 : calls * 30_000)
      }
    })
    await handlers.decodeMany({ ids: [1, 2] })
    expect(updates[updates.length - 1]).toMatchObject({
      label: '照片解码',
      percent: 50,
      state: 'done',
      message: expect.stringContaining('其余待续')
    })
  })

  it('任务取消：onCancel 后不再报 running，下一次任务仍可完成（异常）', async () => {
    const updates: TaskUpdate[] = []
    const listeners: Array<() => void> = []
    let decoded = 0
    const api = makeApi({
      decodeFileBytes: () => {
        decoded += 1
        if (decoded === 1) {
          for (const listener of listeners) listener()
        }
        return { status: 0, body: Buffer.from(photoTextWithParams, 'utf8') }
      }
    })
    const { handlers } = makeSetup({
      api,
      task: {
        report: (update) => {
          updates.push(update)
        },
        onCancel: (listener) => {
          listeners.push(listener)
        },
        // 模拟宿主在上一次取消后仍保留 true 的取消标志
        isCancelled: () => true
      }
    })

    const first = (await handlers.decodeMany({ ids: [1, 2] })) as Record<string, unknown>
    expect(first.status).toBe('cancelled')
    expect((first.results as unknown[]).length).toBe(1)
    expect(first.pendingIds).toEqual([2])
    expect(updates.map((update) => update.state)).toEqual(['running', 'cancelled'])
    expect(updates[updates.length - 1]).toMatchObject({
      label: '照片解码',
      percent: 50,
      state: 'cancelled'
    })

    const firstCount = updates.length
    const second = (await handlers.decodeMany({ ids: [1, 2] })) as Record<string, unknown>
    const secondUpdates = updates.slice(firstCount)
    expect(second.ok).toBe(true)
    expect((second.results as unknown[]).length).toBe(2)
    expect(secondUpdates.some((update) => update.state === 'cancelled')).toBe(false)
    expect(secondUpdates[secondUpdates.length - 1]).toMatchObject({
      label: '照片解码',
      state: 'done'
    })
  })

  it('任务上报：空批次不产生任务事件（边界）', async () => {
    const updates: TaskUpdate[] = []
    const { handlers } = makeSetup({
      task: {
        report: (update) => {
          updates.push(update)
        }
      }
    })
    await handlers.decodeMany({ ids: [] })
    await handlers.decodeMany(null)
    expect(updates).toEqual([])
  })

  it('任务上报：未预期异常以 error 收尾，不残留 running（异常）', async () => {
    const updates: TaskUpdate[] = []
    const { handlers } = makeSetup({
      task: {
        report: (update) => {
          updates.push(update)
        }
      },
      deps: {
        yieldTurn: async () => {
          throw new Error('yield failed')
        }
      }
    })
    await expect(handlers.decodeMany({ ids: [1] })).rejects.toThrow('yield failed')
    expect(updates[updates.length - 1]).toMatchObject({
      label: '照片解码',
      message: '解码失败',
      state: 'error'
    })
  })
})