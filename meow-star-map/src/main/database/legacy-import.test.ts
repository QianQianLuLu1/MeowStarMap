import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { albumKeyFromLegacyLabel } from '../../shared/media/album-types'
import { createNodeSqlite } from './__tests__/node-sqlite-adapter'
import { importLegacyDatabase } from './legacy-import'
import { runMigrations } from './migrations'
import type { SqliteDatabase } from './sqlite'

let dir: string
let target: SqliteDatabase

function createLegacyDb(schema: string, seed: (db: DatabaseSync) => void): string {
  const file = path.join(dir, `legacy-${Math.random().toString(36).slice(2)}.db`)
  const legacy = new DatabaseSync(file)
  legacy.exec(schema)
  seed(legacy)
  legacy.close()
  return file
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-legacy-'))
  target = createNodeSqlite()
  runMigrations(target)
})

afterEach(() => {
  target.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('importLegacyDatabase', () => {
  it('旧库可用列直接沿用：分类按名映射父子关系，媒体补齐 album_key 与时间口径', () => {
    const legacyPath = createLegacyDb(
      `
      CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL, parent_id INTEGER, sort_order INTEGER);
      CREATE TABLE media_files (
        id INTEGER PRIMARY KEY, file_path TEXT NOT NULL, file_name TEXT, file_type TEXT, file_ext TEXT,
        file_size INTEGER, created_at TEXT, modified_at TEXT, source_path TEXT, indexed_at TEXT,
        account_uid TEXT, album_type TEXT, category_id INTEGER, is_favorite INTEGER, rating INTEGER,
        is_deleted INTEGER, deleted_at TEXT
      );
      CREATE TABLE import_roots (id INTEGER PRIMARY KEY, root_path TEXT);
      CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT);
      `,
      (db) => {
        db.exec(`
          INSERT INTO categories (id, name, parent_id, sort_order) VALUES (1, '角色', NULL, 2);
          INSERT INTO categories (id, name, parent_id, sort_order) VALUES (2, '子类', 1, 1);
          INSERT INTO media_files
            (id, file_path, file_name, file_type, file_ext, file_size, created_at, modified_at,
             source_path, indexed_at, account_uid, album_type, category_id, is_favorite, rating,
             is_deleted, deleted_at)
          VALUES (7, 'D:/Photos/a.jpg', 'a.jpg', 'image', '.jpg', 1024, '2026-01-01 00:00:00',
                  '2026-01-01 00:00:00', 'D:/Photos', '2026-01-01 00:00:00', '10086', '游戏截图', 2, 1, 4,
                  1, '2026-02-01 08:30:00');
          INSERT INTO import_roots (id, root_path) VALUES (1, 'D:/Inbox');
          INSERT INTO app_settings (key, value) VALUES ('some.key', '"v"');
        `)
      }
    )

    const report = importLegacyDatabase(target, legacyPath)

    expect(report.tables['categories']?.imported).toBe(2)
    const categories = target
      .prepare<{ id: number; name: string; parent_id: number | null }>(
        'SELECT id, name, parent_id FROM categories ORDER BY id'
      )
      .all()
    const parent = categories.find((row) => row.name === '角色')
    const child = categories.find((row) => row.name === '子类')
    expect(parent).toBeDefined()
    expect(child?.parent_id).toBe(parent?.id)

    const media = target
      .prepare<{
        album_key: string
        category_id: number
        is_favorite: number
        rating: number
        created_at: string
        deleted_at: string
        delete_origin: string | null
      }>('SELECT album_key, category_id, is_favorite, rating, created_at, deleted_at, delete_origin FROM media_files')
      .get()
    expect(media?.album_key).toBe(albumKeyFromLegacyLabel('游戏截图'))
    expect(media?.category_id).toBe(child?.id)
    expect(media?.is_favorite).toBe(1)
    expect(media?.rating).toBe(4)
    expect(media?.created_at).toBe('2026-01-01T00:00:00Z')
    expect(media?.deleted_at).toBe('2026-02-01T08:30:00Z')
    expect(media?.delete_origin).toBe('user')

    expect(target.prepare('SELECT COUNT(*) AS c FROM import_roots').get()).toMatchObject({ c: 1 })
    expect(target.prepare('SELECT COUNT(*) AS c FROM app_settings').get()).toMatchObject({ c: 1 })

    // 二次合并幂等
    const again = importLegacyDatabase(target, legacyPath)
    expect(again.totals.imported).toBe(0)
    expect(target.prepare('SELECT COUNT(*) AS c FROM media_files').get()).toMatchObject({ c: 1 })
  })

  it('旧结构缺列时按新结构转换：album_key 由默认相册推导、路径补齐文件名与时间', () => {
    const legacyPath = createLegacyDb(
      'CREATE TABLE media_files (id INTEGER PRIMARY KEY, file_path TEXT NOT NULL, file_size INTEGER);',
      (db) => {
        db.exec("INSERT INTO media_files (id, file_path, file_size) VALUES (1, 'D:\\\\Inbox\\\\a.jpg', 2048)")
      }
    )

    const report = importLegacyDatabase(target, legacyPath)
    expect(report.tables['media_files']?.imported).toBe(1)

    const media = target
      .prepare<{
        file_name: string
        file_ext: string
        file_type: string
        album_key: string
        created_at: string
      }>('SELECT file_name, file_ext, file_type, album_key, created_at FROM media_files')
      .get()
    expect(media?.file_name).toBe('a.jpg')
    expect(media?.file_ext).toBe('.jpg')
    expect(media?.file_type).toBe('image')
    expect(media?.album_key).toBe(albumKeyFromLegacyLabel('其他'))
    expect(media?.created_at).toBeTruthy()
  })

  it('旧库没有可识别表时安全返回空报告', () => {
    const legacyPath = createLegacyDb('CREATE TABLE unrelated (id INTEGER);', () => {})
    const report = importLegacyDatabase(target, legacyPath)
    expect(report.totals).toEqual({ imported: 0, merged: 0, skipped: 0, errors: 0 })
  })
})
