import { createRequire } from 'node:module'
import type DatabaseType from 'better-sqlite3'
import { applyPragmas } from '../sqlite'
import type {
  DbMediaUpsertRow,
  DbRunSummary,
  DbStatement,
  DbWorkerCommand,
  DbWorkerEvent
} from './protocol'

const requireModule = createRequire(__filename)

let DatabaseImpl: typeof import('better-sqlite3') | null = null
let db: DatabaseType.Database | null = null
let currentDbPath = ''
let upsertStmt: DatabaseType.Statement | null = null

// 重扫复位：命中游戏目录树且非用户主动软删除，才把软删记录带回图库
const RESCAN_RESTORE_PREDICATE =
  "(LOWER(REPLACE(file_path, '\\', '/')) LIKE '%/gameplayphotos/%' OR LOWER(REPLACE(file_path, '\\', '/')) LIKE '%/x6game/%') AND COALESCE(delete_origin, '') <> 'user'"

const UPSERT_MEDIA_SQL = `
  INSERT INTO media_files
  (file_path, file_name, file_type, file_ext, file_size, width, height, duration, created_at, modified_at, source_path, indexed_at, tags, category_id, rating, is_favorite, notes, scene_category, scene_time, outfit, account_uid, album_type, album_key, media_source, thumbnail)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', NULL, 0, 0, '', ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(file_path) DO UPDATE SET
    file_name = excluded.file_name,
    file_type = excluded.file_type,
    file_ext = excluded.file_ext,
    file_size = excluded.file_size,
    created_at = excluded.created_at,
    modified_at = excluded.modified_at,
    source_path = excluded.source_path,
    indexed_at = excluded.indexed_at,
    scene_category = excluded.scene_category,
    account_uid = excluded.account_uid,
    album_type = excluded.album_type,
    album_key = excluded.album_key,
    media_source = excluded.media_source,
    thumbnail = COALESCE(excluded.thumbnail, media_files.thumbnail),
    missing_count = 0,
    is_missing = 0,
    is_deleted = CASE WHEN ${RESCAN_RESTORE_PREDICATE} THEN 0 ELSE is_deleted END,
    deleted_at = CASE WHEN ${RESCAN_RESTORE_PREDICATE} THEN NULL ELSE deleted_at END
  -- width/height/duration/editor_metadata 不在更新列：扫描不产出这些分析字段，
  -- 覆盖会把旧版或其他分析流程写入的元数据清空
`

function getDatabaseImpl(): typeof import('better-sqlite3') {
  if (!DatabaseImpl) {
    const mod = requireModule('better-sqlite3') as
      | typeof import('better-sqlite3')
      | { default: typeof import('better-sqlite3') }
    DatabaseImpl = (typeof mod === 'function' ? mod : mod.default) as typeof import('better-sqlite3')
  }
  return DatabaseImpl
}

function post(event: DbWorkerEvent): void {
  try {
    process.parentPort?.postMessage(event)
  } catch {
    // 父进程已退出时丢弃
  }
}

function open(dbPath: string): DatabaseType.Database {
  if (db && currentDbPath === dbPath) return db
  db?.close()
  const Ctor = getDatabaseImpl()
  db = new Ctor(dbPath)
  applyPragmas(db as unknown as Parameters<typeof applyPragmas>[0])
  currentDbPath = dbPath
  return db
}

function runStatement(statement: DbStatement): DbRunSummary {
  if (!db) throw new Error('数据库尚未打开')
  const result = db.prepare(statement.sql).run(...statement.params)
  return { changes: result.changes, lastInsertRowid: Number(result.lastInsertRowid) }
}

function runMediaUpsert(rows: DbMediaUpsertRow[]): DbRunSummary {
  if (!db) throw new Error('数据库尚未打开')
  if (!upsertStmt) upsertStmt = db.prepare(UPSERT_MEDIA_SQL)
  const statement = upsertStmt
  const apply = db.transaction((batch: DbMediaUpsertRow[]) => {
    for (const row of batch) {
      statement.run(
        row.filePath,
        row.fileName,
        row.fileType,
        row.fileExt,
        row.fileSize,
        row.width,
        row.height,
        row.duration,
        row.createdAt,
        row.modifiedAt,
        row.sourcePath,
        row.indexedAt,
        row.sceneCategory,
        row.sceneTime,
        row.outfit,
        row.accountUid,
        row.albumType,
        row.albumKey,
        row.mediaSource,
        row.thumbnail
      )
    }
  })
  apply(rows)
  return { changes: rows.length, lastInsertRowid: 0 }
}

function handle(command: DbWorkerCommand): void {
  if (command.type === 'dispose') {
    try {
      db?.pragma('wal_checkpoint(PASSIVE)')
      db?.close()
    } catch {
      // 关闭失败不影响退出
    }
    db = null
    post({ type: 'disposed' })
    process.exit(0)
  }

  try {
    open(command.dbPath)
    if (command.type === 'execute') {
      const result = runStatement({ sql: command.sql, params: command.params })
      post({ type: 'result', id: command.id, ...result })
      return
    }
    if (command.type === 'upsert-media') {
      const result = runMediaUpsert(command.rows)
      post({ type: 'result', id: command.id, ...result })
      return
    }
    if (!db) throw new Error('数据库尚未打开')
    db.exec('BEGIN')
    try {
      const results = command.statements.map(runStatement)
      db.exec('COMMIT')
      post({ type: 'results', id: command.id, results })
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  } catch (error) {
    post({
      type: 'error',
      id: command.id,
      message: error instanceof Error ? error.message : String(error)
    })
  }
}

process.parentPort?.on('message', (event: { data: unknown }) => {
  handle(event.data as DbWorkerCommand)
})

process.on('exit', () => {
  try {
    db?.close()
  } catch {
    // 退出兜底
  }
})
