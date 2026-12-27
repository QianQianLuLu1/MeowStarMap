import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DecoderCache } from '../src/cache'
import { CODES, STATUS } from '../src/contract'
import { buildPhoto } from '../src/image/photo-parse'
import { createArchiveHandlers } from '../src/io/handlers'
import {
  ARCHIVE_FORMAT,
  computeIntegrity,
  exportArchive,
  importArchivePayload,
  type ArchiveV1
} from '../src/io/params-archive'
import { createSafeLogger } from '../src/log'

const fixtures = path.resolve(__dirname, 'fixtures')
const load = (name: string): unknown => JSON.parse(readFileSync(path.join(fixtures, name), 'utf8'))
const cameraV3 = load('camera-v3.json') as unknown[]
const photoFixture = JSON.stringify(load('photo-v3.json'))
const clothPayload = (load('cloth-diy-payload.json') as { payload: string }).payload
const built = buildPhoto('100234567', photoFixture, cameraV3)

function sampleItems() {
  return [
    { kind: 'photo-params', id: 1, data: built.photo },
    {
      kind: 'cloth-diy',
      code: 'CLOTH-OK',
      local: { timestamp: 1700000000, uidBytesHex: 'abcd' },
      payload: clothPayload
    },
    { kind: 'home-build', code: 'HOME-OK', local: { server: 42 } }
  ]
}

function forge(archive: ArchiveV1, mutate: (draft: ArchiveV1) => void): ArchiveV1 {
  const draft = JSON.parse(JSON.stringify(archive)) as ArchiveV1
  mutate(draft)
  const body = {
    format: draft.format,
    formatVersion: draft.formatVersion,
    decoderVersion: draft.decoderVersion,
    ...(draft.exportedAt !== undefined ? { exportedAt: draft.exportedAt } : {}),
    items: draft.items
  }
  draft.integrity = computeIntegrity(body)
  return draft
}

describe('params-export', () => {
  it('三类条目导出：格式/版本/完整性正确，默认脱敏（正常）', () => {
    const archive = exportArchive({ items: sampleItems() })
    expect(archive.format).toBe(ARCHIVE_FORMAT)
    expect(archive.formatVersion).toBe(1)
    expect(archive.decoderVersion).toBe('1.2.0')
    expect(archive.exportedAt).toBeUndefined()
    expect(archive.integrity.algorithm).toBe('sha256')
    expect(archive.integrity.value).toMatch(/^[0-9a-f]{64}$/)

    const photoItem = archive.items[0] as { kind: string; data: Record<string, unknown> }
    expect(photoItem.data.uid).toBeUndefined()
    expect(photoItem.data.worldId).toBe(1)
    const clothItem = archive.items[1] as { kind: string; local: Record<string, unknown> }
    expect(clothItem.local.uidBytesHex).toBeUndefined()
    expect(clothItem.local.timestamp).toBe(1700000000)
    expect(clothItem).toHaveProperty('payload')
  })

  it('includeSensitive=true 保留 uid 与 uidBytesHex（边界）', () => {
    const archive = exportArchive({ items: sampleItems(), includeSensitive: true })
    const photoItem = archive.items[0] as { data: Record<string, unknown> }
    expect(photoItem.data.uid).toBe('100234567')
    const clothItem = archive.items[1] as { local: Record<string, unknown> }
    expect(clothItem.local.uidBytesHex).toBe('abcd')
  })

  it('确定性序列化：同输入两次导出字节一致；exportedAt 参与完整性（边界）', () => {
    const a = JSON.stringify(exportArchive({ items: sampleItems() }))
    const b = JSON.stringify(exportArchive({ items: sampleItems() }))
    expect(a).toBe(b)
    const dated = exportArchive({ items: sampleItems(), exportedAt: '2026-12-18T00:00:00.000Z' })
    expect(dated.exportedAt).toBe('2026-12-18T00:00:00.000Z')
    const imported = importArchivePayload({ archive: dated })
    expect(imported).toMatchObject({ ok: true, status: STATUS.ok })
  })

  it('空 items / 超 200 项 / 非法条目 / 非法 exportedAt 抛 PluginError（异常/边界）', () => {
    const cases: Array<[unknown, string, string]> = [
      [{ items: [] }, STATUS.invalidInput, CODES.invalidInput],
      [
        { items: Array.from({ length: 201 }, () => sampleItems()[2]) },
        STATUS.limitExceeded,
        CODES.invalidInput
      ],
      [
        { items: [{ kind: 'photo-params', data: { worldId: 1 }, extra: true }] },
        STATUS.invalidInput,
        CODES.invalidInput
      ],
      [{ items: sampleItems(), exportedAt: 'not-a-date' }, STATUS.invalidInput, CODES.invalidInput],
      [{ items: sampleItems(), includeSensitive: 'yes' }, STATUS.invalidInput, CODES.invalidInput]
    ]
    for (const [input, status, code] of cases) {
      try {
        exportArchive(input)
        throw new Error('should have thrown')
      } catch (error) {
        expect(error).toMatchObject({ status, code })
      }
    }
  })

  it('归档超过 512KB 上限 → ARCHIVE_TOO_LARGE（边界）', () => {
    const payload = 'x'.repeat(20_000)
    const items = Array.from({ length: 40 }, (_, i) => ({
      kind: 'cloth-diy',
      code: `CODE${String(i).padStart(4, '0')}`,
      local: { timestamp: 1 },
      payload
    }))
    try {
      exportArchive({ items })
      throw new Error('should have thrown')
    } catch (error) {
      expect(error).toMatchObject({ status: STATUS.limitExceeded, code: CODES.archiveTooLarge })
    }
  })
})

