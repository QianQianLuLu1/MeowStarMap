import { CODES, LIMITS, STATUS, WARN, type Warning } from '../contract'
import { convertJson, getBridge, getDll, withDllMutex, type DllApi } from '../dll'
import { isObject, type Document } from '../document'
import { baseFields, failureEnvelope, PluginError } from '../errors'
import { cameraLabels } from '../labels'
import {
  buildPhoto,
  detectCameraTail,
  parseCameraParamsText,
  type CameraVersion
} from './photo-parse'

export interface CameraData {
  row: unknown[]
  version: CameraVersion
  params: Document
  warnings: Warning[]
}

function parseRow(text: string): unknown[] | null {
  const { arr, csvForm } = parseCameraParamsText(text)
  if (!arr || arr.length > 256) return null
  const row = csvForm
    ? arr.map((value, index) => {
        const token = String(value).replace(/^['"]|['"]$/g, '')
        return index === 17 || index === 29 || !token.trim() || !Number.isFinite(Number(token))
          ? token
          : Number(token)
      })
    : arr.slice()
  for (let i = 0; i < row.length; i++) {
    const item = row[i]
    if (i === 17 || i === 29) {
      if (typeof item !== 'string' && typeof item !== 'number') return null
      row[i] = item === 0 || item === '' ? 'None' : String(item)
    } else if (i < 31 && (typeof item !== 'number' || !Number.isFinite(item))) return null
    else if (typeof item !== 'number' && typeof item !== 'string') return null
  }
  return row
}

function readPlain(text: string): string {
  const trimmed = text.trim()
  if (!trimmed.startsWith('{')) return trimmed
  try {
    const obj = JSON.parse(trimmed)
    if (Array.isArray(obj.camera)) return JSON.stringify(obj.camera)
    if (typeof obj.CameraParams === 'string') return obj.CameraParams.trim()
  } catch {
    /* 交由行解析器校验 */
  }
  return trimmed
}

export function readCamera(
  text: string,
  decode?: (raw: string) => string | null,
  complete = true
): CameraData | null {
  const source = readPlain(text)
  if (!source || source.length > LIMITS.maxInputTextLength) return null
  const plain =
    source.startsWith('[') || source.includes(',') ? source : decode?.(source.replace(/\s+/gu, ''))
  const row = plain ? parseRow(plain) : null
  if (!row) return null
  const version = detectCameraTail(row, false)?.version ?? 'unknown'
  const warnings: Warning[] = []
  if (version === 'unknown')
    warnings.push({ code: WARN.cameraVersionUnknown, field: 'cameraVersion' })
  if (!complete) return { row, version, params: {}, warnings }

  let params = convertJson<Document>('camera', JSON.stringify(row))
  if (!isObject(params)) {
    const fallback = buildPhoto('', '{}', row).photo.camera
    params = { ...fallback }
    if (version !== 'unknown') {
      warnings.push({
        code: getBridge() ? WARN.partialFields : CODES.bridgeUnavailable,
        field: 'camera'
      })
    }
  }
  // Preserve upstream slider and human-facing millimeters as distinct values.
  const focal = Number(row[14])
  params.focalLength = focal >= 0 && focal <= 1 ? 10 + focal * 45 : focal
  params.labels = cameraLabels(params)
  return { row, version, params, warnings }
}

export function cameraReader(api: DllApi, key: unknown) {
  return (raw: string): string | null => {
    const input = Buffer.from(raw, 'utf8')
    // 原库冷启动偶有成功状态伴随非法 UTF-8。仅对这种矛盾结果重读一次，仍须通过相机结构校验。
    let result = api.decryptBase64(input, key)
    if (result.status === 0 && result.text?.includes('\uFFFD')) {
      result = api.decryptBase64(input, key)
    }
    return result.status === 0 && !result.text?.includes('\uFFFD') ? result.text : null
  }
}

export function decodeCameraCode(api: DllApi, raw: string): string | null {
  const key = api.mediaKeyCameraParam()
  if (!key) throw new PluginError(CODES.cameraKeyFailed, STATUS.decoderError, '相机参数不可用')
  try {
    return cameraReader(api, key)(raw)
  } finally {
    api.freeMediaKey(key)
  }
}

export async function parseCameraInput(payload: unknown) {
  try {
    if (!isObject(payload) || typeof payload.text !== 'string' || !payload.text.trim()) {
      throw new PluginError(CODES.invalidInput, STATUS.invalidInput, '请输入相机参数码')
    }
    const text = payload.text
    if (Buffer.byteLength(text) > LIMITS.maxInputTextLength) {
      throw new PluginError(CODES.invalidInput, STATUS.limitExceeded, '相机参数超过 256KB')
    }
    const data = await withDllMutex(() =>
      readCamera(text, (raw) => {
        const dll = getDll()
        if (!dll.ok) throw new PluginError(dll.code, STATUS.decoderUnavailable, dll.message)
        return decodeCameraCode(dll.api, raw)
      })
    )
    if (!data)
      throw new PluginError(CODES.invalidCamera, STATUS.corruptedFormat, '相机参数格式无效')
    return {
      ok: true,
      status: data.warnings.length ? STATUS.partial : STATUS.ok,
      cameraVersion: data.version,
      camera: data.params,
      ...baseFields({ warnings: data.warnings })
    }
  } catch (error) {
    return failureEnvelope(error)
  }
}
