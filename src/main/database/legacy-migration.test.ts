import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { rigNativePath } from '../../../tests/mocks/ci-linux-fs'

let mockUserData = ''

vi.mock('electron', () => ({
  app: { getPath: () => mockUserData }
}))

vi.mock('../i18n', () => ({ t: (key: string) => key }))
vi.mock('../utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

import { runLegacyMigrationIfPending } from './legacy-migration'

let tmpRoot = ''
let oldDb: Database.Database
let newDb: Database.Database

function createSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE categories (
      id INTEGER PRIMARY KEY, name TEXT, icon TEXT, color TEXT, sort_order INTEGER,
      parent_id INTEGER, is_system INTEGER, created_at TEXT
    );
    CREATE TABLE media_files (
      id INTEGER PRIMARY KEY, file_path TEXT, original_id INTEGER, category_id INTEGER,
      notes TEXT, created_at TEXT, modified_at TEXT
    );
    CREATE TABLE edit_history (
      id INTEGER PRIMARY KEY, media_id INTEGER, created_at TEXT, notes TEXT
    );
    CREATE TABLE operation_history (
      id INTEGER PRIMARY KEY, media_id INTEGER, created_at TEXT, action TEXT
    );
    CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE import_roots (root_path TEXT PRIMARY KEY);
    CREATE TABLE filter_presets (name TEXT PRIMARY KEY);
    CREATE TABLE character_profiles (uid TEXT PRIMARY KEY);
    CREATE TABLE watermark_templates (name TEXT PRIMARY KEY);
    CREATE TABLE pending_renames (old_path TEXT PRIMARY KEY);
    CREATE TABLE scan_history (start_time TEXT PRIMARY KEY);
    CREATE TABLE media_fts (media_fts TEXT);
  `)
}

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-legacy-migration-'))
  mockUserData = rigNativePath(path.join(tmpRoot, 'userData'))
  const legacyDir = path.join(mockUserData, 'legacy')
  const databaseDir = path.join(mockUserData, 'database')
  fs.mkdirSync(legacyDir, { recursive: true })
  fs.mkdirSync(databaseDir, { recursive: true })
  fs.writeFileSync(path.join(mockUserData, 'legacy-migration-pending.json'), '{}')
  oldDb = new Database(rigNativePath(path.join(legacyDir, 'wxnn_photo_manager.db')))
  newDb = new Database(rigNativePath(path.join(databaseDir, 'meow_star_map.db')))
  createSchema(oldDb)
  createSchema(newDb)
})

afterEach(() => {
  // beforeEach 里 new Database 抛错（如原生模块 ABI 不匹配）时两个句柄为 undefined，
  // 直接 close() 会二次抛 TypeError 把真实原因挤出报告，故按可选链收尾。
  oldDb?.close()
  newDb?.close()
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

describe('legacy migration relational integrity', () => {
  it('父分类晚于子分类导入时仍重映射 parent_id', () => {
    oldDb
      .prepare(
        'INSERT INTO categories (id, name, sort_order, parent_id, is_system) VALUES (?, ?, ?, ?, ?)'
      )
      .run(10, 'child', 0, 20, 0)
    oldDb
      .prepare(
        'INSERT INTO categories (id, name, sort_order, parent_id, is_system) VALUES (?, ?, ?, ?, ?)'
      )
      .run(20, 'parent', 1, null, 0)

    const result = runLegacyMigrationIfPending()

    expect(result?.errors).toEqual([])
    const parent = newDb.prepare("SELECT id FROM categories WHERE name = 'parent'").get() as {
      id: number
    }
    const child = newDb.prepare("SELECT parent_id FROM categories WHERE name = 'child'").get() as {
      parent_id: number
    }
    expect(child.parent_id).toBe(parent.id)
  })

  it('重复媒体 original_id 在导入与合并两路都指向新媒体 id', () => {
    newDb.prepare('INSERT INTO media_files (id, file_path) VALUES (?, ?)').run(100, 'existing.jpg')
    oldDb.prepare('INSERT INTO media_files (id, file_path) VALUES (?, ?)').run(1, 'parent.jpg')
    oldDb
      .prepare('INSERT INTO media_files (id, file_path, original_id) VALUES (?, ?, ?)')
      .run(2, 'duplicate.jpg', 1)

    const result = runLegacyMigrationIfPending()

    expect(result?.errors).toEqual([])
    const parent = newDb
      .prepare("SELECT id FROM media_files WHERE file_path = 'parent.jpg'")
      .get() as {
      id: number
    }
    const duplicate = newDb
      .prepare("SELECT original_id FROM media_files WHERE file_path = 'duplicate.jpg'")
      .get() as { original_id: number }
    expect(parent.id).not.toBe(1)
    expect(duplicate.original_id).toBe(parent.id)
  })

  it('合并到新库已有分类时不改写其既有父级', () => {
    newDb
      .prepare(
        'INSERT INTO categories (id, name, sort_order, parent_id, is_system) VALUES (?, ?, ?, ?, ?)'
      )
      .run(100, 'new-parent', 0, null, 0)
    newDb
      .prepare(
        'INSERT INTO categories (id, name, sort_order, parent_id, is_system) VALUES (?, ?, ?, ?, ?)'
      )
      .run(200, 'shared-child', 1, 100, 0)
    oldDb
      .prepare(
        'INSERT INTO categories (id, name, sort_order, parent_id, is_system) VALUES (?, ?, ?, ?, ?)'
      )
      .run(10, 'old-parent', 0, null, 0)
    oldDb
      .prepare(
        'INSERT INTO categories (id, name, sort_order, parent_id, is_system) VALUES (?, ?, ?, ?, ?)'
      )
      .run(20, 'shared-child', 1, 10, 0)

    const result = runLegacyMigrationIfPending()

    expect(result?.errors).toEqual([])
    const child = newDb
      .prepare("SELECT parent_id FROM categories WHERE name = 'shared-child'")
      .get() as {
      parent_id: number
    }
    expect(child.parent_id).toBe(100)
  })

  it('合并到新库已有媒体时不改写其既有 original_id', () => {
    newDb
      .prepare('INSERT INTO media_files (id, file_path, original_id) VALUES (?, ?, ?)')
      .run(100, 'duplicate.jpg', 100)
    oldDb.prepare('INSERT INTO media_files (id, file_path) VALUES (?, ?)').run(1, 'parent.jpg')
    oldDb
      .prepare('INSERT INTO media_files (id, file_path, original_id) VALUES (?, ?, ?)')
      .run(2, 'duplicate.jpg', 1)

    const result = runLegacyMigrationIfPending()

    expect(result?.errors).toEqual([])
    const duplicate = newDb
      .prepare("SELECT original_id FROM media_files WHERE file_path = 'duplicate.jpg'")
      .get() as { original_id: number }
    expect(duplicate.original_id).toBe(100)
  })

  it('重试迁移补全已有分类的空 parent_id', () => {
    newDb.prepare('INSERT INTO categories (id, name) VALUES (?, ?)').run(100, 'parent')
    newDb
      .prepare('INSERT INTO categories (id, name, parent_id) VALUES (?, ?, ?)')
      .run(200, 'child', null)
    oldDb
      .prepare('INSERT INTO categories (id, name, parent_id) VALUES (?, ?, ?)')
      .run(10, 'parent', null)
    oldDb
      .prepare('INSERT INTO categories (id, name, parent_id) VALUES (?, ?, ?)')
      .run(20, 'child', 10)

    const result = runLegacyMigrationIfPending()

    expect(result?.errors).toEqual([])
    expect(newDb.prepare("SELECT parent_id FROM categories WHERE name = 'child'").get()).toEqual({
      parent_id: 100
    })
  })

  it('重试迁移补全已有媒体的空 original_id', () => {
    newDb.prepare('INSERT INTO media_files (id, file_path) VALUES (?, ?)').run(100, 'parent.jpg')
    newDb
      .prepare('INSERT INTO media_files (id, file_path, original_id) VALUES (?, ?, ?)')
      .run(200, 'duplicate.jpg', null)
    oldDb.prepare('INSERT INTO media_files (id, file_path) VALUES (?, ?)').run(1, 'parent.jpg')
    oldDb
      .prepare('INSERT INTO media_files (id, file_path, original_id) VALUES (?, ?, ?)')
      .run(2, 'duplicate.jpg', 1)

    const result = runLegacyMigrationIfPending()

    expect(result?.errors).toEqual([])
    expect(
      newDb.prepare("SELECT original_id FROM media_files WHERE file_path = 'duplicate.jpg'").get()
    ).toEqual({
      original_id: 100
    })
  })

  it('同一秒的 edit_history 按完整行区分，不误去重', () => {
    oldDb.prepare('INSERT INTO media_files (id, file_path) VALUES (?, ?)').run(1, 'parent.jpg')
    oldDb
      .prepare('INSERT INTO edit_history (media_id, created_at, notes) VALUES (?, ?, ?)')
      .run(1, '2026-11-27T10:00:00Z', 'first')
    oldDb
      .prepare('INSERT INTO edit_history (media_id, created_at, notes) VALUES (?, ?, ?)')
      .run(1, '2026-11-27T10:00:00Z', 'second')

    const result = runLegacyMigrationIfPending()

    expect(result?.errors).toEqual([])
    expect(newDb.prepare('SELECT COUNT(*) AS count FROM edit_history').get()).toEqual({ count: 2 })
  })

  it('operation_history 保留 NULL media_id 并重映射非 NULL 外键', () => {
    newDb.prepare('INSERT INTO media_files (id, file_path) VALUES (?, ?)').run(100, 'existing.jpg')
    oldDb.prepare('INSERT INTO media_files (id, file_path) VALUES (?, ?)').run(1, 'parent.jpg')
    oldDb
      .prepare('INSERT INTO operation_history (media_id, created_at, action) VALUES (?, ?, ?)')
      .run(null, '2026-11-27T10:00:00Z', 'global')
    oldDb
      .prepare('INSERT INTO operation_history (media_id, created_at, action) VALUES (?, ?, ?)')
      .run(1, '2026-11-27T10:00:01Z', 'edit')

    const result = runLegacyMigrationIfPending()

    expect(result?.errors).toEqual([])
    const parent = newDb
      .prepare("SELECT id FROM media_files WHERE file_path = 'parent.jpg'")
      .get() as {
      id: number
    }
    const rows = newDb
      .prepare('SELECT media_id, action FROM operation_history ORDER BY id')
      .all() as Array<{ media_id: number | null; action: string }>
    expect(rows).toEqual([
      { media_id: null, action: 'global' },
      { media_id: parent.id, action: 'edit' }
    ])
  })
})
