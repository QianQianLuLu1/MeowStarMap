import type { SqliteDatabase } from '../../database/sqlite'
import type {
  BackgroundLibraryCount,
  BackgroundLibraryCursor,
  BackgroundLibraryItem,
  BackgroundLibraryListInput,
  BackgroundLibraryListResult
} from './protocol'

const DEFAULT_LIMIT = 200
const MAX_LIMIT = 500
const EFFECTIVE_UPDATED = 'COALESCE(m.updated_at, m.modified_at)'

interface MediaRow {
  id: number
  file_path: string
  file_name: string
  file_type: string
  file_ext: string
  file_size: number
  width: number | null
  height: number | null
  duration: number | null
  created_at: string
  modified_at: string
  updated_at: string | null
  indexed_at: string
  sha256: string | null
  is_favorite: number
  rating: number | null
  tags: string | null
  notes: string | null
  album_key: string | null
  scene_category: string | null
  account_uid: string
  media_source: string
  is_duplicate: number
  is_missing: number
  is_corrupted: number
  is_deleted: number
  deleted_at: string | null
  editor_metadata: string | null
  thumbnail: string | null
  effective_updated: string
}

/**
 * 后台插件只读媒体库：固定查询、分页上限、无任意 SQL/写操作。
 * 排序按有效更新时间 + id，供同步类插件做增量拉取。
 */
export class PluginLibraryService {
  constructor(private readonly db: SqliteDatabase) {}

  list(input: BackgroundLibraryListInput = {}): BackgroundLibraryListResult {
    const limit = clampLimit(input.limit)
    const where: string[] = []
    const params: unknown[] = []
    if (input.includeDeleted !== true) where.push('m.is_deleted = 0')
    const cursor = normalizeCursor(input.cursor)
    if (cursor) {
      where.push(`(${EFFECTIVE_UPDATED} > ? OR (${EFFECTIVE_UPDATED} = ? AND m.id > ?))`)
      params.push(cursor.updatedAt, cursor.updatedAt, cursor.id)
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
    const rows = this.db
      .prepare<MediaRow>(
        `SELECT m.id, m.file_path, m.file_name, m.file_type, m.file_ext, m.file_size,
                m.width, m.height, m.duration, m.created_at, m.modified_at, m.updated_at,
                m.indexed_at, m.sha256, m.is_favorite, m.rating, m.tags, m.notes,
                m.album_key, m.scene_category, m.account_uid, m.media_source,
                m.is_duplicate, m.is_missing, m.is_corrupted, m.is_deleted, m.deleted_at,
                m.editor_metadata, m.thumbnail, ${EFFECTIVE_UPDATED} AS effective_updated
         FROM media_files m ${whereSql}
         ORDER BY ${EFFECTIVE_UPDATED} ASC, m.id ASC
         LIMIT ?`
      )
      .all(...params, limit + 1)
    const items = rows.slice(0, limit).map(toItem)
    const last = items[items.length - 1]
    return {
      items,
      nextCursor:
        rows.length > limit && last ? { updatedAt: last.updatedAt, id: last.id } : null
    }
  }

  get(id: number): BackgroundLibraryItem | null {
    if (!Number.isSafeInteger(id) || id <= 0) return null
    const row = this.db
      .prepare<MediaRow>(
        `SELECT m.id, m.file_path, m.file_name, m.file_type, m.file_ext, m.file_size,
                m.width, m.height, m.duration, m.created_at, m.modified_at, m.updated_at,
                m.indexed_at, m.sha256, m.is_favorite, m.rating, m.tags, m.notes,
                m.album_key, m.scene_category, m.account_uid, m.media_source,
                m.is_duplicate, m.is_missing, m.is_corrupted, m.is_deleted, m.deleted_at,
                m.editor_metadata, m.thumbnail, ${EFFECTIVE_UPDATED} AS effective_updated
         FROM media_files m WHERE m.id = ?`
      )
      .get(id)
    return row ? toItem(row) : null
  }

  /** 批量取媒体（最多 500 个），一次查询减少后台插件逐条 RPC 开销 */
  getMany(ids: number[]): BackgroundLibraryItem[] {
    const valid = [...new Set(ids.filter((id) => Number.isSafeInteger(id) && id > 0))].slice(0, MAX_LIMIT)
    if (valid.length === 0) return []
    const placeholders = valid.map(() => '?').join(', ')
    const rows = this.db
      .prepare<MediaRow>(
        `SELECT m.id, m.file_path, m.file_name, m.file_type, m.file_ext, m.file_size,
                m.width, m.height, m.duration, m.created_at, m.modified_at, m.updated_at,
                m.indexed_at, m.sha256, m.is_favorite, m.rating, m.tags, m.notes,
                m.album_key, m.scene_category, m.account_uid, m.media_source,
                m.is_duplicate, m.is_missing, m.is_corrupted, m.is_deleted, m.deleted_at,
                m.editor_metadata, m.thumbnail, ${EFFECTIVE_UPDATED} AS effective_updated
         FROM media_files m WHERE m.id IN (${placeholders})`
      )
      .all(...valid)
    const byId = new Map(rows.map((row) => [row.id, toItem(row)]))
    return valid.map((id) => byId.get(id)).filter((item): item is BackgroundLibraryItem => Boolean(item))
  }

  count(): BackgroundLibraryCount {
    const row = this.db
      .prepare<{ total: number; deleted: number | null }>(
        'SELECT COUNT(*) AS total, SUM(is_deleted) AS deleted FROM media_files'
      )
      .get()
    return { total: row?.total ?? 0, deleted: row?.deleted ?? 0 }
  }
}

function clampLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_LIMIT
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(value)))
}

function normalizeCursor(cursor: BackgroundLibraryCursor | undefined): BackgroundLibraryCursor | null {
  if (!cursor) return null
  if (typeof cursor.updatedAt !== 'string' || cursor.updatedAt.length === 0) return null
  if (!Number.isSafeInteger(cursor.id) || cursor.id < 0) return null
  return { updatedAt: cursor.updatedAt, id: cursor.id }
}

function toItem(row: MediaRow): BackgroundLibraryItem {
  return {
    id: row.id,
    filePath: row.file_path,
    fileName: row.file_name,
    fileType: row.file_type,
    fileExt: row.file_ext,
    fileSize: row.file_size,
    width: row.width,
    height: row.height,
    duration: row.duration,
    createdAt: row.created_at,
    modifiedAt: row.modified_at,
    updatedAt: row.effective_updated,
    indexedAt: row.indexed_at,
    sha256: row.sha256,
    favorite: row.is_favorite === 1,
    rating: row.rating ?? 0,
    tags: parseTags(row.tags),
    notes: row.notes ?? '',
    albumKey: row.album_key ?? '',
    sceneCategory: row.scene_category,
    accountUid: row.account_uid,
    mediaSource: row.media_source,
    isDuplicate: row.is_duplicate === 1,
    isMissing: row.is_missing === 1,
    isCorrupted: row.is_corrupted === 1,
    deleted: row.is_deleted === 1,
    deletedAt: row.deleted_at,
    editorMetadata: row.editor_metadata,
    thumbnail: row.thumbnail
  }
}

function parseTags(value: string | null): string[] {
  if (!value) return []
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : []
  } catch {
    return []
  }
}
