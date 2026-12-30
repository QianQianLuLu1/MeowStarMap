import { albumKeyFromLegacyLabel } from '../../shared/media/album-types'
import { DatabaseError } from './errors'
import type { SqliteDatabase } from './sqlite'

/**
 * 加法式迁移：表/列只增不删，旧版应用仍能打开同一数据库。
 * media_files.album_key 为新增稳定键列，旧列 album_type 保持原样。
 */
const CREATE_TABLES = `
  CREATE TABLE IF NOT EXISTS media_files (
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
    indexed_at TEXT NOT NULL,
    scene_category TEXT,
    scene_time TEXT DEFAULT 'unknown',
    outfit TEXT DEFAULT '',
    account_uid TEXT NOT NULL DEFAULT 'default',
    album_type TEXT NOT NULL DEFAULT '其他',
    media_source TEXT NOT NULL DEFAULT 'game',
    is_missing INTEGER NOT NULL DEFAULT 0,
    missing_count INTEGER NOT NULL DEFAULT 0,
    phash TEXT,
    phash_mtime INTEGER,
    phash_file_size INTEGER,
    is_duplicate INTEGER NOT NULL DEFAULT 0,
    original_id INTEGER,
    is_corrupted INTEGER NOT NULL DEFAULT 0,
    corrupted_count INTEGER NOT NULL DEFAULT 0,
    corrupted_reason TEXT,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    deleted_at TEXT,
    delete_origin TEXT,
    updated_at TEXT,
    sha256 TEXT,
    editor_metadata TEXT,
    album_key TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    icon TEXT,
    color TEXT,
    sort_order INTEGER DEFAULT 0,
    parent_id INTEGER,
    is_system INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_categories_parent_id ON categories(parent_id);

  CREATE TABLE IF NOT EXISTS scan_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    scan_type TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT,
    files_found INTEGER DEFAULT 0,
    files_new INTEGER DEFAULT 0,
    status TEXT DEFAULT 'running'
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  -- 旧版 UI 的收藏走 media_files.is_favorite；此表仅为旧版应用兼容保留，新客户端不读写
  CREATE TABLE IF NOT EXISTS favorites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    media_id INTEGER NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS import_roots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    root_path TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    disabled INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS profiles (
    uid TEXT PRIMARY KEY,
    nickname TEXT NOT NULL DEFAULT '',
    level INTEGER,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS operation_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    undone INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    version INTEGER,
    applied_at TEXT NOT NULL
  );
`

/** 旧库可能停留在早期版本：逐列补齐，已存在时忽略 duplicate column 错误 */
const MEDIA_FILE_COLUMNS = [
  'scene_category TEXT',
  "scene_time TEXT DEFAULT 'unknown'",
  "outfit TEXT DEFAULT ''",
  "account_uid TEXT NOT NULL DEFAULT 'default'",
  "album_type TEXT NOT NULL DEFAULT '其他'",
  "media_source TEXT NOT NULL DEFAULT 'game'",
  'is_missing INTEGER NOT NULL DEFAULT 0',
  'missing_count INTEGER NOT NULL DEFAULT 0',
  'phash TEXT',
  'phash_mtime INTEGER',
  'phash_file_size INTEGER',
  'is_duplicate INTEGER NOT NULL DEFAULT 0',
  'original_id INTEGER',
  'is_corrupted INTEGER NOT NULL DEFAULT 0',
  'corrupted_count INTEGER NOT NULL DEFAULT 0',
  'corrupted_reason TEXT',
  'is_deleted INTEGER NOT NULL DEFAULT 0',
  'deleted_at TEXT',
  'delete_origin TEXT',
  'updated_at TEXT',
  'sha256 TEXT',
  'editor_metadata TEXT',
  "album_key TEXT NOT NULL DEFAULT ''"
] as const

