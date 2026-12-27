import { readFile, stat } from 'node:fs/promises'
import type { BackgroundContext } from '../context'
import { CODES, LIMITS, STATUS, WARN, type Warning } from '../contract'
import { getBridge, convertJson } from '../dll'
import { baseFields, failureEnvelope, PluginError } from '../errors'
import { isObject, decodeBase64, parseDocument, property, type Document } from '../document'
import { parseClothDiyDocument, type ClothDiyPayloadResult } from './cloth-diy'

export type PayloadType = 'cloth-diy' | 'home-build'

export interface ShareDetails {
  payload?: ClothDiyPayloadResult
  details?: Document
}

function homeSummary(root: unknown): Document | null {
  const src = isObject(root) && isObject(root.Content) ? root.Content : root
  if (
    !isObject(src) ||
    typeof src.Name !== 'string' ||
    !Number.isInteger(src.MapID) ||
    !Array.isArray(src.PlaceInfo)
  )
    return null
  const metadata = property(src.ExtraInfo, 'Content')
  return {
    kind: 'home-build',
    name: src.Name,
    mapId: src.MapID,
    furnitureCount: src.PlaceInfo.length,
    coverImage: typeof src.CoverImage === 'string' ? src.CoverImage : null,
    lastModifyTime: Number.isSafeInteger(src.LastModifyTime) ? src.LastModifyTime : null,
    uid: typeof src.Uid === 'string' || Number.isSafeInteger(src.Uid) ? String(src.Uid) : null,
    gameArea: typeof src.GameArea === 'string' ? src.GameArea : null,
    templateType: Number.isInteger(src.TemplateType) ? src.TemplateType : null,
    version:
      typeof property(metadata, 'version') === 'string' ? property(metadata, 'version') : null
  }
}

export function decodeSharePayload(
  type: PayloadType,
  text: string,
  warnings: Warning[]
): ShareDetails {
  const raw = parseDocument(text)
  const result: ShareDetails = {}
  if (type === 'cloth-diy') {
    const payload = parseClothDiyDocument(raw)
    result.payload = payload
    if (payload.status === 'invalid') {
      warnings.push({ code: WARN.payloadInvalid, field: 'payload' })
      return result
    }
    if (payload.status === 'partial') warnings.push({ code: WARN.partialFields, field: 'payload' })
  }
  const native = getBridge()
  const converted =
    raw && native
      ? convertJson<Document>(type === 'cloth-diy' ? 'cloth' : 'home', JSON.stringify(raw), native)
      : null
  if (isObject(converted)) {
    result.details = converted
    if (Array.isArray(converted.partialFields)) {
      for (const field of converted.partialFields) {
        if (typeof field === 'string') warnings.push({ code: WARN.partialFields, field })
      }
    }
  } else {
    if (type === 'home-build') result.details = homeSummary(raw) ?? undefined
    warnings.push({ code: native ? WARN.partialFields : CODES.bridgeUnavailable, field: 'payload' })
  }
  return result
}

function requireText(input: unknown, limit: number): string {
  if (!isObject(input) || typeof input.text !== 'string' || input.text.trim() === '') {
    throw new PluginError(CODES.invalidInput, STATUS.invalidInput, '缺少参数文本')
  }
  if (Buffer.byteLength(input.text) > limit) {
    throw new PluginError(CODES.invalidInput, STATUS.limitExceeded, '参数文本超过上限')
  }
  return input.text.trim()
}

export function parsePayloadInput(input: unknown, limit: number = LIMITS.maxPayloadLength) {
  try {
    const text = requireText(input, limit)
    if (!isObject(input) || (input.type !== 'cloth-diy' && input.type !== 'home-build')) {
      throw new PluginError(CODES.invalidInput, STATUS.invalidInput, '请指定搭配或家园数据')
    }
    const warnings: Warning[] = []
    const result = decodeSharePayload(input.type, text, warnings)
    if (!result.details && (!result.payload || result.payload.status === 'invalid')) {
      throw new PluginError(CODES.payloadInvalid, STATUS.corruptedFormat, '分享参数结构无效')
    }
    return {
      ok: true,
      status: warnings.length ? STATUS.partial : STATUS.ok,
      type: input.type,
      result,
      ...baseFields({ warnings })
    }
  } catch (error) {
    return failureEnvelope(error)
  }
}

function validCode(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 2 &&
    value.length <= LIMITS.maxCandidateLength &&
    !/[\s\u0000-\u001f]/u.test(value)
  )
}

