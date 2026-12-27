import { afterEach, describe, expect, it, vi } from 'vitest'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { activate } from '../src/background'
import { CODES, LIMITS, STATUS } from '../src/contract'
import { parseCameraInput } from '../src/image/camera'
import { projectPhoto } from '../src/image/details'
import { parseShareHistory, parsePayloadInput } from '../src/share/import'
import { ResultPages } from '../src/io/results'
import { exportArchive, importArchivePayload } from '../src/io/params-archive'
import { type Document } from '../src/document'

const fixture = (name: string) => readFileSync(path.resolve(__dirname, 'fixtures', name), 'utf8')
const photo = () => JSON.parse(fixture('photo-v3.json'))
const camera = fixture('camera-v3.json')
const cloth = JSON.parse(fixture('cloth-diy-payload.json')).payload
const home = {
  Name: '新家',
  CoverImage: 'cover-ref',
  MapID: 7,
  LastModifyTime: 170000,
  GameArea: 'cn',
  TemplateType: 3,
  Uid: '9007199254740993',
  PlaceInfo: [{}, {}],
  ExtraInfo: { Content: { version: 'V2' } }
}

function mockHost() {
  const handlers = new Map<string, (input: unknown) => unknown>()
  const logs: string[] = []
  activate({
    manifest: { name: 'nikki.decoder' },
    handlers: { register: (name, handler) => handlers.set(name, handler) },
    log: (_, message) => logs.push(message),
    library: { get: async () => null }
  })
  const call = async (name: string, payload?: unknown) => {
    const handler = handlers.get(name)
    if (!handler) throw new Error('缺少 ' + name)
    const result = (await handler(payload)) as Document
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(LIMITS.maxRpcBytes)
    return result
  }
  return { call, logs, handlers }
}

