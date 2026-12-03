/** better-sqlite3 的最小结构接口：让仓储与迁移可在 node:sqlite 适配器上测试 */
export interface SqliteRunResult {
  changes: number
  lastInsertRowid: number
}

export interface SqliteStatement<Row = unknown> {
  all(...params: unknown[]): Row[]
  get(...params: unknown[]): Row | undefined
  run(...params: unknown[]): SqliteRunResult
}

export interface SqliteDatabase {
  exec(sql: string): void
  prepare<Row = unknown>(sql: string): SqliteStatement<Row>
  pragma(source: string): unknown
  close(): void
}

/** 生产连接固定使用的 PRAGMA（worker 打开同一文件时保持并发安全） */
export const DATABASE_PRAGMAS = [
  'journal_mode = WAL',
  'foreign_keys = ON',
  'synchronous = NORMAL',
  'cache_size = -20000',
  'temp_store = MEMORY',
  'mmap_size = 268435456',
  'wal_autocheckpoint = 1000',
  'busy_timeout = 5000',
  'auto_vacuum = INCREMENTAL'
] as const

export function applyPragmas(db: SqliteDatabase): void {
  for (const pragma of DATABASE_PRAGMAS) db.pragma(pragma)
}
