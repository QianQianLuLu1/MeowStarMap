import { createHash } from 'node:crypto'
import { WARN, type Warning } from '../contract'

export interface ClothIdParts {
  species: number
  state: number
  clothType: number
  outfitFeature: number
}

export interface ClothDiyStructuredCloth extends ClothIdParts {
  id: number
}

export type DiyCoreKind =
  | 'Hair'
  | 'GeneralRgba'
  | 'SpecialEffect'
  | 'PatternCreation'
  | 'PatternCreationExt'
  | 'unknown'

export interface DiyAccessory {
  index: number
  targetGroupId: number | null
  targetClothId: number | null
  featureTag: number | null
  kind: DiyCoreKind
  coreData?: Record<string, unknown>
  coreDigest?: { count: number; sha256: string }
}

export interface ClothDiyPayloadResult {
  status: 'ok' | 'partial' | 'invalid'
  poseId?: number
  clothes: ClothDiyStructuredCloth[]
  diyAccessories: DiyAccessory[]
  patternData?: Record<string, number>
  nsHiddenData?: Record<string, number>
  warnings: Warning[]
  unknownSummary?: { count: number; sha256: string }
  code?: string
  error?: string
}

export type ClothDiyLocalResult =
  | { accepted: true; timestamp: number | null; uidBytesHex: string | null }
  | { accepted: false }

export interface ClothDiyLocalApi {
  clothDiyFromCodeStr(code: string): unknown
  clothDiyTimestamp(handle: unknown): number
  clothDiyUidBytes(handle: unknown): { status: number; bytes: Buffer }
  freeClothDiy(handle: unknown): void
}

/** 搭配码本地字段解析（只用 DLL 本地函数，绝不联网）；句柄必释放 */
export function parseClothDiyLocal(api: ClothDiyLocalApi, code: string): ClothDiyLocalResult {
  const handle = api.clothDiyFromCodeStr(code)
  if (!handle) return { accepted: false }
  try {
    const rawTimestamp = api.clothDiyTimestamp(handle)
    const timestamp =
      typeof rawTimestamp === 'number' && Number.isFinite(rawTimestamp) && rawTimestamp > 0
        ? rawTimestamp
        : null
    let uidBytesHex: string | null = null
    try {
      const uidResult = api.clothDiyUidBytes(handle)
      if (uidResult.status === 0 && uidResult.bytes.length > 0) {
        uidBytesHex = uidResult.bytes.toString('hex')
      }
    } catch {
      uidBytesHex = null
    }
    return { accepted: true, timestamp, uidBytesHex }
  } finally {
    api.freeClothDiy(handle)
  }
}

/**
 * 服饰 ID 拆解（十进制位段，非位掩码，对齐上游 cloth_parser.rs）：
 * ID（10 位十进制）= species(3位) + state(1位) + clothType(2位) + outfitFeature(4位)
 */
export function decomposeClothId(rawId: number): ClothIdParts {
  return {
    outfitFeature: rawId % 10000,
    clothType: Math.floor(rawId / 10000) % 100,
    state: Math.floor(rawId / 1000000) % 10,
    species: Math.floor(rawId / 10000000) % 1000
  }
}

/** IdMap 条目 BNF：key=裸整数，value=裸数字（允许负数/小数） */
const ID_MAP_ENTRY_RE = /^(-?\d+)\s*:\s*(-?\d+(?:\.\d+)?)$/

function idMapBodyToJson(body: string): string | null {
  if (body.trim() === '') return ''
  const parts: string[] = []
  for (const entry of body.split(',')) {
    const match = entry.trim().match(ID_MAP_ENTRY_RE)
    if (!match) return null
    parts.push(`"${match[1]}":${match[2]}`)
  }
  return parts.join(',')
}

/**
 * 把参数文本中的 IdMap 自定义语法改写为标准 JSON 对象文本：
 * "[:1020600092:0,1021830003:0]" → '{"1020600092":0,"1021830003":0}'，空表 "[:]" → '{}'。
 * 不符合 BNF 的 "[:...]" 原样保留，交由 JSON.parse 自然失败降级。
 */