const INDEXES = [
  'CREATE INDEX IF NOT EXISTS idx_media_files_type ON media_files(file_type)',
  'CREATE INDEX IF NOT EXISTS idx_media_files_category ON media_files(category_id)',
  'CREATE INDEX IF NOT EXISTS idx_media_files_favorite ON media_files(is_favorite)',
  'CREATE INDEX IF NOT EXISTS idx_media_files_modified ON media_files(modified_at)',
  'CREATE INDEX IF NOT EXISTS idx_media_files_is_deleted ON media_files(is_deleted)',
  'CREATE INDEX IF NOT EXISTS idx_media_files_account_uid ON media_files(account_uid)',
  'CREATE INDEX IF NOT EXISTS idx_media_files_album_type ON media_files(album_type)',
  'CREATE INDEX IF NOT EXISTS idx_media_files_album_key ON media_files(album_key)',
  'CREATE INDEX IF NOT EXISTS idx_media_files_media_source ON media_files(media_source)',
  'CREATE INDEX IF NOT EXISTS idx_media_files_sha256 ON media_files(sha256)',
  'CREATE INDEX IF NOT EXISTS idx_media_files_is_duplicate ON media_files(is_duplicate)',
  'CREATE INDEX IF NOT EXISTS idx_media_files_is_corrupted ON media_files(is_corrupted)',
  'CREATE INDEX IF NOT EXISTS idx_media_files_default_view ON media_files(is_deleted, account_uid, album_type)',
  'CREATE INDEX IF NOT EXISTS idx_media_files_default_view_v2 ON media_files(is_deleted, account_uid, album_key)',
  'CREATE INDEX IF NOT EXISTS idx_media_files_deleted_dup_type ON media_files(is_deleted, is_duplicate, file_type)'
] as const

function ensureColumn(db: SqliteDatabase, table: string, definition: string): void {
  const column = definition.trim().split(/\s+/)[0]
  if (!column) throw new DatabaseError('migration', `非法列定义：${definition}`)
  try {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`)
  } catch (error) {
    // SQLite 对已存在列返回 duplicate column name；其它错误必须暴露
    if (!(error instanceof Error) || !/duplicate column name/i.test(error.message)) throw error
  }
}

/** 旧版 album_type 存的是中文展示文案，按稳定键映射回填；未收录目录名归入 custom:<原名> */
function migrateOperationHistory(db: SqliteDatabase): void {
  ensureColumn(db, 'operation_history', 'kind TEXT')
  ensureColumn(db, 'operation_history', 'payload TEXT')
  ensureColumn(db, 'operation_history', 'created_at TEXT')
  ensureColumn(db, 'operation_history', 'undone INTEGER NOT NULL DEFAULT 0')
  try {
    // 旧版 operation_type 只有 rename/move 能映射到新页面；其它旧记录保持 kind=NULL 并被查询过滤
    db.exec(
      "UPDATE operation_history SET kind = operation_type WHERE kind IS NULL AND operation_type IN ('rename', 'move')"
    )
  } catch {
    // 新库没有 operation_type 列，忽略
  }
}

function backfillAlbumKeys(db: SqliteDatabase): void {
  const labels = db
    .prepare<{ album_type: string }>(
      "SELECT DISTINCT album_type FROM media_files WHERE album_key = '' AND album_type IS NOT NULL"
    )
    .all()
  const updateByLabel = db.prepare(
    "UPDATE media_files SET album_key = ? WHERE album_key = '' AND album_type = ?"
  )
  for (const { album_type } of labels) {
    const key = albumKeyFromLegacyLabel(album_type)
    updateByLabel.run(key, album_type)
  }
  db.prepare("UPDATE media_files SET album_key = 'unknown' WHERE album_key = ''").run()
}

export function runMigrations(db: SqliteDatabase): void {
  db.exec('BEGIN')
  try {
    db.exec(CREATE_TABLES)
    for (const column of MEDIA_FILE_COLUMNS) ensureColumn(db, 'media_files', column)
    ensureColumn(db, 'profiles', 'level INTEGER')
    migrateOperationHistory(db)
    ensureColumn(db, 'schema_migrations', 'version INTEGER')
    for (const sql of INDEXES) db.exec(sql)
    backfillAlbumKeys(db)
    db.prepare(
      "INSERT OR IGNORE INTO schema_migrations(name, version, applied_at) VALUES ('v2_album_key', 1, datetime('now'))"
    ).run()
    db.exec('COMMIT')
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // 回滚失败时保留原始错误
    }
    throw new DatabaseError('migration', '数据库迁移失败', { cause: error })
  }
}

export const __test__ = { ensureColumn, backfillAlbumKeys }
