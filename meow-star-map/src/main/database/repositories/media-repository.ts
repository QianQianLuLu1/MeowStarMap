import type {
  MediaCursor,
  MediaFileDto,
  MediaListInput,
  MediaListResult
} from '../../../shared/contracts/domains/media'
import { albumKeyFromLegacyLabel } from '../../../shared/media/album-types'
import type { SqliteDatabase } from '../sqlite'
import type { WriteExecutor } from '../write-executor'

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
  account_uid: string
  album_type: string
  album_key: string
  media_source: string
  rating: number | null
  is_favorite: number
  is_missing: number
  is_corrupted: number
  is_deleted: number
  deleted_at: string | null
  thumbnail: string | null
  tags: string | null
  notes: string | null
  category_id: number | null
  scene_category: string | null
  scene_time: string | null
  outfit: string | null
  is_duplicate: number
}

const SORT_COLUMNS: Record<MediaListInput['sortBy'], string> = {
  createdAt: 'created_at',
  modifiedAt: 'modified_at',
  fileName: 'file_name',
  fileSize: 'file_size',
  rating: 'rating'
}

const DEFAULT_PAGE_SIZE = 200
const CHUNK_SIZE = 500

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size))
  }
  return chunks
}

function placeholders(count: number): string {
  return new Array(count).fill('?').join(',')
}

function parseTags(tags: string | null): string[] {
  if (!tags) return []
  try {
    const parsed: unknown = JSON.parse(tags)
    return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === 'string') : []
  } catch {
    return []
  }
}

function toDto(row: MediaRow): MediaFileDto {
  return {
    id: row.id,
    filePath: row.file_path,
    fileName: row.file_name,
    fileType: row.file_type === 'video' ? 'video' : 'image',
    fileExt: row.file_ext,
    fileSize: row.file_size,
    width: row.width,
    height: row.height,
    duration: row.duration,
    createdAt: row.created_at,
    modifiedAt: row.modified_at,
    accountUid: row.account_uid,
    albumKey: row.album_key || albumKeyFromLegacyLabel(row.album_type),
    mediaSource:
      row.media_source === 'launcher' ||
      row.media_source === 'cloud' ||
      row.media_source === 'local_screenshot'
        ? row.media_source
        : 'game',
    rating: row.rating ?? 0,
    isFavorite: row.is_favorite === 1,
    isMissing: row.is_missing === 1,
    isCorrupted: row.is_corrupted === 1,
    isDeleted: row.is_deleted === 1,
    deletedAt: row.deleted_at,
    thumbnailPath: row.thumbnail,
    tags: parseTags(row.tags),
    notes: row.notes ?? '',
    categoryId: row.category_id,
    sceneCategory: row.scene_category,
    sceneTime: row.scene_time ?? 'unknown',
    outfit: row.outfit ?? ''
  }
}

function cursorValue(file: MediaFileDto, sortBy: MediaListInput['sortBy']): string | number {
  switch (sortBy) {
    case 'createdAt':
      return file.createdAt
    case 'modifiedAt':
      return file.modifiedAt
    case 'fileName':
      return file.fileName
    case 'fileSize':
      return file.fileSize
    case 'rating':
      return file.rating
  }
}

