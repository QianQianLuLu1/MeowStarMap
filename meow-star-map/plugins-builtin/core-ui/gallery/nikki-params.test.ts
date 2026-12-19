import { describe, expect, it } from 'vitest'
import { formatDateTime } from '@shared/media/format'
import {
  MAX_HANDLER_BYTES,
  requestNikkiParams,
  type DecoderCallInput,
  type DecoderInvoke,
  type NikkiParamsResult
} from './nikki-params'

const INFO_OK = {
  ok: true,
  status: 'ok',
  decoderVersion: '1.1.0',
  contractVersion: 1,
  platform: 'win32'
}

function makeInvoker(info: unknown, decoded?: unknown) {
  const calls: DecoderCallInput[] = []
  const invoke: DecoderInvoke = async (input) => {
    calls.push(input)
    if (input.name === 'info') return { value: info }
    if (input.name === 'decode') return { value: decoded }
    throw new Error(`unexpected handler: ${input.name}`)
  }
  return { invoke, calls }
}

function groupMap(result: NikkiParamsResult, id: string): Record<string, string> {
  const group = result.groups.find((item) => item.id === id)
  return Object.fromEntries((group?.rows ?? []).map((row) => [row.label, row.value]))
}

function allValues(result: NikkiParamsResult): string[] {
  return result.groups.flatMap((group) => group.rows.map((row) => row.value))
}

const FULL_PHOTO = {
  uid: '1234567890123456',
  format: 'v3+',
  cameraVersion: 'v3',
  worldId: 1,
  taken: { day: 42, hour: 9, minute: 5, second: 7 },
  location: { x: 123.456, y: -7.891, z: 0 },
  weather: 3,
  photoMode: 2,
  windIntensity: 0,
  windDirection: 0,
  multiplayer: true,
  edited: false,
  place: '西西亚 · 花愿镇',
  city: '西西亚',
  unknownSummary: { count: 2, sha256: 'abc' },
  camera: {
    focalLength: 35,
    aperture: 'f/1.4',
    vignette: 0,
    filterId: 'Fresh_001',
    filterStrength: 0,
    lightId: 'DirectionLight_L',
    lightStrength: 0.5,
    rotation: 12.34,
    yaw: 90,
    pitch: -5,
    zoom: 2.5,
    position: { x: 1, y: 2.5, z: -3 },
    momoAction: {
      poseId: 7,
      poseTime: 1.5,
      horizontal: 100,
      distance: 200,
      height: 50,
      rotateMomo: 45,
      autoGroundSnap: true,
      floatingEffect: false,
      poseWithNikki: true
    },
    nikkiPose: { poseId: 9, playingPercent: 25.5, inIdle: false }
  }
}

const FULL_DECODED = {
  ok: true,
  status: 'ok',
  contractVersion: 1,
  decoderVersion: '1.1.0',
  photo: FULL_PHOTO,
  exif: {
    make: 'Nikon',
    model: 'Z8',
    lens: '50mm',
    iso: 400,
    aperture: 'f/2',
    exposureTime: '1/250s',
    focalLength: '50mm',
    takenAt: '2026-12-15T10:20:00+08:00'
  }
}

