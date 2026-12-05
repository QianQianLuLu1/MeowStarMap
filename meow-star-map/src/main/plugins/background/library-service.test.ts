import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createNodeSqlite } from '../../database/__tests__/node-sqlite-adapter'
import { runMigrations } from '../../database/migrations'
import type { SqliteDatabase } from '../../database/sqlite'
import { PluginLibraryService } from './library-service'

let db: SqliteDatabase
let library: PluginLibraryService

interface InsertOptions {
  path: string
  modifiedAt: string
  updatedAt?: string | null
  deleted?: boolean
  tags?: string
  editorMetadata?: string | null
}

function insert(options: InsertOptions): number {
  const result = db
    .prepare(
      `INSERT INTO media_files
        (file_path, file_name, file_type, file_ext, file_size, created_at, modified_at,
         updated_at, source_path, indexed_at, is_deleted, deleted_at, tags, editor_metadata)
       VALUES (?, ?, 'image', '.jpg', 100, ?, ?, ?, '/src', ?, ?, ?, ?, ?)`
    )
    .run(
      options.path,
      options.path.split('/').pop() ?? options.path,
      options.modifiedAt,
      options.modifiedAt,
      options.updatedAt ?? null,
      options.modifiedAt,
      options.deleted ? 1 : 0,
      options.deleted ? '2026-02-01T00:00:00.000Z' : null,
      options.tags ?? '[]',
      options.editorMetadata ?? null
    )
  return Number(result.lastInsertRowid)
}

beforeEach(() => {
  db = createNodeSqlite()
  runMigrations(db)
  library = new PluginLibraryService(db)
})

afterEach(() => {
  db.close()
})

describe('PluginLibraryService', () => {
  it('按有效更新时间分页，游标可继续拉取', () => {
    insert({ path: '/a.jpg', modifiedAt: '2026-01-01T00:00:00.000Z' })
    insert({
      path: '/b.jpg',
      modifiedAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-03T00:00:00.000Z'
    })
    insert({ path: '/c.jpg', modifiedAt: '2026-01-02T00:00:00.000Z' })

    const first = library.list({ limit: 1 })
    expect(first.items.map((item) => item.fileName)).toEqual(['a.jpg'])
    expect(first.nextCursor).toEqual({ updatedAt: '2026-01-01T00:00:00.000Z', id: 1 })

    const second = library.list({ limit: 1, cursor: first.nextCursor ?? undefined })
    expect(second.items.map((item) => item.fileName)).toEqual(['c.jpg'])
    expect(second.nextCursor).toEqual({ updatedAt: '2026-01-02T00:00:00.000Z', id: 3 })

    const third = library.list({ limit: 1, cursor: second.nextCursor ?? undefined })
    expect(third.items.map((item) => item.fileName)).toEqual(['b.jpg'])
    expect(third.nextCursor).toBeNull()
  })

  it('同一更新时间按 id 稳定排序，默认排除回收站', () => {
    const at = '2026-01-05T00:00:00.000Z'
    insert({ path: '/x.jpg', modifiedAt: at })
    insert({ path: '/y.jpg', modifiedAt: at })
    insert({ path: '/z.jpg', modifiedAt: at, deleted: true })

    const visible = library.list()
    expect(visible.items.map((item) => item.id)).toEqual([1, 2])
    expect(visible.nextCursor).toBeNull()

    const all = library.list({ includeDeleted: true })
    expect(all.items.map((item) => item.id)).toEqual([1, 2, 3])
    expect(all.items[2]?.deleted).toBe(true)
    expect(library.count()).toEqual({ total: 3, deleted: 1 })
  })

  it('读取单条并解析标签元数据', () => {
    const id = insert({
      path: '/detail.jpg',
      modifiedAt: '2026-01-06T00:00:00.000Z',
      tags: '["风景","夜景"]',
      editorMetadata: '{"camera":{"focalLength":50}}'
    })
    expect(library.get(id)).toMatchObject({
      id,
      filePath: '/detail.jpg',
      tags: ['风景', '夜景'],
      editorMetadata: '{"camera":{"focalLength":50}}',
      favorite: false,
      deleted: false
    })
    expect(library.get(999)).toBeNull()
    expect(library.get(-1)).toBeNull()
  })
})