export class MediaRepository {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly writer: WriteExecutor
  ) {}

  list(input: MediaListInput): MediaListResult {
    const params: unknown[] = []
    const where: string[] = []

    where.push(input.scope === 'trash' ? 'is_deleted = 1' : 'is_deleted = 0')
    if (input.accountUid !== 'all') {
      where.push('account_uid = ?')
      params.push(input.accountUid)
    }
    if (input.albumKey !== 'all') {
      where.push('album_key = ?')
      params.push(input.albumKey)
    }
    if (input.hideDuplicates && input.scope !== 'trash') {
      where.push('is_duplicate = 0')
    }
    if (input.missingOnly) where.push('is_missing = 1')
    if (input.corrupted === 'only') where.push('is_corrupted = 1')
    else if (input.corrupted === 'hide') where.push('is_corrupted = 0')

    if (input.mediaSource === 'gallery') {
      where.push("COALESCE(media_source, 'game') != 'launcher'")
    } else if (input.mediaSource !== 'all') {
      where.push('media_source = ?')
      params.push(input.mediaSource)
    }

    const sortColumn = SORT_COLUMNS[input.sortBy]
    const direction = input.sortOrder === 'desc' ? 'DESC' : 'ASC'

    if (input.cursor) {
      this.applyCursor(where, params, sortColumn, input.sortOrder, input.cursor)
    }

    const whereSql = where.join(' AND ')
    const paged = input.page !== undefined || input.pageSize !== undefined || input.cursor != null
    const pageSize = input.pageSize ?? DEFAULT_PAGE_SIZE
    const page = input.page ?? 0

    let limitSql = ''
    const queryParams = [...params]
    if (paged) {
      limitSql = ' LIMIT ?'
      queryParams.push(pageSize + 1)
      if (!input.cursor) {
        limitSql += ' OFFSET ?'
        queryParams.push(page * pageSize)
      }
    }

    const orderSql = ` ORDER BY ${sortColumn} IS NULL ${input.sortOrder === 'desc' ? 'ASC' : 'DESC'}, ${sortColumn} ${direction}, id ${direction}`
    const rows = this.db
      .prepare<MediaRow>(`SELECT * FROM media_files WHERE ${whereSql}${orderSql}${limitSql}`)
      .all(...queryParams)

    const hasMore = paged && rows.length > pageSize
    const visibleRows = hasMore ? rows.slice(0, pageSize) : rows
    const files = visibleRows.map(toDto)
    const lastFile = files.at(-1)

    const result: MediaListResult = {
      files,
      hasMore,
      nextCursor:
        hasMore && lastFile
          ? { sortValue: cursorValue(lastFile, input.sortBy), id: lastFile.id }
          : null
    }

    if (paged) {
      result.page = page
      result.pageSize = pageSize
    }

    // 仅在首页/无游标时统计，避免每次翻页重复全表计数
    if (page === 0 && !input.cursor) {
      const totalRow = this.db
        .prepare<{ total: number }>(`SELECT COUNT(*) AS total FROM media_files WHERE ${whereSql}`)
        .get(...params)
      const typeRows = this.db
        .prepare<{ file_type: string; count: number }>(
          `SELECT file_type, COUNT(*) AS count FROM media_files WHERE ${whereSql} GROUP BY file_type`
        )
        .all(...params)
      const counts = { image: 0, video: 0 }
      for (const row of typeRows) {
        if (row.file_type === 'image') counts.image = row.count
        else if (row.file_type === 'video') counts.video = row.count
      }
      result.total = totalRow?.total ?? 0
      result.typeCounts = counts
    }

    return result
  }

  get(id: number): MediaFileDto | null {
    const row = this.db.prepare<MediaRow>('SELECT * FROM media_files WHERE id = ?').get(id)
    return row ? toDto(row) : null
  }

  async setFavorite(id: number, favorite: boolean): Promise<void> {
    const result = await this.writer.execute(
      "UPDATE media_files SET is_favorite = ?, updated_at = datetime('now') WHERE id = ?",
      [favorite ? 1 : 0, id]
    )
    if (result.changes === 0) throw new Error('媒体不存在')
  }

  async setRating(id: number, rating: number): Promise<void> {
    const result = await this.writer.execute(
      "UPDATE media_files SET rating = ?, updated_at = datetime('now') WHERE id = ?",
      [rating, id]
    )
    if (result.changes === 0) throw new Error('媒体不存在')
  }

  async setCategory(id: number, categoryId: number | null): Promise<void> {
    if (categoryId !== null) {
      const category = this.db
        .prepare<{ id: number }>('SELECT id FROM categories WHERE id = ? AND is_system = 0')
        .get(categoryId)
      if (!category) throw new Error('分类不存在')
    }
    const result = await this.writer.execute(
      "UPDATE media_files SET category_id = ?, updated_at = datetime('now') WHERE id = ?",
      [categoryId, id]
    )
    if (result.changes === 0) throw new Error('媒体不存在')
  }

  async trash(ids: number[]): Promise<number> {
    let affected = 0
    for (const group of chunk(ids, CHUNK_SIZE)) {
      const result = await this.writer.execute(
        `UPDATE media_files SET is_deleted = 1, deleted_at = datetime('now'), delete_origin = 'user', updated_at = datetime('now') WHERE id IN (${placeholders(group.length)}) AND is_deleted = 0`,
        group
      )
      affected += result.changes
    }
    return affected
  }

  async restore(ids: number[]): Promise<number> {
    let affected = 0
    for (const group of chunk(ids, CHUNK_SIZE)) {
      const result = await this.writer.execute(
        `UPDATE media_files SET is_deleted = 0, deleted_at = NULL, delete_origin = NULL, updated_at = datetime('now') WHERE id IN (${placeholders(group.length)}) AND is_deleted = 1`,
        group
      )
      affected += result.changes
    }
    return affected
  }

  private applyCursor(
    where: string[],
    params: unknown[],
    sortColumn: string,
    sortOrder: 'asc' | 'desc',
    cursor: MediaCursor
  ): void {
    const operator = sortOrder === 'desc' ? '<' : '>'
    if (cursor.sortValue === null) {
      where.push(`(${sortColumn} IS NULL AND id ${operator} ?)`)
      params.push(cursor.id)
      return
    }
    if (sortOrder === 'desc') {
      where.push(
        `((${sortColumn} IS NOT NULL AND (${sortColumn} < ? OR (${sortColumn} = ? AND id < ?))) OR ${sortColumn} IS NULL)`
      )
    } else {
      where.push(
        `(${sortColumn} IS NOT NULL AND (${sortColumn} > ? OR (${sortColumn} = ? AND id > ?)))`
      )
    }
    params.push(cursor.sortValue, cursor.sortValue, cursor.id)
  }
}