describe('requestNikkiParams 正常场景', () => {
  it('先 info 自检再 decode，完整解析并格式化所有语义分组', async () => {
    const { invoke, calls } = makeInvoker(INFO_OK, FULL_DECODED)
    const result = await requestNikkiParams(invoke, { id: 42, fileType: 'image' })

    expect(calls).toEqual([
      { plugin: 'nikki.decoder', name: 'info' },
      { plugin: 'nikki.decoder', name: 'decode', payload: { id: 42 } }
    ])
    expect(result.phase).toBe('ready')
    expect(result.status).toBe('ok')
    expect(result.decoderVersion).toBe('1.1.0')
    expect(result.warnings).toEqual([])
    expect(result.canRetry).toBe(true)
    expect(result.groups.map((group) => group.id)).toEqual([
      'location',
      'time',
      'camera',
      'motion',
      'exif'
    ])

    expect(groupMap(result, 'location')).toEqual({
      地点: '西西亚 · 花愿镇',
      城市: '西西亚',
      世界: '1',
      坐标: '123.46, -7.89, 0',
      天气: '3',
      拍照模式: '2',
      风力强度: '0',
      风向: '0',
      多人拍摄: '是'
    })
    expect(groupMap(result, 'time')).toEqual({
      游戏时间: '第 42 天 · 09:05:07',
      '账号 UID': '1234••••3456',
      照片格式: 'v3+',
      相机版本: 'v3',
      未识别字段: '2 项'
    })
    expect(groupMap(result, 'camera')).toEqual({
      焦距: '35mm',
      变焦: '2.5×',
      光圈: 'f/1.4',
      晕影: '0%',
      滤镜: 'Fresh_001',
      滤镜强度: '0%',
      灯光: 'DirectionLight_L',
      灯光强度: '50%',
      镜头旋转: '12.3°',
      偏航: '90',
      俯仰: '-5',
      相机位置: '1, 2.5, -3'
    })
    expect(groupMap(result, 'motion')).toEqual({
      动作姿势: '7',
      动作时长: '1.5',
      水平偏移: '100',
      动作距离: '200',
      动作高度: '50',
      动作旋转: '45°',
      自动贴地: '是',
      漂浮效果: '否',
      与妮姬合影: '是',
      妮姬姿势: '9',
      播放进度: '25.5%',
      待机状态: '否'
    })
    expect(groupMap(result, 'exif')).toEqual({
      相机: 'Nikon Z8',
      镜头: '50mm',
      ISO: '400',
      光圈: 'f/2',
      快门: '1/250s',
      焦距: '50mm',
      拍摄时间: formatDateTime('2026-12-15T10:20:00+08:00')
    })
    expect(allValues(result).join('\n')).not.toMatch(/undefined|null|NaN/)
  })

  it('缺少 exif 与动作字段时不生成空分组、不出现空值', async () => {
    const { invoke } = makeInvoker(INFO_OK, {
      ok: true,
      status: 'ok',
      photo: { place: '只有地点', camera: null },
      exif: null
    })
    const result = await requestNikkiParams(invoke, { id: 7, fileType: 'image' })

    expect(result.phase).toBe('ready')
    expect(result.groups.map((group) => group.id)).toEqual(['location'])
    expect(groupMap(result, 'location')).toEqual({ 地点: '只有地点' })
    expect(allValues(result).join('\n')).not.toMatch(/undefined|null|NaN/)
  })

  it('合法 uid 原样传给 decode，非法 uid 不发送', async () => {
    const valid = makeInvoker(INFO_OK, { ok: true, status: 'ok', photo: { place: 'x' } })
    await requestNikkiParams(valid.invoke, { id: 1, fileType: 'image', uid: '123456789' })
    expect(valid.calls[1]?.payload).toEqual({ id: 1, uid: '123456789' })

    const invalid = makeInvoker(INFO_OK, { ok: true, status: 'ok', photo: { place: 'x' } })
    await requestNikkiParams(invalid.invoke, { id: 1, fileType: 'image', uid: 'abc' })
    expect(invalid.calls[1]?.payload).toEqual({ id: 1 })
  })
})