const native = process.platform === 'win32' && process.arch === 'x64'
describe.runIf(native)('v1.2 后台契约', () => {
  it('离线信息、公开相机码和 ParamBox 清单可通过注册入口调用', async () => {
    const { call, logs, handlers } = mockHost()
    expect(handlers.size).toBe(14)
    expect(await call('info')).toMatchObject({
      ok: true,
      offline: true,
      bridge: { ok: true, abi: 1 },
      contractVersion: 1
    })
    const original = fixture('upstream-camera.txt')
    expect(await call('camera-params-parse', { text: original })).toMatchObject({
      ok: true,
      cameraVersion: 'v1',
      camera: { apertureSection: 15, focalLength: 55, bloomIntensity: 0.25, highlights: -0.35 }
    })
    const box = { sets: [], tags: [], items: [] }
    const out = await call('parambox-export', { box })
    expect(await call('parambox-import', { manifestBase64: out.manifestBase64 })).toMatchObject({
      ok: true,
      box
    })
    expect(logs.join('')).not.toContain(original.trim())
  })
  it('通用分享入口可从聊天文本提取相机码，与独立入口的参数完全一致', async () => {
    const { call, logs } = mockHost()
    const code = fixture('upstream-camera.txt').trim()
    const parsed = await call('camera-params-parse', { text: code })
    for (const input of [{ text: '相机参数：「' + code + '」' }, { text: code, hint: 'camera' }]) {
      const result = await call('share-code-parse', input)
      expect(result).toMatchObject({
        ok: true,
        status: 'ok',
        type: 'camera',
        normalized: code,
        result: { cameraVersion: 'v1', camera: parsed.camera }
      })
    }
    expect(await call('share-code-parse', { text: 'X'.repeat(192) })).toMatchObject({
      ok: false,
      code: CODES.invalidShareCode
    })
    expect(logs.join('')).not.toContain(code)
  })
  it('搭配分享原文和 DIY 照片的两种信封复用同一参数结构，无染色值的头发不会误判成贴图', async () => {
    const { call } = mockHost()
    const outfit = {
      wearingClothes: [1020600092],
      wearingDIYInfos: [
        {
          TargetClothID: 1020600092,
          TargetGroupID: 1,
          FeatureTag: 0,
          CoreData: { ColorGridID0: 2, RoughnessOffset: 0 }
        }
      ]
    }
    for (const data of [{ Content: { Content: outfit } }, { Content: outfit }]) {
      const decoded = await call('share-payload-parse', {
        type: 'cloth-diy',
        text: JSON.stringify(data)
      })
      expect(decoded).toMatchObject({
        ok: true,
        result: {
          payload: { diyAccessories: [{ kind: 'Hair' }] },
          details: { clothes: [{ diy: { outfitDye: [{ kind: 'hair' }] } }] }
        }
      })
    }
  })
  it('含非法类型的载荷、按 UTF-8 字节超限的分享文本都会被拒绝', async () => {
    const { call } = mockHost()
    expect(
      await call('share-payload-parse', { type: ['home-build'], text: JSON.stringify(home) })
    ).toMatchObject({ ok: false, code: CODES.invalidInput })
    expect(await call('share-code-parse', { text: '暖'.repeat(90000) })).toMatchObject({
      ok: false,
      status: STATUS.limitExceeded
    })
    expect(
      await call('share-code-parse', { text: 'test', payload: '暖'.repeat(90000) })
    ).toMatchObject({ ok: false, status: STATUS.limitExceeded })
  })
  it('旧版字段及游戏原始字段使用相同的转换器，数值、动作和中文名并存', () => {
    const sample = photo()
    const social = sample.social_photo
    social.CameraParams = 'opaque'
    social.photo_info.filterId = 'Fresh_001'
    social.photo_info.lightId = 'DirectionLight_L'
    sample.PortraitModeHandler = { PortraitMode: 1 }
    sample.EditPhotoHandler = { hasText: true, hasSticker: true }
    delete sample.edit_photo_handler
    const result = projectPhoto('123456789', JSON.stringify(sample), () => camera, true)
    expect(result.photo).toMatchObject({
      worldId: 1,
      camera: { filterId: 'Fresh_001', lightId: 'DirectionLight_L' }
    })
    expect(result.details).toMatchObject({
      kind: 'nikki-photo',
      cameraVersion: 'v3',
      labels: { weather: '雨', windIntensity: '无风', windDirection: '西', photoMode: '定格瞬间' },
      camera: {
        cameraFocalLength: 0.5,
        focalLength: 35,
        portraitMode: true,
        bloomIntensity: 0.0125,
        labels: { filter: '清新-薄雾', light: '方向补光-侧光-左' },
        nikkiPoseInfo: { poseId: 777 }
      },
      nikki: { dressing: { clothes: [{ cloth: { id: 1020600092 } }], eureka: [{ id: 10031 }] } },
      photography: { edit: { kind: 'enabled', value: { hasSticker: true, hasText: true } } }
    })
    expect(JSON.stringify(result)).not.toContain('opaque')
    expect(result.warnings).toEqual([])
    const normalized = {
      SocialPhoto: {
        Time: { day: 1, hour: 12, min: 13, sec: 23.5 },
        PhotoInfo: {
          nikkiLocX: 0,
          nikkiLocY: 3,
          nikkiLocZ: 9,
          nikkiClothes: [1020600092],
          cameraFocalLength: 22
        },
        CameraParams: 'input',
        WeatherType: 0,
        TrackInfo: { WorldID: 1 }
      },
      ClockGamePlugin: { Tag: 51 }
    }
    expect(projectPhoto('123456789', JSON.stringify(normalized), () => camera, true)).toMatchObject(
      {
        details: {
          kind: 'clock-in',
          tag: 51,
          camera: { focalLength: 22 },
          photography: { time: { sec: 23.5 } }
        }
      }
    )
  })
  it('无相机码时保留照片自带的镜头值，缺少坐标时不定位到原点', () => {
    const input = {
      SocialPhoto: {
        WeatherType: 0,
        PhotoInfo: {
          cameraFocalLength: 35,
          apertureSection: 6,
          filterId: 'Fresh_001',
          filterStrength: 0,
          lightId: 'None',
          cameraActorRotRoll: 0,
          poseId: 0
        },
        TrackInfo: { WorldID: 1 }
      },
      PuzzleGamePlugin: { Tag: 30 },
      InteractivePhoto: { 206001: true }
    }
    const result = projectPhoto('', JSON.stringify(input), () => null, true)
    expect(result.photo).toMatchObject({
      location: null,
      city: null,
      place: null,
      cameraVersion: 'unknown'
    })
    expect(result.details).toMatchObject({
      camera: {
        focalLength: 35,
        rotation: 0,
        apertureSection: 6,
        filter: { value: { strength: 0 } },
        labels: { aperture: 'f/2.8', filter: '清新-薄雾', light: '无' }
      },
      labels: {
        tasks: [
          { kind: 'puzzle', id: 30, label: '埋骨地 - 渴望飞翔 - 长出翅膀的思凯莱' },
          { kind: 'interactive', id: 206001, label: expect.stringContaining('潮汐尽头') }
        ]
      }
    })
    expect(result.details?.camera).not.toHaveProperty('contrast')
    expect(result.details?.camera).not.toHaveProperty('zoom')
    expect(result.warnings).toContainEqual({ code: CODES.paramsNotContained })
  })
  it('光圈档位使用上游的显示值，旧照片的 f 值原文仍优先', async () => {
    expect(await parseCameraInput({ text: fixture('upstream-camera.txt') })).toMatchObject({
      camera: { labels: { aperture: 'f/16' } }
    })
    const row = JSON.parse(camera)
    row[15] = 9
    const result = projectPhoto(
      '',
      JSON.stringify({ SocialPhoto: { CameraParams: row } }),
      () => null,
      true
    )
    expect(result.photo.camera?.aperture).toBe('f/4')
    const old = projectPhoto(
      '',
      JSON.stringify({ ...photo(), CameraParams: row }),
      () => null,
      true
    )
    expect(old.photo.camera?.aperture).toBe('f/2.8')
    expect(old.details).toMatchObject({ camera: { labels: { aperture: 'f/2.8' } } })
  })
  it('仅 NormalPhotoInfo 的照片也能保留服饰、拍摄时间、天气和风力', () => {
    const doc = {
      NormalPhotoInfo: {
        Time: { day: 1, hour: 0, min: 4, sec: 0.5 },
        WeatherType: 2,
        WindIntensity: 0,
        PhotoInfo: {
          IsOutfitReplayable: true,
          nikkiClothes: [1020600092],
          magicballColorIds: [10031]
        }
      }
    }
    const result = projectPhoto('', JSON.stringify(doc), () => null, true)
    expect(result.photo).toMatchObject({
      format: 'normal',
      taken: { day: 1, hour: 0, minute: 4, second: 0.5 },
      weather: 2
    })
    expect(result.details).toMatchObject({
      normalDressing: { replayable: true, clothes: [{ cloth: { id: 1020600092 } }] },
      photography: { time: { min: 4, sec: 0.5 }, weather: 2, photoMode: null, windIntensity: 0 },
      labels: { weather: '雨', windIntensity: '无风' }
    })
  })
  it('拼图中单张数据损坏时保留其余照片及对应相机参数', () => {
    const good = {
      ImageId: 'good',
      Position: { x: 0, y: 0 },
      Scale: 1,
      Rotation: 0,
      oriCustomData: { SocialPhoto: { CameraParams: JSON.parse(camera) } }
    }
    const data = {
      TemplateId: 7,
      RegionPictures: [{ ImageId: 'empty', oriCustomData: null }, good]
    }
    const result = projectPhoto('', JSON.stringify(data), () => null, true)
    expect(result.details).toMatchObject({
      kind: 'collage',
      templateId: 7,
      regionPictures: [
        { imageId: 'good', oriCustomData: { cameraVersion: 'v3', camera: { focalLength: 32.5 } } }
      ]
    })
    expect(result.warnings).toContainEqual({ code: 'PARTIAL_FIELDS', field: 'regionPictures[0]' })
  })
  it('旧照片与拼图子图均保留普通服饰，坏图不会错配相邻子图的服饰', () => {
    const child = {
      normal_photo_info: {
        photo_info: {
          is_outfit_replayable: true,
          nikki_clothes: [1020600092],
          magicball_color_ids: [10031]
        }
      }
    }
    const expected = {
      normalDressing: {
        replayable: true,
        clothes: [{ cloth: { id: 1020600092 } }],
        eureka: [{ id: 10031 }]
      }
    }
    const single = projectPhoto('', JSON.stringify(child), () => null, true)
    expect(single.details).toMatchObject(expected)
    const region = { Position: { x: 0, y: 0 }, Scale: 1, Rotation: 0 }
    const collage = {
      TemplateId: 7,
      RegionPictures: [
        { ImageId: 'bad', oriCustomData: child },
        { ...region, ImageId: 'other', oriCustomData: { SocialPhoto: {} } },
        { ...region, ImageId: 'ok', oriCustomData: child }
      ]
    }
    const projected = projectPhoto('', JSON.stringify(collage), () => null, true)
    expect(projected.details).toMatchObject({
      regionIndices: [1, 2],
      regionPictures: [{ imageId: 'other' }, { imageId: 'ok', oriCustomData: expected }]
    })
    expect(projected.details).not.toHaveProperty('regionPictures.0.oriCustomData.normalDressing')
  })
  it('竖拍标记损坏时保留相机码中的原值，返回可定位的字段警告', () => {
    const row = JSON.parse(camera)
    row[1] = 1
    const doc = { SocialPhoto: { CameraParams: row }, PortraitModeHandler: { PortraitMode: [] } }
    const result = projectPhoto('', JSON.stringify(doc), () => null, true)
    expect(result.details).toMatchObject({ camera: { portraitMode: true } })
    expect(result.warnings).toEqual([{ code: 'PARTIAL_FIELDS', field: 'PortraitModeHandler' }])
  })
  it('趣拼海报逐张解析，子图镜头互不串用，轻量模式不加载子图', () => {
    const child = (id: string) => ({
      ImageId: id,
      Position: { x: 1, y: 2 },
      Scale: 1,
      Rotation: 0,
      oriCustomData: { SocialPhoto: { CameraParams: id, PhotoInfo: { nikkiLocX: 3 } } }
    })
    const data = JSON.stringify({ TemplateId: 17, RegionPictures: [child('one'), child('two')] })
    const decode = vi.fn((text: string) => (text === 'one' ? fixture('camera-v1.json') : camera))
    const result = projectPhoto('100000000', data, decode, true)
    expect(result.details).toMatchObject({
      kind: 'collage',
      templateId: 17,
      regionPictures: [
        { oriCustomData: { cameraVersion: 'v1' } },
        { oriCustomData: { cameraVersion: 'v3' } }
      ]
    })
    expect(decode).toHaveBeenCalledTimes(2)
    expect(projectPhoto('100000000', data, decode, false).details).toBeUndefined()
    expect(decode).toHaveBeenCalledTimes(2)
  })
  it('搭配、家园原文不要求联网或先提供分享码，原始 UID 不丢精度', async () => {
    const { call, logs } = mockHost()
    expect(await call('share-payload-parse', { type: 'cloth-diy', text: cloth })).toMatchObject({
      ok: true,
      status: 'ok',
      result: {
        payload: { poseId: 55 },
        details: {
          kind: 'diy',
          poseId: 55,
          clothes: [
            { cloth: { id: 1020600092 }, effectHidden: true },
            { cloth: { id: 1021830003 }, patternMode: 0 }
          ]
        }
      }
    })
    const text = JSON.stringify(home).replace('"9007199254740993"', '9007199254740993')
    expect(await call('share-payload-parse', { type: 'home-build', text })).toMatchObject({
      ok: true,
      result: {
        details: {
          kind: 'home-build',
          uid: home.Uid,
          name: '新家',
          mapId: 7,
          version: 'V2',
          furnitureCount: 2
        }
      }
    })
    expect(parsePayloadInput({ type: 'cloth-diy', text: 'null' })).toMatchObject({
      ok: false,
      code: CODES.payloadInvalid
    })
    expect(logs.join('')).not.toContain(home.Uid)
  })
  it('历史按时间降序，跳过损坏项，二维码文本只接受上游信封', async () => {
    const { call } = mockHost()
    const text = JSON.stringify([
      { RoleID: '11', TimeStamp: 3, ShareCode: 'CDE#' },
      null,
      { RoleID: '11', TimeStamp: 42.5, ShareCode: 'ABC#' }
    ])
    expect(await call('share-history-parse', { text })).toMatchObject({
      ok: true,
      status: 'partial',
      entries: [{ shareCode: 'ABC#' }, { shareCode: 'CDE#' }],
      rejected: [1]
    })
    expect(parseShareHistory({ text: '[{}]' })).toMatchObject({
      ok: false,
      code: CODES.invalidHistory
    })
    expect(await call('share-qr-parse', { text: '{"Content":{"Content":"ABC#"}}' })).toMatchObject({
      ok: true,
      shareCode: 'ABC#'
    })
    expect(await call('share-qr-parse', { text: 'ABC#' })).toMatchObject({
      ok: false,
      code: CODES.invalidQr
    })
    expect(await call('share-qr-parse', { id: 8 })).toMatchObject({
      ok: false,
      code: CODES.mediaNotFound
    })
    expect(await call('share-qr-parse', { dataBase64: 'eHh4' })).toMatchObject({
      ok: false,
      code: CODES.invalidQr
    })
    expect(await call('share-qr-parse', { path: 'x.png' })).toMatchObject({
      ok: false,
      code: CODES.invalidInput
    })
  })
  it('归档 v2 保存完整四类参数，默认去掉嵌套身份信息及原文，旧版照常可读', async () => {
    const sample = photo()
    sample.CameraParams = 'abc'
    const result = projectPhoto('100000000', JSON.stringify(sample), () => camera, true)
    const parsed = await parseCameraInput({ text: camera })
    if (!parsed.ok || !('camera' in parsed)) throw new Error('相机测试输入异常')
    const items = [
      { kind: 'photo-params', data: result.photo, details: result.details },
      { kind: 'camera-params', data: parsed.camera, cameraVersion: parsed.cameraVersion },
      {
        kind: 'cloth-diy',
        code: 'CDE#',
        local: { timestamp: 1, uidBytesHex: 'abc1' },
        payload: cloth,
        details: { kind: 'diy', poseId: 42 }
      },
      {
        kind: 'home-build',
        code: 'HOME',
        local: { server: 49 },
        details: { kind: 'home-build', uid: '100000000', name: '家' }
      }
    ]
    const before = JSON.stringify(items)
    const archive = exportArchive({ items, formatVersion: 2 })
    expect(JSON.stringify(archive)).not.toMatch(/"uid"|"roleId"|uidBytesHex|"payload"/)
    expect(JSON.stringify(items)).toBe(before)
    expect(archive.items[0]).toMatchObject({
      details: { camera: { brightness: expect.any(Number) } }
    })
    expect(importArchivePayload({ archive })).toMatchObject({ ok: true, summary: { accepted: 4 } })
    const full = exportArchive({ items, formatVersion: 2, includeSensitive: true })
    expect(JSON.stringify(full)).toContain('"roleId"')
    expect(importArchivePayload({ archive: { ...full, items: [] } })).toMatchObject({
      ok: false,
      code: CODES.archiveIntegrityFailed
    })
    expect(importArchivePayload({ archive: fixture('archive-v1.json') })).toMatchObject({
      ok: true
    })
  })
  it('RPC 分段取回完整 UTF-8 数据，清理后旧令牌失效', async () => {
    const { call } = mockHost()
    const text = JSON.stringify({
      Content: {
        Content: { wearingClothes: Array.from({ length: 8500 }, (_, i) => 1020600092 + i) }
      }
    })
    const out = await call('share-payload-parse', { type: 'cloth-diy', text })
    const ref = out.resultRef as { token: string; chunks: number; bytes: number }
    expect(ref.bytes).toBeGreaterThan(LIMITS.maxRpcBytes)
    const buffers: Buffer[] = []
    for (let i = 0; i < ref.chunks; i++) {
      const page = await call('result-read', { token: ref.token, index: i })
      buffers.push(Buffer.from(String(page.dataBase64), 'base64'))
    }
    const restored = Buffer.concat(buffers)
    expect(restored.length).toBe(ref.bytes)
    expect(JSON.parse(restored.toString('utf8')).result.details.clothes).toHaveLength(8500)
    await call('cache-clear', { scope: 'share-code' })
    expect(await call('result-read', { token: ref.token, index: 0 })).toMatchObject({
      ok: false,
      code: CODES.resultExpired
    })
  })
})

