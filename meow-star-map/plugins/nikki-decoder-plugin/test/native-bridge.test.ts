import path from 'node:path'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getBridge, getDll, convertJson } from '../src/dll'
import { parseCameraInput } from '../src/image/camera'
import { normalizeIdMaps, parseDocument } from '../src/document'

const fixture = (name: string) => readFileSync(path.join(__dirname, 'fixtures', name), 'utf8')

describe.runIf(process.platform === 'win32' && process.arch === 'x64')('原生库互操作', () => {
  it('加载两份独立的 ABI 1 库，能处理上游公开相机测试向量', async () => {
    expect(getBridge()?.abi).toBe(1)
    expect(getDll().ok).toBe(true)
    const result = await parseCameraInput({ text: fixture('upstream-camera.txt') })
    expect(result).toMatchObject({
      ok: true,
      status: 'ok',
      camera: { highlights: expect.any(Number), brightness: expect.any(Number) }
    })
  })

  it.each([1, 2, 3])('相机 v%i 可读，滑杆和归一化值与 Rust 一致', async (n) => {
    const text = fixture('camera-v' + n + '.json')
    const row = JSON.parse(text)
    const result = await parseCameraInput({ text })
    expect(result).toMatchObject({
      ok: true,
      cameraVersion: 'v' + n,
      status: 'ok',
      camera: {
        cameraFocalLength: 0.5,
        focalLength: 32.5,
        apertureValue: 2.8,
        bloomIntensity: row[20] / 8,
        brightness: (row[22] - 0.3) / 1.2,
        vibrance: row[26] * 2
      }
    })
    expect(await parseCameraInput({ text: row.join(',') })).toEqual(result)
    expect(await parseCameraInput({ text: JSON.stringify({ camera: row }) })).toEqual(result)
  })

  it('转换原始嵌套映射、保留长 ID，非法输入不会崩溃', () => {
    const text = '{"id":9876543210987654,"map":[:42:{"r":[:2:true]}],"text":"[:1:2]"}'
    const obj = { id: '9876543210987654', map: { 42: { r: { 2: true } } }, text: '[:1:2]' }
    expect(convertJson('document', text)).toEqual(obj)
    expect(parseDocument(text)).toEqual(obj)
    expect(JSON.parse(normalizeIdMaps(text)).map).toEqual(obj.map)
    for (let i = 0; i < 100; i++) {
      expect(convertJson('document', '[:9:')).toBeNull()
    }
  })
})
