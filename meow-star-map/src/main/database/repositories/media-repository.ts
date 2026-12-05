import type {
  MediaCursor,
  MediaFileDto,
  MediaListInput,
  MediaListResult
} from '../../../shared/contracts/domains/media'
import { albumKeyFromLegacyLabel } from '../../../shared/media/album-types'
import { nowIso, toIso } from '../../../shared/media/timestamp'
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
  delete_origin: string | null
  thumbnail: string | null
  tags: string | null
  notes: string | null
  category_id: number | null
  scene_category: string | null
  scene_time: string | null
  outfit: string | null
  is_duplicate: number
}

/** 删除流程关心的最小字段集（避免把整行元数据带进文件系统操作层） */
export interface MediaDeletionRow {
  id: number
  filePath: string
  thumbnail: string | null
  isDeleted: boolean
  deleteOrigin: 'user' | 'root' | null
}

/**
 * 软删除来源归类：`delete_origin` 列上线前的存量记录为 NULL，
 * 其来源无从判断，按「用户主动删除」归类（旧行为即用户删除）。
 */
export function deleteOriginOf(row: {
  is_deleted: number
  delete_origin: string | null
}): 'user' | 'root' | null {
  if (row.is_deleted !== 1) return null
  return row.delete_origin === 'root' ? 'root' : 'user'
}

const SORT_COLUMNS: Record<MediaListInput['sortBy'], string> = {
  createdAt: 'created_at',
  modifiedAt: 'modified_at',
  fileName: 'file_name',
  fileSize: 'file_size',
  rating: 'rating',
  deletedAt: 'deleted_at'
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

/** LIKE 转义：路径中的 % _ \ 按字面量匹配 */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

/** 导入根前缀模式（小写 + 正斜杠），与 SQL 侧的路径归一表达式配套 */
function rootPrefixPattern(rootPath: string): string {
  const normalized = rootPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  return `${escapeLike(normalized)}/%`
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
    createdAt: toIso(row.created_at),
    modifiedAt: toIso(row.modified_at),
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
    deleteOrigin: deleteOriginOf(row),
    deletedAt: toIso(row.deleted_at),
    thumbnailPath: row.thumbnail,
    tags: parseTags(row.tags),
    notes: row.notes ?? '',
    categoryId: row.category_id,
    sceneCategory: row.scene_category,
    sceneTime: row.scene_time ?? 'unknown',
    outfit: row.outfit ?? ''
  }
}

