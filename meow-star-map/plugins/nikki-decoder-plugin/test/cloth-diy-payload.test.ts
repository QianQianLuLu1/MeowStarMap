import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  decomposeClothId,
  normalizeClothDiyIdMap,
  parseClothDiyLocal,
  parseClothDiyPayload,
  type ClothDiyLocalApi
} from '../src/share/cloth-diy'

const fixtures = path.resolve(__dirname, 'fixtures')
const fixturePayload = (JSON.parse(readFileSync(path.join(fixtures, 'cloth-diy-payload.json'), 'utf8')) as {
  payload: string
}).payload

describe('decomposeClothId', () => {
  it('十位 ID 拆为 species/state/clothType/outfitFeature（正常）', () => {
    expect(decomposeClothId(1020600092)).toEqual({
      species: 102,
      state: 0,
      clothType: 60,
      outfitFeature: 92
    })
    expect(decomposeClothId(1021830003)).toEqual({
      species: 102,
      state: 1,
      clothType: 83,
      outfitFeature: 3
    })
  })

  it('短 ID 与 0 不抛错（边界）', () => {
    expect(decomposeClothId(0)).toEqual({ species: 0, state: 0, clothType: 0, outfitFeature: 0 })
    expect(decomposeClothId(92)).toEqual({ species: 0, state: 0, clothType: 0, outfitFeature: 92 })
  })
})

describe('normalizeClothDiyIdMap', () => {
  it('标准 IdMap 改写为 JSON 对象；空表改写为 {}（正常/边界）', () => {
    expect(normalizeClothDiyIdMap('[:1020600092:0,1021830003:0]')).toBe('{"1020600092":0,"1021830003":0}')
    expect(normalizeClothDiyIdMap('prefix[:]suffix')).toBe('prefix{}suffix')
    expect(normalizeClothDiyIdMap('[:1:-2,2:3.5]')).toBe('{"1":-2,"2":3.5}')
  })

  it('不符合 BNF 的片段原样保留，无 IdMap 原样返回（异常/边界）', () => {
    expect(normalizeClothDiyIdMap('[:1:2,]')).toBe('[:1:2,]')
    expect(normalizeClothDiyIdMap('[:abc:1]')).toBe('[:abc:1]')
    expect(normalizeClothDiyIdMap('[:1:2')).toBe('[:1:2')
    expect(normalizeClothDiyIdMap('plain text')).toBe('plain text')
  })
})