export function normalizeClothDiyIdMap(text: string): string {
  if (!text.includes('[:')) return text
  let out = ''
  let i = 0
  while (i < text.length) {
    const start = text.indexOf('[:', i)
    if (start === -1) {
      out += text.slice(i)
      break
    }
    const end = text.indexOf(']', start + 2)
    if (end === -1) {
      out += text.slice(i, start + 2)
      i = start + 2
      continue
    }
    const body = text.slice(start + 2, end)
    const jsonBody = idMapBodyToJson(body)
    if (jsonBody === null) {
      out += text.slice(i, end + 1)
      i = end + 1
      continue
    }
    out += `${text.slice(i, start)}{${jsonBody}}`
    i = end + 1
  }
  return out
}

const KNOWN_INNER_KEYS = new Set([
  'PoseId',
  'wearingClothes',
  'patternData',
  'nsHiddenData',
  'wearingDIYInfos'
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stableStringify(value: unknown, depth = 0): string {
  if (depth > 6) return '"…"'
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item, depth + 1)).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key], depth + 1)}`)
    .join(',')}}`
}

function digest(value: unknown): { count: number; sha256: string } {
  const record = isRecord(value) ? value : {}
  return {
    count: Object.keys(record).length,
    sha256: createHash('sha256').update(stableStringify(value)).digest('hex')
  }
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') return value.length > 512 ? `${value.slice(0, 512)}…` : value
  if (depth >= 4) return undefined
  if (Array.isArray(value)) {
    return value.slice(0, 64).map((item) => sanitizeValue(item, depth + 1))
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value).slice(0, 64)) {
      const safeKey = key.slice(0, 128)
      const sanitized = sanitizeValue(value[key], depth + 1)
      if (sanitized !== undefined) out[safeKey] = sanitized
    }
    return out
  }
  return undefined
}

function classifyDiyCore(core: Record<string, unknown>): DiyCoreKind {
  const keys = Object.keys(core)
  if ('TargetColor0' in core || 'HairColorMode' in core) return 'Hair'
  if (keys.some((key) => /CoverDIYColor|Effect|BlendMode/i.test(key))) return 'SpecialEffect'
  if (keys.some((key) => /ReplaceTexture|OverridePattern|Pattern/i.test(key))) return 'PatternCreation'
  if (keys.some((key) => /Tiling|Tile|Scale|Rotation|Offset/i.test(key))) return 'PatternCreationExt'
  if ('R' in core && 'G' in core && 'B' in core) return 'GeneralRgba'
  if ('ColorGridID' in core || 'ColorGridID0' in core) return 'GeneralRgba'
  return 'unknown'
}

function toPositiveIntOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null
}

function toFiniteIntOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null
}

function parseNumericMap(value: unknown): Record<string, number> | null {
  let candidate = value
  if (typeof value === 'string') {
    try {
      candidate = JSON.parse(normalizeClothDiyIdMap(value))
    } catch {
      return null
    }
  }
  if (!isRecord(candidate)) return null
  const out: Record<string, number> = {}
  let count = 0
  for (const key of Object.keys(candidate)) {
    if (count >= 500) break
    const raw = candidate[key]
    const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN
    if (!Number.isFinite(parsed)) continue
    out[key] = parsed
    count += 1
  }
  return out
}

function invalid(error: string): ClothDiyPayloadResult {
  return {
    status: 'invalid',
    clothes: [],
    diyAccessories: [],
    warnings: [{ code: WARN.payloadInvalid }],
    code: 'PAYLOAD_INVALID',
    error
  }
}

/**
 * 搭配码参数文本结构化解析（纯函数，永不抛错）。
 * 输入为用户自行导入/备份的原始参数文本；不发起网络请求。
 */