describe('requestNikkiParams 空态与边界', () => {
  it('视频直接走空态，不调用解码器', async () => {
    const { invoke, calls } = makeInvoker(INFO_OK, FULL_DECODED)
    const result = await requestNikkiParams(invoke, { id: 3, fileType: 'video' })

    expect(calls).toEqual([])
    expect(result.phase).toBe('empty')
    expect(result.message).toContain('视频')
    expect(result.canRetry).toBe(false)
  })

  it('partial + 缺失字段保留有效内容与 warnings，不降级为错误', async () => {
    const { invoke } = makeInvoker(INFO_OK, {
      ok: true,
      status: 'partial',
      warnings: [
        { code: 'CAMERA_VERSION_UNKNOWN', field: 'cameraVersion' },
        { code: 'PARTIAL_FIELDS', field: 'cameraParams' },
        { code: 'PARTIAL_FIELDS', field: 'cameraParams' },
        { code: 'NEW_WARNING' },
        null
      ],
      photo: { place: '只解出地点', taken: null, location: null, camera: null }
    })
    const result = await requestNikkiParams(invoke, { id: 8, fileType: 'image' })

    expect(result.phase).toBe('ready')
    expect(result.status).toBe('partial')
    expect(result.warnings).toEqual([
      '相机参数版本无法识别，仅展示可直接读取的字段',
      '部分相机参数未能解析',
      'NEW_WARNING'
    ])
    expect(groupMap(result, 'location')).toEqual({ 地点: '只解出地点' })
  })

  it('解析成功但无任何字段时走空态，并按路径区分低清副本与系统截图原因', async () => {
    const decoded = {
      ok: true,
      status: 'partial',
      warnings: [{ code: 'PARAMS_NOT_CONTAINED' }],
      photo: {
        uid: '123456789',
        format: 'unknown',
        cameraVersion: 'unknown',
        worldId: null,
        taken: null,
        location: null,
        weather: null,
        photoMode: null,
        windIntensity: null,
        windDirection: null,
        multiplayer: false,
        edited: false,
        place: null,
        city: null,
        unknownSummary: { count: 0, sha256: '' },
        camera: null
      }
    }
    const low = makeInvoker(INFO_OK, decoded)
    const lowResult = await requestNikkiParams(low.invoke, {
      id: 9,
      fileType: 'image',
      filePath: 'D:\\Game\\NikkiPhotos_LowQuality\\a.jpg'
    })
    expect(lowResult.phase).toBe('empty')
    expect(lowResult.message).toContain('低质量副本')
    expect(lowResult.warnings).toContain('照片中未包含拍照参数')
    expect(lowResult.canRetry).toBe(true)

    const shot = makeInvoker(INFO_OK, decoded)
    const shotResult = await requestNikkiParams(shot.invoke, {
      id: 10,
      fileType: 'image',
      filePath: 'D:\\Game\\X6Game\\ScreenShot\\a.jpg'
    })
    expect(shotResult.phase).toBe('empty')
    expect(shotResult.message).toContain('系统截图')
  })

  it('0 值得以保留，超长文本不导致异常或非法值', async () => {
    const longPlace = '超长地点'.repeat(400)
    const { invoke } = makeInvoker(INFO_OK, {
      ok: true,
      status: 'ok',
      photo: {
        place: longPlace,
        windIntensity: 0,
        windDirection: 0,
        camera: { vignette: 0, filterStrength: 0, lightStrength: 0, rotation: 0, focalLength: 0, zoom: 0 }
      }
    })
    const result = await requestNikkiParams(invoke, { id: 11, fileType: 'image' })

    expect(result.phase).toBe('ready')
    expect(groupMap(result, 'location')['地点']).toBe(longPlace)
    expect(groupMap(result, 'location')['风力强度']).toBe('0')
    expect(groupMap(result, 'location')['风向']).toBe('0')
    expect(groupMap(result, 'camera')).toEqual({
      晕影: '0%',
      滤镜强度: '0%',
      灯光强度: '0%',
      镜头旋转: '0°'
    })
    expect(allValues(result).join('\n')).not.toMatch(/undefined|null|NaN/)
  })

  it('未知附加字段和未识别字段摘要不会导致异常', async () => {
    const { invoke } = makeInvoker(INFO_OK, {
      ok: true,
      status: 'ok',
      futureField: { anything: true },
      photo: { place: 'ok', futureNested: [1, 2, 3], unknownSummary: { count: 5, sha256: 'secret' } }
    })
    const result = await requestNikkiParams(invoke, { id: 12, fileType: 'image' })

    expect(result.phase).toBe('ready')
    expect(groupMap(result, 'time')['未识别字段']).toBe('5 项')
    expect(allValues(result).join('\n')).not.toContain('secret')
  })
})