describe('params-import', () => {
  it('导出→导入回环：对象与 JSON 字符串两种输入逐字段一致（正常）', () => {
    const archive = exportArchive({ items: sampleItems() })
    const fromObject = importArchivePayload({ archive })
    expect(fromObject).toMatchObject({
      ok: true,
      status: STATUS.ok,
      summary: { total: 3, accepted: 3, rejected: 0 },
      contractVersion: 1,
      decoderVersion: '1.2.0'
    })
    expect((fromObject.accepted as Array<{ item: unknown }>).map((a) => a.item)).toEqual(
      archive.items
    )
    const fromString = importArchivePayload({ archive: JSON.stringify(archive) })
    expect(fromString).toMatchObject({ ok: true, status: STATUS.ok, summary: { accepted: 3 } })
  })

  it('单条非法条目：其余接受，status=partial；全部非法：ok=false（边界/异常）', () => {
    const base = exportArchive({ items: sampleItems() })
    const oneBad = forge(base, (draft) => {
      ;(draft.items as Array<Record<string, unknown>>)[1] = {
        kind: 'cloth-diy',
        code: 'CLOTH-OK',
        local: { timestamp: 1 },
        unknownKey: true
      }
    })
    const partial = importArchivePayload({ archive: oneBad })
    expect(partial).toMatchObject({
      ok: true,
      status: STATUS.partial,
      summary: { total: 3, accepted: 2, rejected: 1 }
    })
    expect(partial.rejected).toEqual([
      { index: 1, code: CODES.archiveItemInvalid, error: '条目字段不符合归档格式' }
    ])

    const allBad = forge(base, (draft) => {
      draft.items = [{ kind: 'unknown-kind' } as never, { kind: 'home-build' } as never]
    })
    expect(importArchivePayload({ archive: allBad })).toMatchObject({
      ok: false,
      status: STATUS.invalidInput,
      code: CODES.archiveItemInvalid,
      summary: { total: 2, accepted: 0, rejected: 2 }
    })
  })

  it('篡改内容导致完整性校验失败（异常）', () => {
    const archive = exportArchive({ items: sampleItems() })
    const tampered = JSON.parse(JSON.stringify(archive)) as ArchiveV1
    ;(tampered.items[2] as { local: { server: number } }).local.server = 43
    expect(importArchivePayload({ archive: tampered })).toMatchObject({
      ok: false,
      status: STATUS.corruptedFormat,
      code: CODES.archiveIntegrityFailed,
      error: '归档完整性校验失败'
    })
    const missingIntegrity = JSON.parse(JSON.stringify(archive)) as Record<string, unknown>
    delete missingIntegrity.integrity
    expect(importArchivePayload({ archive: missingIntegrity })).toMatchObject({
      code: CODES.archiveIntegrityFailed
    })
  })

  it('版本过高 → version-unknown；格式错误/未知顶层键/非法 JSON/缺字段分类正确（异常/边界）', () => {
    const archive = exportArchive({ items: sampleItems() })
    const tooNew = forge(archive, (draft) => {
      ;(draft as unknown as Record<string, unknown>).formatVersion = 3
    })
    expect(importArchivePayload({ archive: tooNew })).toMatchObject({
      ok: false,
      status: STATUS.versionUnknown,
      code: CODES.archiveVersionUnsupported
    })
    const wrongFormat = forge(archive, (draft) => {
      ;(draft as unknown as Record<string, unknown>).format = 'other'
    })
    expect(importArchivePayload({ archive: wrongFormat })).toMatchObject({
      status: STATUS.corruptedFormat,
      code: CODES.archiveInvalidFormat
    })
    const extraKey = JSON.parse(JSON.stringify(archive)) as Record<string, unknown>
    extraKey.extra = 1
    expect(importArchivePayload({ archive: extraKey })).toMatchObject({
      code: CODES.archiveInvalidFormat
    })
    expect(importArchivePayload({ archive: '{broken' })).toMatchObject({
      status: STATUS.corruptedFormat,
      code: CODES.archiveInvalidFormat
    })
    expect(importArchivePayload({})).toMatchObject({ ok: false, code: CODES.invalidInput })
    expect(importArchivePayload(null)).toMatchObject({ ok: false, code: CODES.invalidInput })
    expect(importArchivePayload({ archive: 123 })).toMatchObject({
      code: CODES.archiveInvalidFormat
    })
  })

  it('导入超过 500 条 → limit-exceeded（边界）', () => {
    const base = exportArchive({ items: sampleItems() })
    const tooMany = forge(base, (draft) => {
      draft.items = Array.from({ length: 501 }, () => ({
        kind: 'home-build',
        code: 'HOME-OK',
        local: { server: 1 }
      }))
    })
    expect(importArchivePayload({ archive: tooMany })).toMatchObject({
      ok: false,
      status: STATUS.limitExceeded,
      code: CODES.invalidInput
    })
  })

  it('静态夹具 archive-v1.json 可导入（回归夹具）', () => {
    const fixture = load('archive-v1.json')
    const result = importArchivePayload({ archive: fixture })
    expect(result).toMatchObject({
      ok: true,
      status: STATUS.ok,
      summary: { accepted: 1, rejected: 0 }
    })
  })
})