export function parseClothDiyPayload(text: string): ClothDiyPayloadResult {
  if (typeof text !== 'string' || !text.trim()) return invalid('搭配码参数为空')

  let jsonText: string
  try {
    jsonText = normalizeClothDiyIdMap(text)
  } catch {
    jsonText = text
  }

  let raw: unknown
  try {
    raw = JSON.parse(jsonText)
  } catch {
    return invalid('参数数据不是合法 JSON')
  }

  if (!isRecord(raw) || !isRecord(raw.Content) || !isRecord(raw.Content.Content)) {
    return invalid('参数数据缺少 Content.Content 信封')
  }
  const inner = raw.Content.Content as Record<string, unknown>
  if (!Array.isArray(inner.wearingClothes)) {
    return invalid('参数数据缺少 wearingClothes')
  }

  const warnings: Warning[] = []
  const clothes: ClothDiyStructuredCloth[] = []
  let skippedClothes = 0
  for (const item of inner.wearingClothes) {
    if (typeof item !== 'number' || !Number.isFinite(item) || !Number.isInteger(item) || item <= 0) {
      skippedClothes += 1
      continue
    }
    clothes.push({ id: item, ...decomposeClothId(item) })
  }
  if (skippedClothes > 0) {
    warnings.push({ code: WARN.partialFields, field: 'wearingClothes' })
  }

  const poseId = toPositiveIntOrNull(inner.PoseId)
  const result: ClothDiyPayloadResult = {
    status: warnings.length > 0 ? 'partial' : 'ok',
    clothes,
    diyAccessories: [],
    warnings
  }
  if (poseId !== null) result.poseId = poseId

  if (inner.patternData !== undefined) {
    const parsed = parseNumericMap(inner.patternData)
    if (parsed) result.patternData = parsed
    else warnings.push({ code: WARN.partialFields, field: 'patternData' })
  }
  if (inner.nsHiddenData !== undefined) {
    const parsed = parseNumericMap(inner.nsHiddenData)
    if (parsed) result.nsHiddenData = parsed
    else warnings.push({ code: WARN.partialFields, field: 'nsHiddenData' })
  }

  if (inner.wearingDIYInfos !== undefined) {
    let list: unknown[]
    if (Array.isArray(inner.wearingDIYInfos)) {
      list = inner.wearingDIYInfos
    } else if (isRecord(inner.wearingDIYInfos)) {
      const single = inner.wearingDIYInfos
      list =
        Object.keys(single).length === 0
          ? []
          : 'CoreData' in single || 'TargetClothID' in single || 'TargetGroupID' in single
            ? [single]
            : []
    } else {
      list = []
      warnings.push({ code: WARN.partialFields, field: 'wearingDIYInfos' })
    }
    list.forEach((entry, index) => {
      if (!isRecord(entry)) {
        warnings.push({ code: WARN.partialFields, field: `wearingDIYInfos[${index}]` })
        return
      }
      const core = isRecord(entry.CoreData) ? entry.CoreData : {}
      const kind = classifyDiyCore(core)
      const accessory: DiyAccessory = {
        index,
        targetGroupId: toFiniteIntOrNull(entry.TargetGroupID),
        targetClothId: toFiniteIntOrNull(entry.TargetClothID),
        featureTag: toFiniteIntOrNull(entry.FeatureTag),
        kind
      }
      if (kind === 'unknown') {
        accessory.coreDigest = digest(core)
        warnings.push({ code: WARN.partialFields, field: `wearingDIYInfos[${index}]` })
      } else {
        const sanitized = sanitizeValue(core, 0)
        if (isRecord(sanitized)) accessory.coreData = sanitized
      }
      result.diyAccessories.push(accessory)
    })
  }

  const unknownKeys: Record<string, unknown> = {}
  for (const key of Object.keys(inner)) {
    if (!KNOWN_INNER_KEYS.has(key)) unknownKeys[key] = inner[key]
  }
  if (Object.keys(unknownKeys).length > 0) {
    result.unknownSummary = digest(unknownKeys)
    warnings.push({ code: WARN.partialFields, field: 'unknownKeys' })
  }

  result.status = warnings.length > 0 ? 'partial' : 'ok'
  return result
}