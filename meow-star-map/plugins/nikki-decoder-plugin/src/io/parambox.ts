import { z } from 'zod'
import { CODES, LIMITS, STATUS } from '../contract'
import { convertJson, getBridge } from '../dll'
import { baseFields, failureEnvelope, PluginError } from '../errors'
import { decodeBase64, isObject, type Document } from '../document'

const types = ['camera', 'cloth-diy', 'home-build'] as const
const kind = z.enum(types)
const key = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const name = z.string().max(4096)
const int = z.number().int()
const setSchema = z
  .object({
    uuid: key,
    name,
    allowType: kind,
    children: z.array(key).default([])
  })
  .strict()
const tagSchema = z
  .object({
    uuid: key,
    name,
    color: int,
    specifiedType: kind.nullish()
  })
  .strict()
const itemSchema = z
  .object({
    uuid: key,
    delete: z.boolean().default(false),
    type: kind,
    value: z.string().max(LIMITS.maxInputTextLength),
    createdTime: int,
    modifiedTime: int,
    top: z.boolean().default(false),
    title: name.nullish(),
    description: z.string().max(65536).nullish(),
    tag: z.array(key).default([]),
    set: key.nullish(),
    originImagePath: name.nullish(),
    image: key.nullish()
  })
  .strict()

const boxSchema = z
  .object({
    sets: z.array(setSchema),
    tags: z.array(tagSchema),
    items: z.array(itemSchema)
  })
  .strict()
export type ParamBox = z.infer<typeof boxSchema>
export type ParamItem = ParamBox['items'][number]

function invalidBox(): never {
  throw new PluginError(
    CODES.invalidBox,
    STATUS.corruptedFormat,
    'ParamBox 清单结构无效或包含重复标识'
  )
}

function tooLarge(): never {
  throw new PluginError(CODES.archiveTooLarge, STATUS.limitExceeded, 'ParamBox 清单超过 16MB')
}

export function validateBox(value: unknown): ParamBox {
  const parsed = boxSchema.safeParse(value)
  if (!parsed.success) invalidBox()
  const box = parsed.data
  const seen = new Set<string>()
  for (const section of [box.items, box.sets, box.tags]) {
    for (const row of section) {
      const id = row.uuid.toLowerCase()
      if (seen.has(id)) invalidBox()
      seen.add(id)
    }
  }
  return box
}

function requireBridge() {
  const parser = getBridge()
  if (!parser)
    throw new PluginError(
      CODES.bridgeUnavailable,
      STATUS.decoderUnavailable,
      'ParamBox 解析库不可用'
    )
  return parser
}

function typeOf(raw: unknown) {
  if (raw !== 0 && raw !== 1 && raw !== 2) invalidBox()
  return types[raw]
}

// Field numbers match the Dart ParamBox / ParamItem toMsgpackMap methods at the pinned revision.
export function readManifest(bytes: Buffer, sensitive = false): ParamBox {
  if (bytes.length > LIMITS.maxManifestBytes) tooLarge()
  const data = convertJson<Record<number, Document[]>>('boxRead', bytes, requireBridge())
  if (!data || !Array.isArray(data[1]) || !Array.isArray(data[2]) || !Array.isArray(data[3]))
    invalidBox()
  if (Object.keys(data).length !== 3) invalidBox()
  for (const group of [1, 2, 3]) {
    const lastKey = group === 3 ? 13 : 4
    for (const row of data[group]) {
      if (
        !isObject(row) ||
        Object.keys(row).some((key) => Number(key) < 1 || Number(key) > lastKey)
      )
        invalidBox()
    }
  }
  return validateBox({
    sets: data[1].map((r) => ({
      uuid: r[1],
      name: r[2],
      allowType: typeOf(r[3]),
      children: r[4] ?? []
    })),
    tags: data[2].map((r) => ({
      uuid: r[1],
      name: r[2],
      color: r[3],
      specifiedType: r[4] == null ? null : typeOf(r[4])
    })),
    items: data[3].map((r) => ({
      uuid: r[1],
      delete: r[2] ?? false,
      type: typeOf(r[3]),
      value: r[4],
      createdTime: r[5],
      modifiedTime: r[6],
      top: r[7] ?? false,
      title: r[8] ?? null,
      description: r[9] ?? null,
      tag: r[10] ?? [],
      set: r[11] ?? null,
      ...(sensitive ? { originImagePath: r[12] ?? null } : {}),
      image: r[13] ?? null
    }))
  })
}

export function writeManifest(input: unknown, sensitive = false): Buffer {
  const box = validateBox(input)
  const raw = {
    1: box.sets.map((r) => ({
      1: r.uuid,
      2: r.name,
      3: types.indexOf(r.allowType),
      ...(r.children.length ? { 4: r.children } : {})
    })),
    2: box.tags.map((r) => ({
      1: r.uuid,
      2: r.name,
      3: r.color,
      4: r.specifiedType == null ? null : types.indexOf(r.specifiedType)
    })),
    3: box.items.map((r) => ({
      1: r.uuid,
      2: r.delete,
      3: types.indexOf(r.type),
      4: r.value,
      5: r.createdTime,
      6: r.modifiedTime,
      7: r.top,
      ...(r.title == null ? {} : { 8: r.title }),
      ...(r.description == null ? {} : { 9: r.description }),
      10: r.tag,
      ...(r.set == null ? {} : { 11: r.set }),
      ...(sensitive && r.originImagePath != null ? { 12: r.originImagePath } : {}),
      ...(r.image == null ? {} : { 13: r.image })
    }))
  }
  const text = JSON.stringify(raw)
  if (Buffer.byteLength(text) > LIMITS.maxNativeBytes) tooLarge()
  const bytes = requireBridge().convert('boxWrite', text)
  if (!bytes) invalidBox()
  if (bytes.length > LIMITS.maxManifestBytes) tooLarge()
  return bytes
}

export function importParamBox(input: unknown) {
  try {
    if (!isObject(input)) invalidBox()
    const data = decodeBase64(input.manifestBase64, LIMITS.maxManifestBytes)
    if (!data) invalidBox()
    const box = readManifest(data, input.includeSensitive === true)
    return { ok: true, status: STATUS.ok, box, ...baseFields() }
  } catch (error) {
    return failureEnvelope(error)
  }
}

export function exportParamBox(input: unknown) {
  try {
    if (!isObject(input)) invalidBox()
    const bytes = writeManifest(input.box, input.includeSensitive === true)
    return {
      ok: true,
      status: STATUS.ok,
      manifestBase64: bytes.toString('base64'),
      ...baseFields()
    }
  } catch (error) {
    return failureEnvelope(error)
  }
}

// First source wins ties, including tombstones. Keep object identity to locate each original cover.
export function mergeParamBoxes(first: ParamBox, second: ParamBox): ParamBox {
  function merge<T extends { uuid: string }>(a: T[], b: T[], replace?: (x: T, y: T) => boolean) {
    const rows = new Map(a.map((row) => [row.uuid, row]))
    for (const row of b) {
      const other = rows.get(row.uuid)
      if (!other || replace?.(other, row)) rows.set(row.uuid, row)
    }
    return [...rows.values()]
  }
  return {
    sets: merge(first.sets, second.sets),
    tags: merge(first.tags, second.tags),
    items: merge(first.items, second.items, (a, b) => a.modifiedTime < b.modifiedTime)
  }
}