describe('兼容与限额', () => {
  it('没有 UID 的有效照片可正常归档，空标识不会被写入备份', () => {
    const result = projectPhoto('', fixture('photo-v3.json'), () => null, true)
    const item = { kind: 'photo-params', data: result.photo }
    for (const formatVersion of [1, 2]) {
      const archive = exportArchive({ formatVersion, items: [item], includeSensitive: true })
      expect(archive.items[0]).not.toHaveProperty('data.uid')
      expect(importArchivePayload({ archive })).toMatchObject({
        ok: true,
        summary: { accepted: 1 }
      })
    }
  })
  afterEach(() => vi.useRealTimers())
  it('无 Rust 时保留照片和可用的基础相机字段', () => {
    const input = { ...photo(), CameraParams: 'ABC' }
    const out = projectPhoto('100000000', JSON.stringify(input), () => camera, true, null)
    expect(out.warnings).toContainEqual({ code: CODES.bridgeUnavailable, field: 'details' })
    expect(out.photo.camera?.focalLength).toBe(35)
  })
  it('损坏相机、未知版本、非法入参均给出结构化结果', async () => {
    expect(await parseCameraInput({ text: '[0]' })).toMatchObject({
      ok: false,
      code: CODES.invalidCamera
    })
    expect(
      await parseCameraInput({ text: JSON.stringify([...JSON.parse(camera), 1]) })
    ).toMatchObject({
      ok: true,
      cameraVersion: 'unknown',
      status: STATUS.partial
    })
    const { call } = mockHost()
    expect(
      await call('share-history-parse', { text: 'a'.repeat(LIMITS.maxRpcBytes) })
    ).toMatchObject({
      ok: false,
      status: STATUS.limitExceeded
    })
    expect(await call('result-read', { token: 'invalid', index: -1 })).toMatchObject({
      ok: false,
      code: CODES.invalidInput
    })
  })
  it('分段读取不会跨 UTF-8 边界丢字，定时回收', () => {
    vi.useFakeTimers()
    const pages = new ResultPages()
    const data = { ok: true, status: 'ok', details: '暖暖'.repeat(200000) }
    const page = pages.publish(data, 'media') as { resultRef: { chunks: number; token: string } }
    const { chunks, token } = page.resultRef
    const bytes = Array.from({ length: chunks }, (_, index) => {
      const r = pages.read({ token, index })
      if (!('dataBase64' in r)) throw new Error('缺少数据')
      return Buffer.from(r.dataBase64, 'base64')
    })
    expect(JSON.parse(Buffer.concat(bytes).toString('utf8'))).toEqual(data)
    vi.advanceTimersByTime(121000)
    expect(pages.read({ token, index: 0 })).toMatchObject({ ok: false, code: CODES.resultExpired })
  })
})