describe('archive handlers + cache-clear', () => {
  it('handler 信封与缓存清理作用域（正常/边界/异常）', () => {
    const cache = new DecoderCache()
    cache.setMedia(1, 't1', { ok: true })
    cache.setShareCode('fp', { type: 'cloth-diy' })
    const logs: string[] = []
    const logger = createSafeLogger((_level, message) => logs.push(message))
    const handlers = createArchiveHandlers(cache, logger)

    const exported = handlers.paramsExport({ items: sampleItems() }) as Record<string, unknown>
    expect(exported).toMatchObject({ ok: true, status: 'ok' })
    const imported = handlers.paramsImport({ archive: exported.archive }) as Record<string, unknown>
    expect(imported).toMatchObject({ ok: true, status: 'ok' })

    const badExport = handlers.paramsExport({ items: [] }) as Record<string, unknown>
    expect(badExport).toMatchObject({ ok: false, status: STATUS.invalidInput })

    expect(handlers.cacheClear({ scope: 'media' })).toMatchObject({
      ok: true,
      cleared: 1,
      scope: 'media'
    })
    expect(handlers.cacheClear({ scope: 'share-code' })).toMatchObject({ ok: true, cleared: 1 })
    expect(handlers.cacheClear({ scope: 'nope' })).toMatchObject({
      ok: false,
      status: STATUS.invalidInput,
      code: CODES.invalidInput
    })
    expect(handlers.cacheClear(undefined)).toMatchObject({ ok: true, scope: 'all', cleared: 0 })
    expect(logs.join('\n')).not.toContain('CLOTH-OK')
    expect(logs.join('\n')).not.toContain('abcd')
  })
})