export function parseShareHistory(input: unknown, limit: number = LIMITS.maxPayloadLength) {
  try {
    const text = requireText(input, limit)
    const source = parseDocument(text)
    if (!Array.isArray(source))
      throw new PluginError(CODES.invalidHistory, STATUS.corruptedFormat, '历史记录应为数组')
    const valid: { RoleID: string; TimeStamp: number; ShareCode: string }[] = []
    const rejected: number[] = []
    source.forEach((item, i) => {
      if (
        isObject(item) &&
        typeof item.RoleID === 'string' &&
        /^\d{1,20}$/.test(item.RoleID) &&
        typeof item.TimeStamp === 'number' &&
        Number.isFinite(item.TimeStamp) &&
        item.TimeStamp >= 0 &&
        validCode(item.ShareCode)
      ) {
        valid.push({ RoleID: item.RoleID, TimeStamp: item.TimeStamp, ShareCode: item.ShareCode })
      } else rejected.push(i)
    })
    if (!valid.length && rejected.length)
      throw new PluginError(CODES.invalidHistory, STATUS.corruptedFormat, '历史记录无有效条目')
    type Row = { roleId: string; timeStamp: number; shareCode: string }
    const native = convertJson<Row[]>('history', JSON.stringify(valid))
    const entries =
      native ??
      valid.map((v) => ({ roleId: v.RoleID, timeStamp: v.TimeStamp, shareCode: v.ShareCode }))
    entries.sort((a, b) => b.timeStamp - a.timeStamp)
    const warnings: Warning[] = rejected.length
      ? [{ code: WARN.partialFields, field: 'entries' }]
      : []
    if (!native) warnings.push({ code: CODES.bridgeUnavailable })
    return {
      ok: true,
      status: warnings.length ? STATUS.partial : STATUS.ok,
      entries,
      rejected,
      ...baseFields({ warnings })
    }
  } catch (error) {
    return failureEnvelope(error)
  }
}

function extractQr(text: string): string | null {
  const code =
    convertJson<string>('qrText', text) ??
    property(property(parseDocument(text), 'Content'), 'Content')
  return validCode(code) ? code : null
}

export function qrFromBytes(bytes: Buffer): string {
  if (!getBridge())
    throw new PluginError(
      CODES.bridgeUnavailable,
      STATUS.decoderUnavailable,
      '二维码图片解析库不可用'
    )
  if (bytes.length > LIMITS.maxQrBytes)
    throw new PluginError(CODES.fileTooLarge, STATUS.limitExceeded, '二维码图片超过 10MB')
  const texts = convertJson<string[]>('qrImage', bytes) ?? []
  const codes = new Set(texts.map(extractQr).filter((code): code is string => code !== null))
  if (codes.size > 1)
    throw new PluginError(CODES.shareCodeAmbiguous, STATUS.invalidInput, '图片中存在多个不同搭配码')
  const [code] = codes
  if (!code) throw new PluginError(CODES.invalidQr, STATUS.corruptedFormat, '未识别到搭配码二维码')
  return code
}

export async function parseShareQr(ctx: BackgroundContext, input: unknown) {
  try {
    if (
      !isObject(input) ||
      ['id', 'dataBase64', 'text'].filter((k) => input[k] !== undefined).length !== 1
    ) {
      throw new PluginError(
        CODES.invalidInput,
        STATUS.invalidInput,
        '请提供一张图库图片、图片数据或二维码文本'
      )
    }
    let shareCode: string | null
    if (input.text !== undefined) {
      shareCode = extractQr(requireText(input, LIMITS.maxInputTextLength))
    } else if (input.dataBase64 !== undefined) {
      const bytes = decodeBase64(input.dataBase64, LIMITS.maxQrBytes)
      if (!bytes) throw new PluginError(CODES.invalidQr, STATUS.invalidInput, '二维码图片数据无效')
      shareCode = qrFromBytes(bytes)
    } else {
      if (!Number.isSafeInteger(input.id) || Number(input.id) <= 0)
        throw new PluginError(CODES.invalidMediaId, STATUS.invalidInput, '媒体 id 无效')
      const media = await ctx.library.get(Number(input.id))
      if (!media) throw new PluginError(CODES.mediaNotFound, STATUS.notFound, '媒体不存在')
      if (media.fileType !== 'image')
        throw new PluginError(CODES.unsupportedMediaType, STATUS.unsupportedType, '仅支持图片')
      const info = await stat(media.filePath).catch(() => null)
      if (!info?.isFile())
        throw new PluginError(CODES.fileUnreadable, STATUS.decoderError, '二维码图片不可读')
      if (info.size > LIMITS.maxQrBytes)
        throw new PluginError(CODES.fileTooLarge, STATUS.limitExceeded, '二维码图片超过 10MB')
      shareCode = qrFromBytes(await readFile(media.filePath))
    }
    if (!shareCode)
      throw new PluginError(CODES.invalidQr, STATUS.corruptedFormat, '无效的搭配码二维码')
    return { ok: true, status: STATUS.ok, type: 'cloth-diy', shareCode, ...baseFields() }
  } catch (error) {
    return failureEnvelope(error)
  }
}