describe('parseClothDiyPayload', () => {
  it('完整载荷：服饰拆解 + IdMap + 五类配饰（正常）', () => {
    const result = parseClothDiyPayload(fixturePayload)
    expect(result.status).toBe('ok')
    expect(result.poseId).toBe(55)
    expect(result.clothes).toEqual([
      { id: 1020600092, species: 102, state: 0, clothType: 60, outfitFeature: 92 },
      { id: 1021830003, species: 102, state: 1, clothType: 83, outfitFeature: 3 }
    ])
    expect(result.patternData).toEqual({ '1020600092': 0, '1021830003': 0 })
    expect(result.nsHiddenData).toEqual({ '1020600092': 1, '1021830003': 0 })
    expect(result.diyAccessories.map((item) => item.kind)).toEqual([
      'Hair',
      'GeneralRgba',
      'SpecialEffect',
      'PatternCreation',
      'PatternCreationExt'
    ])
    expect(result.diyAccessories[0]).toMatchObject({
      index: 0,
      targetGroupId: 1,
      targetClothId: 1020600092,
      featureTag: 0
    })
    expect(result.diyAccessories[0].coreData).toMatchObject({ ColorGridID0: 3, HairColorMode: 1 })
    expect(result.warnings).toEqual([])
  })

  it('空 IdMap、单对象 wearingDIYInfos、空对象 wearingDIYInfos（边界）', () => {
    const base = (overrides: Record<string, unknown>) =>
      JSON.stringify({ Content: { Content: { wearingClothes: [], ...overrides } } })
    const emptyMap = parseClothDiyPayload('{"Content":{"Content":{"wearingClothes":[],"patternData":[:]}}}')
    expect(emptyMap.status).toBe('ok')
    expect(emptyMap.patternData).toEqual({})

    const single = parseClothDiyPayload(
      base({ wearingDIYInfos: { TargetGroupID: 1, TargetClothID: 1020600092, FeatureTag: 0, CoreData: { R: 1, G: 2, B: 3, A: 4 } } })
    )
    expect(single.diyAccessories).toHaveLength(1)
    expect(single.diyAccessories[0].kind).toBe('GeneralRgba')

    const emptyObj = parseClothDiyPayload(base({ wearingDIYInfos: {} }))
    expect(emptyObj.status).toBe('ok')
    expect(emptyObj.diyAccessories).toEqual([])
  })

  it('脏服饰条目跳过、未知 CoreData 只留摘要、未知字段记摘要（边界）', () => {
    const payload = JSON.stringify({
      Content: {
        Content: {
          wearingClothes: [1020600092, -1, 'bad', 1021830003.5, 0],
          wearingDIYInfos: [
            { TargetGroupID: 1, TargetClothID: 1, FeatureTag: 0, CoreData: { Foo: 1, Bar: 'x' } },
            'not-an-object'
          ],
          extraFutureField: { a: 1 }
        }
      }
    })
    const result = parseClothDiyPayload(payload)
    expect(result.status).toBe('partial')
    expect(result.clothes).toEqual([{ id: 1020600092, species: 102, state: 0, clothType: 60, outfitFeature: 92 }])
    expect(result.diyAccessories).toHaveLength(1)
    expect(result.diyAccessories[0].kind).toBe('unknown')
    expect(result.diyAccessories[0].coreData).toBeUndefined()
    expect(result.diyAccessories[0].coreDigest?.count).toBe(2)
    expect(result.unknownSummary?.count).toBe(1)
    expect(result.warnings.map((w) => w.field)).toEqual(
      expect.arrayContaining(['wearingClothes', 'wearingDIYInfos[0]', 'wearingDIYInfos[1]', 'unknownKeys'])
    )
  })

  it('缺信封 / 缺 wearingClothes / 截断 JSON / 空文本 → invalid 且不抛错（异常）', () => {
    expect(parseClothDiyPayload('')).toMatchObject({ status: 'invalid', code: 'PAYLOAD_INVALID' })
    expect(parseClothDiyPayload('{"Content":{}}')).toMatchObject({ status: 'invalid' })
    expect(parseClothDiyPayload('{"Content":{"Content":{"PoseId":1}}}')).toMatchObject({
      status: 'invalid',
      error: '参数数据缺少 wearingClothes'
    })
    expect(parseClothDiyPayload('{"Content":{"Content":{"wearingClothes":[')).toMatchObject({
      status: 'invalid',
      error: '参数数据不是合法 JSON'
    })
    expect(parseClothDiyPayload(null as unknown as string)).toMatchObject({ status: 'invalid' })
  })
})

describe('parseClothDiyLocal（DLL 本地桩）', () => {
  function makeStub(handle: unknown, overrides: Partial<ClothDiyLocalApi> = {}) {
    let freed = 0
    const api: ClothDiyLocalApi = {
      clothDiyFromCodeStr: () => handle,
      clothDiyTimestamp: () => 1700000000,
      clothDiyUidBytes: () => ({ status: 0, bytes: Buffer.from([1, 2, 255]) }),
      freeClothDiy: () => {
        freed += 1
      },
      ...overrides
    }
    return { api, freed: () => freed }
  }

  it('有效码返回 timestamp 与 uid 十六进制，且句柄释放一次（正常）', () => {
    const stub = makeStub({ ptr: 1 })
    expect(parseClothDiyLocal(stub.api, 'code')).toEqual({
      accepted: true,
      timestamp: 1700000000,
      uidBytesHex: '0102ff'
    })
    expect(stub.freed()).toBe(1)
  })

  it('timestamp=0 / uid 状态非 0 → 对应字段为 null（边界）', () => {
    const stub = makeStub(
      { ptr: 1 },
      {
        clothDiyTimestamp: () => 0,
        clothDiyUidBytes: () => ({ status: 9, bytes: Buffer.alloc(0) })
      }
    )
    expect(parseClothDiyLocal(stub.api, 'code')).toEqual({
      accepted: true,
      timestamp: null,
      uidBytesHex: null
    })
    expect(stub.freed()).toBe(1)
  })

  it('空句柄表示无效码，不调用释放（异常）', () => {
    const stub = makeStub(null)
    expect(parseClothDiyLocal(stub.api, 'bad')).toEqual({ accepted: false })
    expect(stub.freed()).toBe(0)
  })
})