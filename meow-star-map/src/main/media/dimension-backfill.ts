import sharp from 'sharp'
import type { SqliteDatabase } from '../database/sqlite'

export interface DimensionWriter {
  transaction(statements: Array<{ sql: string; params: unknown[] }>): Promise<unknown>
}

export type ReadImageSize = (
  filePath: string
) => Promise<{ width: number | null; height: number | null } | null>

export interface DimensionBackfillOptions {
  readSize?: ReadImageSize
  batchSize?: number
  concurrency?: number
  log?: (message: string) => void
}

const DEFAULT_BATCH = 100
const DEFAULT_CONCURRENCY = 4

async function readWithSharp(filePath: string): Promise<{ width: number | null; height: number | null }> {
  const metadata = await sharp(filePath).metadata()
  return { width: metadata.width ?? null, height: metadata.height ?? null }
}

/**
 * 存量图片宽高回填：后台分批读取文件头并更新 media_files，
 * 避免瀑布流首屏只能按占位比例再过渡重排。
 */
export class MediaDimensionBackfill {
  private stopped = false

  constructor(
    private readonly db: SqliteDatabase,
    private readonly writer: DimensionWriter,
    private readonly options: DimensionBackfillOptions = {}
  ) {}

  dispose(): void {
    this.stopped = true
  }

  async run(): Promise<{ updated: number; failed: number }> {
    const batchSize = Math.max(1, this.options.batchSize ?? DEFAULT_BATCH)
    const concurrency = Math.max(1, this.options.concurrency ?? DEFAULT_CONCURRENCY)
    const readSize = this.options.readSize ?? readWithSharp
    let updated = 0
    let failed = 0
    // 读取失败/无尺寸的行 width 恒为 NULL，会被 SELECT 反复选中；内存排除避免毒丸行拖慢每批
    const failedIds = new Set<number>()

    for (;;) {
      if (this.stopped) break
      const rows = this.db
        .prepare<{ id: number; file_path: string }>(
          `SELECT id, file_path FROM media_files
           WHERE file_type = 'image' AND (width IS NULL OR height IS NULL) AND is_deleted = 0
           ORDER BY id LIMIT ?`
        )
        .all(batchSize + failedIds.size)
        .filter((row) => !failedIds.has(row.id))
      if (rows.length === 0) break

      const statements: Array<{ sql: string; params: unknown[] }> = []
      for (let offset = 0; offset < rows.length; offset += concurrency) {
        if (this.stopped) break
        const slice = rows.slice(offset, offset + concurrency)
        const results = await Promise.all(
          slice.map(async (row) => {
            try {
              const size = await readSize(row.file_path)
              if (!size?.width || !size?.height) {
                failedIds.add(row.id)
                return null
              }
              return {
                sql: 'UPDATE media_files SET width = ?, height = ? WHERE id = ?',
                params: [size.width, size.height, row.id]
              }
            } catch {
              failedIds.add(row.id)
              return null
            }
          })
        )
        for (const statement of results) {
          if (statement) statements.push(statement)
          else failed += 1
        }
      }

      if (statements.length === 0) continue
      await this.writer.transaction(statements)
      updated += statements.length
      this.options.log?.(`[media] 图片宽高回填 ${updated} 条`)
    }

    return { updated, failed }
  }
}
