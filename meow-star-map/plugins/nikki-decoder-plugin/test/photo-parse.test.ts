import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WARN } from '../src/contract'
import {
  buildPhoto,
  detectCameraTail,
  parseCameraParamsText,
  parsePhotoJson
} from '../src/image/photo-parse'

const fixtures = path.resolve(__dirname, 'fixtures')
const load = (name: string): unknown => JSON.parse(readFileSync(path.join(fixtures, name), 'utf8'))

const cameraV1 = load('camera-v1.json') as unknown[]
const cameraV2 = load('camera-v2.json') as unknown[]
const cameraV3 = load('camera-v3.json') as unknown[]
const photoV3Text = JSON.stringify(load('photo-v3.json'))

describe('parseCameraParamsText / detectCameraTail', () => {
  it('V1：31 项数组识别为 v1，无 momo/pose（正常）', () => {
    const parsed = parseCameraParamsText(JSON.stringify(cameraV1))
    expect(parsed.ok).toBe(true)
    const tail = detectCameraTail(parsed.arr as unknown[], parsed.csvForm)
    expect(tail).toEqual({ version: 'v1', momoAction: null, nikkiPose: null })
  })

  it('V2：40 项且 flag=1 识别为 v2 并解析 momo 动作（正常）', () => {
    const parsed = parseCameraParamsText(JSON.stringify(cameraV2))
    const tail = detectCameraTail(parsed.arr as unknown[], parsed.csvForm)
    expect(tail?.version).toBe('v2')
    expect(tail?.nikkiPose).toBeNull()
    expect(tail?.momoAction).toMatchObject({
      poseId: 101,
      poseTime: null,
      horizontal: 40,
      distance: 80,
      height: 120,
      rotateMomo: 45,
      autoGroundSnap: true,
      floatingEffect: false,
      poseWithNikki: true
    })
  })

  it('V3：44 项解析 momo + nikki pose + poseTime（正常）', () => {
    const parsed = parseCameraParamsText(JSON.stringify(cameraV3))
    const tail = detectCameraTail(parsed.arr as unknown[], parsed.csvForm)
    expect(tail?.version).toBe('v3')
    expect(tail?.momoAction).toMatchObject({ poseId: 101, poseTime: 0.75 })
    expect(tail?.nikkiPose).toEqual({ poseId: 777, playingPercent: 0.5, inIdle: false })
  })

  it('对象包裹、NUL 填充与 CSV 形式均可解析（边界）', () => {
    const wrapped = parseCameraParamsText(`${JSON.stringify({ camera: cameraV1 })}\u0000\u0000`)
    expect(wrapped.ok).toBe(true)
    expect(wrapped.arr).toHaveLength(31)

    const csvV1 = cameraV1.map((v) => String(v)).join(',')
    const parsedV1 = parseCameraParamsText(csvV1)
    expect(parsedV1.csvForm).toBe(true)
    expect(detectCameraTail(parsedV1.arr as unknown[], true)?.version).toBe('v1')

    // Enable 形态：[32-39] 与 [43] 都是字符串型空占位
    const csvV3 = [...cameraV3.slice(0, 31), 0, 'Enable', '-', '-', '-', '-', '-', '-', '-', 777, '0.5', '0', 'Enable'].join(',')
    const parsedV3 = parseCameraParamsText(csvV3)
    expect(detectCameraTail(parsedV3.arr as unknown[], true)?.version).toBe('v3')
    expect(detectCameraTail(parsedV3.arr as unknown[], true)?.momoAction).toBeNull()
    expect(detectCameraTail(parsedV3.arr as unknown[], true)?.nikkiPose?.poseId).toBe(777)
  })

  it('V2 32 项 flag≠1 → 无 momo 的 v2；flag=1 但长度 32 → unknown（边界）', () => {
    const enableV2 = [...cameraV1, 0]
    expect(detectCameraTail(enableV2, false)).toEqual({ version: 'v2', momoAction: null, nikkiPose: null })
    expect(detectCameraTail([...cameraV1, 1], false)).toBeNull()
    expect(detectCameraTail(cameraV2.slice(0, 39), false)).toBeNull()
  })

  it('V3 flag=1 但占位字段非数值 / flag=0 但字段不全为 Enable → unknown（异常/边界）', () => {
    const bad = [...cameraV3]
    bad[32] = 'not-a-number'
    expect(detectCameraTail(bad, false)).toBeNull()

    const badZero = [...cameraV1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 1]
    expect(detectCameraTail(badZero, false)).toBeNull()
  })

  it('长度不足 31 / 非法 JSON → parse 失败，不抛错（异常）', () => {
    expect(parseCameraParamsText(JSON.stringify(cameraV1.slice(0, 30)))).toEqual({ ok: false, arr: null, csvForm: false })
    expect(parseCameraParamsText('{bad json')).toEqual({ ok: false, arr: null, csvForm: false })
    expect(parseCameraParamsText('   ')).toEqual({ ok: false, arr: null, csvForm: false })
  })
})