/** 游标取数据库列原值：归一化后的 DTO 值与列值不满足同一字典序，翻页会漏行或重复 */
function cursorValue(row: MediaRow, sortBy: MediaListInput['sortBy']): string | number | null {
  switch (sortBy) {
    case 'createdAt':
      return row.created_at
    case 'modifiedAt':
      return row.modified_at
    case 'fileName':
      return row.file_name
    case 'fileSize':
      return row.file_size
    case 'rating':
      return row.rating
    case 'deletedAt':
      return row.deleted_at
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
    if (input.scope === 'trash' && input.trashOrigin !== 'all') {
      // 存量旧记录（delete_origin IS NULL）归入「我删除的」
      where.push(
        input.trashOrigin === 'root'
          ? "delete_origin = 'root'"
          : "COALESCE(delete_origin, 'user') <> 'root'"
      )
    }
    if (input.accountUid !== 'all') {
      where.push('account_uid = ?')
      params.push(input.accountUid)
    }
    if (input.sceneCategory !== 'all') {
      where.push('scene_category = ?')
      params.push(input.sceneCategory)
    }
    if (input.outfit !== 'all') {
      where.push('outfit = ?')
      params.push(input.outfit)
    }
    if (input.minRating > 0) {
      where.push('COALESCE(rating, 0) >= ?')
      params.push(input.minRating)
    }
    const keyword = input.keyword?.trim()
    if (keyword) {
      const like = `%${escapeLike(keyword.toLowerCase())}%`
      where.push(
        "(LOWER(file_name) LIKE ? ESCAPE '\\' OR LOWER(file_path) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(tags, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(notes, '')) LIKE ? ESCAPE '\\')"
      )
      params.push(like, like, like, like)
    }
    if (input.albumKey !== 'all') {
      where.push('album_key = ?')
      params.push(input.albumKey)
    }
    if (input.favoriteOnly) where.push('is_favorite = 1')
    if (input.categoryId !== null) {
      where.push('category_id = ?')
      params.push(input.categoryId)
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
    const lastRow = visibleRows.at(-1)

    const result: MediaListResult = {
      files,
      hasMore,
      nextCursor:
        hasMore && lastRow
          ? { sortValue: cursorValue(lastRow, input.sortBy), id: lastRow.id }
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

  /** 工具栏筛选项：只取未删除且非空的账号/场景/套装，去重排序 */
  facets(): { accounts: string[]; scenes: string[]; outfits: string[] } {
    const values = (column: string): string[] =>
      this.db
        .prepare<{ value: string }>(
          `SELECT DISTINCT ${column} AS value FROM media_files WHERE is_deleted = 0 AND ${column} IS NOT NULL AND ${column} <> '' ORDER BY ${column}`
        )
        .all()
        .map((row) => row.value)
    return {
      accounts: values('account_uid'),
      scenes: values('scene_category'),
      outfits: values('outfit')
    }
  }

  async setFavorite(id: number, favorite: boolean): Promise<void> {
    const result = await this.writer.execute(
      'UPDATE media_files SET is_favorite = ?, updated_at = ? WHERE id = ?',
      [favorite ? 1 : 0, nowIso(), id]
    )
    if (result.changes === 0) throw new Error('媒体不存在')
  }

  async setRating(id: number, rating: number): Promise<void> {
    const result = await this.writer.execute(
      'UPDATE media_files SET rating = ?, updated_at = ? WHERE id = ?',
      [rating, nowIso(), id]
    )
    if (result.changes === 0) throw new Error('媒体不存在')
  }

  async setTags(id: number, tags: string[]): Promise<void> {
    const result = await this.writer.execute(
      'UPDATE media_files SET tags = ?, updated_at = ? WHERE id = ?',
      [JSON.stringify(tags), nowIso(), id]
    )
    if (result.changes === 0) throw new Error('媒体不存在')
  }

  async setNotes(id: number, notes: string): Promise<void> {
    const result = await this.writer.execute(
      'UPDATE media_files SET notes = ?, updated_at = ? WHERE id = ?',
      [notes, nowIso(), id]
    )
    if (result.changes === 0) throw new Error('媒体不存在')
  }

  /** 批量转移到档案：只改 account_uid，不动磁盘文件 */
  async setAccount(ids: number[], accountUid: string): Promise<number> {
    let affected = 0
    for (const group of chunk(ids, CHUNK_SIZE)) {
      const result = await this.writer.execute(
        `UPDATE media_files SET account_uid = ?, updated_at = ? WHERE id IN (${placeholders(group.length)})`,
        [accountUid, nowIso(), ...group]
      )
      affected += result.changes
    }
    return affected
  }

  /** 重命名/移动后更新路径、文件名、来源目录与扩展名 */
  async updateFilePath(
    id: number,
    filePath: string,
    fileName: string,
    fileExt: string,
    sourcePath: string
  ): Promise<void> {
    const result = await this.writer.execute(
      'UPDATE media_files SET file_path = ?, file_name = ?, file_ext = ?, source_path = ?, updated_at = ? WHERE id = ?',
      [filePath, fileName, fileExt, sourcePath, nowIso(), id]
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
      'UPDATE media_files SET category_id = ?, updated_at = ? WHERE id = ?',
      [categoryId, nowIso(), id]
    )
    if (result.changes === 0) throw new Error('媒体不存在')
  }

  async trash(ids: number[]): Promise<number> {
    return this.markDeleted(ids, 'user')
  }

  /**
   * 软删除标记。`changes` 才是真实受影响行数——重复提交或已在回收站的行不会更新，
   * 用入参长度计会让界面报出「已移入 N 项」的虚数。
   */
  private async markDeleted(ids: number[], origin: 'user' | 'root'): Promise<number> {
    let affected = 0
    for (const group of chunk(ids, CHUNK_SIZE)) {
      const result = await this.writer.execute(
        `UPDATE media_files SET is_deleted = 1, deleted_at = ?, delete_origin = ?, updated_at = ? WHERE id IN (${placeholders(group.length)}) AND is_deleted = 0`,
        [nowIso(), origin, nowIso(), ...group]
      )
      affected += result.changes
    }
    return affected
  }

  async restore(ids: number[]): Promise<number> {
    let affected = 0
    for (const group of chunk(ids, CHUNK_SIZE)) {
      const result = await this.writer.execute(
        `UPDATE media_files SET is_deleted = 0, deleted_at = NULL, delete_origin = NULL, updated_at = ? WHERE id IN (${placeholders(group.length)}) AND is_deleted = 1`,
        [nowIso(), ...group]
      )
      affected += result.changes
    }
    return affected
  }

  /**
   * 移除导入源触发的整批软删：只命中未删除行，用户已删的记录保持原状。
   * 来源标记为 'root'，重扫/重新添加该目录时可复位，且不参与「清空回收站」。
   */
  async softDeleteByRootPath(rootPath: string): Promise<number> {
    const result = await this.writer.execute(
      `UPDATE media_files SET is_deleted = 1, deleted_at = ?, delete_origin = 'root', updated_at = ? WHERE LOWER(REPLACE(file_path, '\\', '/')) LIKE ? ESCAPE '\\' AND is_deleted = 0`,
      [nowIso(), nowIso(), rootPrefixPattern(rootPath)]
    )
    return result.changes
  }

  /** 重新添加导入源时按前缀复位 root 来源记录；绝不复活用户主动删除的记录 */
  async restoreByRootPath(rootPath: string): Promise<number> {
    const result = await this.writer.execute(
      `UPDATE media_files SET is_deleted = 0, deleted_at = NULL, delete_origin = NULL, updated_at = ? WHERE LOWER(REPLACE(file_path, '\\', '/')) LIKE ? ESCAPE '\\' AND is_deleted = 1 AND delete_origin = 'root'`,
      [nowIso(), rootPrefixPattern(rootPath)]
    )
    return result.changes
  }

  /** 彻底删除前的幂等标记：已在回收站的行原样保留，仅补齐来源与时间 */
  async markSoftDeletedForPermanentDelete(ids: number[]): Promise<void> {
    for (const group of chunk(ids, CHUNK_SIZE)) {
      await this.writer.execute(
        `UPDATE media_files SET is_deleted = 1, deleted_at = COALESCE(deleted_at, ?), delete_origin = COALESCE(delete_origin, 'user'), updated_at = ? WHERE id IN (${placeholders(group.length)})`,
        [nowIso(), nowIso(), ...group]
      )
    }
  }

  async hardDelete(ids: number[]): Promise<void> {
    for (const group of chunk(ids, CHUNK_SIZE)) {
      await this.writer.execute(
        `DELETE FROM media_files WHERE id IN (${placeholders(group.length)})`,
        group
      )
    }
  }

  /** 按 id 取删除流程所需字段 */
  listByIds(ids: number[]): MediaDeletionRow[] {
    const rows: MediaDeletionRow[] = []
    for (const group of chunk(ids, CHUNK_SIZE)) {
      rows.push(...this.queryDeletionRows(`id IN (${placeholders(group.length)})`, group))
    }
    return rows
  }

  /** 按路径取删除流程所需字段（同图衍生副本归属判定） */
  listByPaths(filePaths: string[]): MediaDeletionRow[] {
    const rows: MediaDeletionRow[] = []
    for (const group of chunk(filePaths, CHUNK_SIZE)) {
      rows.push(...this.queryDeletionRows(`file_path IN (${placeholders(group.length)})`, group))
    }
    return rows
  }

  /** 回收站待清空集合：`delete_origin='root'`（移除导入源触发）不参与「清空回收站」 */
  listTrashIds(): number[] {
    return this.db
      .prepare<{ id: number }>(
        "SELECT id FROM media_files WHERE is_deleted = 1 AND COALESCE(delete_origin, 'user') <> 'root'"
      )
      .all()
      .map((row) => row.id)
  }

  private queryDeletionRows(where: string, params: unknown[]): MediaDeletionRow[] {
    return this.db
      .prepare<MediaRow>(
        `SELECT id, file_path, thumbnail, is_deleted, delete_origin FROM media_files WHERE ${where}`
      )
      .all(...params)
      .map((row) => ({
        id: row.id,
        filePath: row.file_path,
        thumbnail: row.thumbnail,
        isDeleted: row.is_deleted === 1,
        deleteOrigin: deleteOriginOf(row)
      }))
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