describe('requestNikkiParams 异常场景', () => {
  it('info 返回 decoder-unavailable 时提示插件不可用且不继续 decode', async () => {
    const { invoke, calls } = makeInvoker(
      { ok: false, status: 'decoder-unavailable', code: 'DLL_MISSING', error: '解码器不可用' },
      FULL_DECODED
    )
    const result = await requestNikkiParams(invoke, { id: 1, fileType: 'image' })

    expect(calls.map((call) => call.name)).toEqual(['info'])
    expect(result.phase).toBe('unavailable')
    expect(result.code).toBe('DLL_MISSING')
    expect(result.message).toContain('解码器组件缺失')
    expect(result.canRetry).toBe(true)
  })

  it('插件未启用或调用抛错时提示不可用并可重新检测', async () => {
    const calls: DecoderCallInput[] = []
    const invoke: DecoderInvoke = async (input) => {
      calls.push(input)
      throw new Error('插件未启用：nikki.decoder')
    }
    const result = await requestNikkiParams(invoke, { id: 1, fileType: 'image' })

    expect(calls).toEqual([{ plugin: 'nikki.decoder', name: 'info' }])
    expect(result.phase).toBe('unavailable')
    expect(result.message).toContain('未检测到已启用')
    expect(result.canRetry).toBe(true)
  })

  it('非 Windows 平台返回明确不可用原因', async () => {
    const { invoke } = makeInvoker({ ok: false, status: 'decoder-unavailable', platform: 'linux' })
    const result = await requestNikkiParams(invoke, { id: 1, fileType: 'image' })

    expect(result.phase).toBe('unavailable')
    expect(result.message).toContain('Windows x64')
  })

  it('decode 失败时映射 status/code 为友好中文，不展示原始路径或载荷', async () => {
    const { invoke } = makeInvoker(INFO_OK, {
      ok: false,
      status: 'corrupted-format',
      code: 'DLL_BAD_PAYLOAD',
      error: 'raw failure D:\\secret\\photo.jpg'
    })
    const result = await requestNikkiParams(invoke, { id: 1, fileType: 'image' })

    expect(result.phase).toBe('error')
    expect(result.status).toBe('corrupted-format')
    expect(result.code).toBe('DLL_BAD_PAYLOAD')
    expect(result.message).toBe('照片参数结构不受支持或已损坏。')
    expect(result.message).not.toContain('secret')
    expect(result.canRetry).toBe(true)
  })

  it('超过 1MB 的结果被拒绝并走错误态', async () => {
    const huge = 'x'.repeat(MAX_HANDLER_BYTES)
    const { invoke } = makeInvoker(INFO_OK, { ok: true, status: 'ok', photo: { place: huge } })
    const result = await requestNikkiParams(invoke, { id: 1, fileType: 'image' })

    expect(result.phase).toBe('error')
    expect(result.message).toContain('1MB')
    expect(result.groups).toEqual([])
    expect(result.canRetry).toBe(true)

    const hostRejected: DecoderInvoke = async (input) => {
      if (input.name === 'info') return { value: INFO_OK }
      throw new Error("Error invoking remote method 'contract:call': handler 返回值超过 1MB，请改用 files/storage 传递大对象")
    }
    const rejected = await requestNikkiParams(hostRejected, { id: 1, fileType: 'image' })
    expect(rejected.phase).toBe('error')
    expect(rejected.message).toContain('1MB')
    expect(rejected.groups).toEqual([])
  })

  it('decode 抛错或返回脏数据时统一走错误态', async () => {
    const calls: DecoderCallInput[] = []
    const throwing: DecoderInvoke = async (input) => {
      calls.push(input)
      if (input.name === 'info') return { value: INFO_OK }
      throw new Error('handler 调用超时（30s）：decode')
    }
    const timeout = await requestNikkiParams(throwing, { id: 1, fileType: 'image' })
    expect(timeout.phase).toBe('error')
    expect(timeout.message).toContain('解析请求失败')
    expect(timeout.canRetry).toBe(true)

    const malformedInfo = makeInvoker(null, FULL_DECODED)
    const infoResult = await requestNikkiParams(malformedInfo.invoke, { id: 1, fileType: 'image' })
    expect(infoResult.phase).toBe('error')
    expect(infoResult.message).toContain('检测结果')

    const malformedDecode = makeInvoker(INFO_OK, ['not', 'an', 'object'])
    const decodeResult = await requestNikkiParams(malformedDecode.invoke, { id: 1, fileType: 'image' })
    expect(decodeResult.phase).toBe('error')
    expect(decodeResult.message).toContain('无法识别的结果')
  })

  it('非法 id 不发请求，UID 缺失与文件过大给出对应说明', async () => {
    const invalid = makeInvoker(INFO_OK, FULL_DECODED)
    const invalidResult = await requestNikkiParams(invalid.invoke, { id: 0, fileType: 'image' })
    expect(invalid.calls).toEqual([])
    expect(invalidResult.phase).toBe('error')
    expect(invalidResult.message).toContain('ID 无效')

    const uid = makeInvoker(INFO_OK, {
      ok: false,
      status: 'invalid-input',
      code: 'UID_NOT_FOUND',
      error: '无法从路径识别 UID'
    })
    const uidResult = await requestNikkiParams(uid.invoke, { id: 1, fileType: 'image' })
    expect(uidResult.message).toContain('UID')

    const large = makeInvoker(INFO_OK, {
      ok: false,
      status: 'limit-exceeded',
      code: 'FILE_TOO_LARGE'
    })
    const largeResult = await requestNikkiParams(large.invoke, { id: 1, fileType: 'image' })
    expect(largeResult.message).toContain('10MB')
  })
})