describe('parsePhotoJson / buildPhoto', () => {
  it('合法 photo JSON + V3 相机参数：字段完整且保留 0 值（正常）', () => {
    const built = buildPhoto('100234567', photoV3Text, cameraV3)
    expect(built.jsonValid).toBe(true)
    expect(built.warnings).toEqual([])
    const photo = built.photo
    expect(photo.uid).toBe('100234567')
    expect(photo.format).toBe('v3+')
    expect(photo.cameraVersion).toBe('v3')
    expect(photo.worldId).toBe(1)
    expect(photo.taken).toEqual({ day: 42, hour: 13, minute: 5, second: 9 })
    expect(photo.location).toEqual({ x: 100, y: 200, z: 0 })
    expect(photo.weather).toBe(2)
    expect(photo.photoMode).toBe(1)
    expect(photo.windIntensity).toBe(0)
    expect(photo.windDirection).toBe(2)
    expect(photo.multiplayer).toBe(true)
    expect(photo.edited).toBe(true)
    expect(photo.unknownSummary.count).toBe(0)
    expect(photo.camera).toMatchObject({
      focalLength: 35,
      aperture: 'f/2.8',
      vignette: 0.2,
      filterId: 'FilterWarm',
      filterStrength: 0.8,
      lightId: null,
      lightStrength: 0,
      rotation: 0,
      yaw: 1.2,
      pitch: -0.1
    })
    expect(photo.camera?.momoAction?.poseId).toBe(101)
    expect(photo.camera?.nikkiPose?.poseId).toBe(777)
  })

  it('InteractivePhoto 映射语法与未知字段摘要（边界）', () => {
    const text = JSON.stringify({ normal_photo_info: { photo_mode: 2 }, extra_unknown: { a: 1 } }).replace(
      '"extra_unknown":{"a":1}',
      '"extra_unknown":[:1:true,2:false]'
    )
    const parsed = parsePhotoJson(text)
    expect(parsed.valid).toBe(true)
    expect(parsed.json.extra_unknown).toEqual({ 1: true, 2: false } as unknown)
    const built = buildPhoto('100234567', text, cameraV1)
    expect(built.photo.format).toBe('normal')
    expect(built.photo.unknownSummary.count).toBe(1)
    expect(built.photo.unknownSummary.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(built.photo.location).toBeNull()
  })

  it('相机数组长度异常：unknown 版本 + CAMERA_VERSION_UNKNOWN 警告，基础相机字段仍可用（异常）', () => {
    const built = buildPhoto('100234567', photoV3Text, [...cameraV1, 0, 0])
    expect(built.photo.cameraVersion).toBe('unknown')
    expect(built.warnings).toContainEqual({ code: WARN.cameraVersionUnknown, field: 'cameraVersion' })
    expect(built.photo.camera?.focalLength).toBe(35)
  })

  it('非法 JSON：不抛错，标记 unknown + PHOTO_JSON_INVALID（异常）', () => {
    const built = buildPhoto('100234567', '{"social_photo": {broken', cameraV1)
    expect(built.jsonValid).toBe(false)
    expect(built.photo.format).toBe('unknown')
    expect(built.warnings).toContainEqual({ code: WARN.photoJsonInvalid })
    expect(built.photo.camera).not.toBeNull()
  })
})