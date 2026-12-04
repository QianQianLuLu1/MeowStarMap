import path from 'node:path'
import { albumKeyFromLegacyLabel } from '../../shared/media/album-types'
import { toIso } from '../../shared/media/timestamp'
import type { SqliteDatabase } from './sqlite'

export interface LegacyTableCounts {
  imported: number
  merged: number
  skipped: number
  errors: number
}

export interface LegacyImportIssue {
  table: string
  key: string
  error: string
}

export interface LegacyImportReport {
  legacyDbPath: string
  tables: Record<string, LegacyTableCounts>
  issues: LegacyImportIssue[]
  totals: LegacyTableCounts
}

type LegacyRow = Record<string, unknown>

function emptyCounts(): LegacyTableCounts {
  return { imported: 0, merged: 0, skipped: 0, errors: 0 }
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function tableColumns(db: SqliteDatabase, schema: 'main' | 'legacy', table: string): Set<string> {
  const rows = db.prepare<{ name: string }>(`PRAGMA ${schema}.table_info("${table}")`).all()
  return new Set(rows.map((row) => row.name))
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * 把旧版 wxnn-photo-manager 的数据库合并进新库（ATTACH 单连接，避免第二连接锁）。
 *
 * 兼容口径：旧库列可用就沿用，缺列按新结构补齐（如 album_key 由 album_type 推导、
 * 缺失的时间列回退索引时间）；分类按名称映射 id 并重建父子关系；媒体按 file_path 去重。
 * 幂等：重复执行只会 skipped，不会产生重复记录。
 */
export function importLegacyDatabase(
  db: SqliteDatabase,
  legacyDbPath: string
): LegacyImportReport {
  const report: LegacyImportReport = {
    legacyDbPath,
    tables: {},
    issues: [],
    totals: emptyCounts()
  }
  const counter = (table: string): LegacyTableCounts => {
    report.tables[table] ??= emptyCounts()
    return report.tables[table]
  }
  const issue = (table: string, key: string, error: unknown): void => {
    counter(table).errors += 1
    report.issues.push({
      table,
      key,
      error: error instanceof Error ? error.message : String(error)
    })
  }

  db.exec(`ATTACH DATABASE ${sqlLiteral(legacyDbPath.replace(/\\/g, '/'))} AS legacy`)
  try {
    const tableExists = (name: string): boolean =>
      Boolean(
        db
          .prepare<{ name: string }>(
            "SELECT name FROM legacy.sqlite_master WHERE type='table' AND name=?"
          )
          .get(name)
      )

    const categoryMap = new Map<number, number>()
    if (tableExists('categories')) importCategories(db, categoryMap, counter, issue)
    if (tableExists('media_files')) importMedia(db, categoryMap, counter, issue)
    if (tableExists('import_roots')) importImportRoots(db, counter, issue)
    if (tableExists('app_settings')) importAppSettings(db, counter, issue)

    for (const counts of Object.values(report.tables)) {
      report.totals.imported += counts.imported
      report.totals.merged += counts.merged
      report.totals.skipped += counts.skipped
      report.totals.errors += counts.errors
    }
  } finally {
    db.exec('DETACH DATABASE legacy')
  }
  return report
}

function importCategories(
  db: SqliteDatabase,
  categoryMap: Map<number, number>,
  counter: (table: string) => LegacyTableCounts,
  issue: (table: string, key: string, error: unknown) => void
): void {
  const counts = counter('categories')
  const legacyCols = tableColumns(db, 'legacy', 'categories')
  const rows = db.prepare<LegacyRow>('SELECT * FROM legacy.categories').all()
  const now = new Date().toISOString()
  // 父级关系在全部插入后统一回填，避免先子后父时父 id 尚未映射
  const pendingParents: Array<{ oldParent: number; newId: number }> = []

  for (const row of rows) {
    const oldId = asNumber(row.id)
    const name = asString(row.name)?.trim()
    if (oldId === null || !name) {
      issue('categories', String(row.id ?? ''), '缺少 id 或 name')
      continue
    }
    try {
      const existing = db.prepare<{ id: number }>('SELECT id FROM categories WHERE name = ?').get(name)
      let newId: number
      if (existing) {
        newId = existing.id
        counts.merged += 1
      } else {
        const columns = ['name', 'created_at']
        const params: unknown[] = [name, toIso(asString(row.created_at)) ?? now]
        for (const optional of ['icon', 'color', 'sort_order', 'is_system'] as const) {
          if (!legacyCols.has(optional)) continue
          const value = row[optional]
          if (value === null || value === undefined) continue
          columns.push(optional)
          params.push(value)
        }
        const result = db
          .prepare(
            `INSERT INTO categories (${columns.join(', ')}) VALUES (${columns
              .map(() => '?')
              .join(', ')})`
          )
          .run(...params)
        newId = Number(result.lastInsertRowid)
        counts.imported += 1
      }
      categoryMap.set(oldId, newId)
      const oldParent = legacyCols.has('parent_id') ? asNumber(row.parent_id) : null
      if (oldParent !== null) pendingParents.push({ oldParent, newId })
    } catch (err) {
      issue('categories', name, err)
    }
  }

  for (const pending of pendingParents) {
    const mappedParent = categoryMap.get(pending.oldParent)
    if (mappedParent === undefined || mappedParent === pending.newId) continue
    try {
      db.prepare('UPDATE categories SET parent_id = ? WHERE id = ?').run(mappedParent, pending.newId)
    } catch (err) {
      issue('categories', `parent:${pending.newId}`, err)
    }
  }
}

function importMedia(
  db: SqliteDatabase,
  categoryMap: Map<number, number>,
  counter: (table: string) => LegacyTableCounts,
  issue: (table: string, key: string, error: unknown) => void
): void {
  const counts = counter('media_files')
  const legacyCols = tableColumns(db, 'legacy', 'media_files')
  const targetCols = tableColumns(db, 'main', 'media_files')
  const rows = db.prepare<LegacyRow>('SELECT * FROM legacy.media_files').all()
  const now = new Date().toISOString()

  db.exec('BEGIN')
  try {
    for (const row of rows) {
      const filePath = asString(row.file_path)
      if (!filePath) {
        issue('media_files', String(row.id ?? ''), '缺少 file_path')
        continue
      }
      try {
        const values: LegacyRow = {}
        // 先填入必填列（旧库缺列时按路径推导/回退索引时间）
        values['file_path'] = filePath
        values['file_name'] = asString(row.file_name) ?? path.win32.basename(filePath)
        values['file_type'] = asString(row.file_type) ?? 'image'
        values['file_ext'] = asString(row.file_ext) ?? path.win32.extname(filePath)
        values['file_size'] = asNumber(row.file_size) ?? 0
        values['created_at'] = toIso(asString(row.created_at)) ?? now
        values['modified_at'] = toIso(asString(row.modified_at)) ?? values['created_at']
        values['source_path'] = asString(row.source_path) ?? path.win32.dirname(filePath)
        values['indexed_at'] = toIso(asString(row.indexed_at)) ?? now

        // 其余交集列原样带上（rating/tags/notes/is_favorite 等），时间列做 ISO 归一
        for (const column of targetCols) {
          if (column === 'id' || column in values || !legacyCols.has(column)) continue
          const value = row[column]
          values[column] =
            column === 'deleted_at' ? toIso(asString(value)) : value
        }

        // 软删来源缺失时按“用户删除”归类，避免被重扫当作用户未删除记录复活
        if (targetCols.has('delete_origin') && values['is_deleted'] === 1) {
          values['delete_origin'] = values['delete_origin'] ?? 'user'
        }

        const oldCategoryId = asNumber(row.category_id)
        values['category_id'] =
          oldCategoryId === null ? null : (categoryMap.get(oldCategoryId) ?? null)

        if (targetCols.has('album_key')) {
          const albumKey = asString(row.album_key)
          values['album_key'] =
            albumKey ?? albumKeyFromLegacyLabel(asString(row.album_type) ?? '其他')
        }

        const columns = Object.keys(values).filter((column) => targetCols.has(column))
        const params = columns.map((column) => values[column] ?? null)
        const result = db
          .prepare(
            `INSERT OR IGNORE INTO media_files (${columns.join(', ')}) VALUES (${columns
              .map(() => '?')
              .join(', ')})`
          )
          .run(...params)
        if (result.changes > 0) counts.imported += 1
        else counts.skipped += 1
      } catch (err) {
        issue('media_files', filePath, err)
      }
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

function importImportRoots(
  db: SqliteDatabase,
  counter: (table: string) => LegacyTableCounts,
  issue: (table: string, key: string, error: unknown) => void
): void {
  const counts = counter('import_roots')
  const legacyCols = tableColumns(db, 'legacy', 'import_roots')
  const now = new Date().toISOString()
  for (const row of db.prepare<LegacyRow>('SELECT * FROM legacy.import_roots').all()) {
    const rootPath = asString(row.root_path)
    if (!rootPath) {
      issue('import_roots', '', '缺少 root_path')
      continue
    }
    try {
      const disabled = legacyCols.has('disabled') ? (asNumber(row.disabled) ?? 0) : 0
      const result = db
        .prepare('INSERT OR IGNORE INTO import_roots (root_path, created_at, disabled) VALUES (?, ?, ?)')
        .run(rootPath, toIso(asString(row.created_at)) ?? now, disabled)
      if (result.changes > 0) counts.imported += 1
      else counts.skipped += 1
    } catch (err) {
      issue('import_roots', rootPath, err)
    }
  }
}

function importAppSettings(
  db: SqliteDatabase,
  counter: (table: string) => LegacyTableCounts,
  issue: (table: string, key: string, error: unknown) => void
): void {
  const counts = counter('app_settings')
  for (const row of db.prepare<LegacyRow>('SELECT * FROM legacy.app_settings').all()) {
    const key = asString(row.key)
    const value = row.value
    if (!key || typeof value !== 'string') {
      issue('app_settings', String(key ?? ''), '缺少 key 或 value')
      continue
    }
    try {
      // 只补缺失，不覆盖新客户端已有设置
      const result = db
        .prepare('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)')
        .run(key, value)
      if (result.changes > 0) counts.imported += 1
      else counts.skipped += 1
    } catch (err) {
      issue('app_settings', key, err)
    }
  }
}
