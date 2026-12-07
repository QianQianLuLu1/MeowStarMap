import { afterEach, describe, expect, it } from 'vitest'
import { createNodeSqlite } from './__tests__/node-sqlite-adapter'
import { runMigrations } from './migrations'
import type { SqliteDatabase } from './sqlite'

let db: (SqliteDatabase & { raw: ReturnType<typeof createNodeSqlite>['raw'] }) | null = null

function setup(): SqliteDatabase {
  db = createNodeSqlite()
  runMigrations(db)
  return db
}

afterEach(() => {
  db?.close()
  db = null
})

function insertLegacyRow(
  conn: SqliteDatabase,
  filePath: string,
  albumType: string,
  overrides: Record<string, unknown> = {}
): void {
  const columns = {
    file_path: filePath,
    file_name: filePath.split('/').at(-1) ?? filePath,
    file_type: 'image',
    file_ext: '.jpg',
    file_size: 1024,
    created_at: '2026-01-01 00:00:00',
    modified_at: '2026-01-01 00:00:00',
    source_path: '/src',
    indexed_at: '2026-01-01 00:00:00',
    album_type: albumType,
    ...overrides
  }
  const keys = Object.keys(columns)
  conn
    .prepare(
      `INSERT INTO media_files(${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`
    )
    .run(...Object.values(columns))
}

describe('runMigrations', () => {
  it('空库创建全部核心表且可重复执行', () => {
    const conn = setup()
    runMigrations(conn)
    const tables = conn
      .prepare<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((row) => row.name)
    expect(tables).toEqual(
      expect.arrayContaining([
        'media_files',
        'categories',
        'import_roots',
        'app_settings',
        'scan_history',
        'schema_migrations'
      ])
    )
  })

  it('旧版中文 album_type 回填为稳定键', () => {
    const conn = setup()
    insertLegacyRow(conn, '/a/Screenshot/1.jpg', '游戏截图')
    insertLegacyRow(conn, '/a/TravelJournal/2.jpg', 'TravelJournal')
    insertLegacyRow(conn, '/a/X/3.jpg', '其他')
    // 旧版应用后续写入的新行 album_key 为空，下一次启动应回填
    insertLegacyRow(conn, '/a/4.jpg', '高质量照片', { album_key: '' })

    runMigrations(conn)

    const rows = conn
      .prepare<{ file_path: string; album_key: string }>(
        'SELECT file_path, album_key FROM media_files ORDER BY file_path'
      )
      .all()
    expect(rows).toEqual([
      { file_path: '/a/4.jpg', album_key: 'nikkiphotos_highquality' },
      { file_path: '/a/Screenshot/1.jpg', album_key: 'screenshot' },
      { file_path: '/a/TravelJournal/2.jpg', album_key: 'custom:TravelJournal' },
      { file_path: '/a/X/3.jpg', album_key: 'unknown' }
    ])
  })

  it('旧版 operation_history 补齐 kind/undone 并只迁移 rename/move', () => {
    const conn = createNodeSqlite()
    db = conn
    conn.exec(`
      CREATE TABLE operation_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        operation_type TEXT NOT NULL,
        media_id INTEGER,
        payload TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      INSERT INTO operation_history(operation_type, payload, created_at)
        VALUES ('rename', '{"from":"a","to":"b"}', '2026-01-01');
      INSERT INTO operation_history(operation_type, payload, created_at)
        VALUES ('rating_update', '{}', '2026-01-01');
    `)
    runMigrations(conn)
    const columns = conn
      .prepare<{ name: string }>('PRAGMA table_info(operation_history)')
      .all()
      .map((row) => row.name)
    expect(columns).toEqual(expect.arrayContaining(['kind', 'undone']))
    const rows = conn
      .prepare<{ kind: string | null; undone: number }>(
        'SELECT kind, undone FROM operation_history ORDER BY id'
      )
      .all()
    expect(rows).toEqual([
      { kind: 'rename', undone: 0 },
      { kind: null, undone: 0 }
    ])
  })

  it('旧库缺失的新增列会被补齐且不覆盖旧列', () => {
    const conn = createNodeSqlite()
    db = conn
    conn.exec(`
      CREATE TABLE media_files (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        file_path TEXT NOT NULL UNIQUE,
        file_name TEXT NOT NULL,
        file_type TEXT NOT NULL,
        file_ext TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        width INTEGER,
        height INTEGER,
        duration REAL,
        created_at TEXT NOT NULL,
        modified_at TEXT NOT NULL,
        source_path TEXT NOT NULL,
        thumbnail TEXT,
        tags TEXT DEFAULT '[]',
        category_id INTEGER,
        rating INTEGER DEFAULT 0,
        is_favorite INTEGER DEFAULT 0,
        notes TEXT DEFAULT '',
        indexed_at TEXT NOT NULL
      );
    `)
    runMigrations(conn)
    const columns = conn
      .prepare<{ name: string }>('PRAGMA table_info(media_files)')
      .all()
      .map((row) => row.name)
    expect(columns).toEqual(
      expect.arrayContaining(['album_type', 'album_key', 'is_deleted', 'updated_at'])
    )
  })
})
