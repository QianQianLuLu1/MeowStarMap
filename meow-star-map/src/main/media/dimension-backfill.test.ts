import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createNodeSqlite } from '../database/__tests__/node-sqlite-adapter'
import { runMigrations } from '../database/migrations'
import type { SqliteDatabase } from '../database/sqlite'
import { createSyncWriter } from '../database/write-executor'
import { MediaDimensionBackfill } from './dimension-backfill'

let db: SqliteDatabase

function insert(path: string): number {
  const now = '2026-01-01T00:00:00.000Z'
  return Number(
    db
      .prepare(
        `INSERT INTO media_files
          (file_path, file_name, file_type, file_ext, file_size, created_at, modified_at,
           source_path, indexed_at)
         VALUES (?, ?, 'image', '.jpg', 100, ?, ?, '/src', ?)`
      )
      .run(path, path.split('/').pop() ?? path, now, now, now).lastInsertRowid
  )
}

beforeEach(() => {
  db = createNodeSqlite()
  runMigrations(db)
})

afterEach(() => {
  db.close()
})

describe('MediaDimensionBackfill', () => {
  it('分批回填缺失宽高并跳过读取失败项', async () => {
    const a = insert('/a.jpg')
    const b = insert('/b.jpg')
    const c = insert('/c.jpg')
    const reads: string[] = []
    const backfill = new MediaDimensionBackfill(db, createSyncWriter(db), {
      readSize: async (filePath) => {
        reads.push(filePath)
        if (filePath === '/b.jpg') throw new Error('corrupt')
        return { width: 4032, height: 3024 }
      },
      batchSize: 2,
      concurrency: 2
    })

    const result = await backfill.run()
    expect(result.updated).toBe(2)
    expect(result.failed).toBeGreaterThanOrEqual(1)
    expect(reads.length).toBeGreaterThanOrEqual(3)
    const rows = db
      .prepare<{ id: number; width: number | null; height: number | null }>(
        'SELECT id, width, height FROM media_files ORDER BY id'
      )
      .all()
    expect(rows).toEqual([
      { id: a, width: 4032, height: 3024 },
      { id: b, width: null, height: null },
      { id: c, width: 4032, height: 3024 }
    ])
  })

  it('dispose 后不再继续处理', async () => {
    insert('/a.jpg')
    insert('/b.jpg')
    const backfill = new MediaDimensionBackfill(db, createSyncWriter(db), {
      readSize: async () => {
        backfill.dispose()
        return { width: 100, height: 100 }
      },
      batchSize: 1,
      concurrency: 1
    })
    const result = await backfill.run()
    expect(result.updated).toBe(1)
    const remaining = db
      .prepare<{ count: number }>(
        'SELECT COUNT(*) AS count FROM media_files WHERE width IS NULL'
      )
      .get()
    expect(remaining?.count).toBe(1)
  })

  it('读取失败的文件跨批只尝试一次', async () => {
    insert('/poison.jpg')
    insert('/ok-1.jpg')
    insert('/ok-2.jpg')
    const reads: string[] = []
    const backfill = new MediaDimensionBackfill(db, createSyncWriter(db), {
      readSize: async (filePath) => {
        reads.push(filePath)
        if (filePath === '/poison.jpg') throw new Error('corrupt')
        return { width: 100, height: 100 }
      },
      batchSize: 2,
      concurrency: 2
    })

    const result = await backfill.run()
    expect(result.updated).toBe(2)
    expect(result.failed).toBe(1)
    expect(reads.filter((filePath) => filePath === '/poison.jpg')).toHaveLength(1)
  })

  it('concurrency 为 0 时按单并发兜底完成回填', async () => {
    insert('/a.jpg')
    insert('/b.jpg')
    const backfill = new MediaDimensionBackfill(db, createSyncWriter(db), {
      readSize: async () => ({ width: 100, height: 100 }),
      batchSize: 2,
      concurrency: 0
    })

    const result = await backfill.run()
    expect(result.updated).toBe(2)
  })
})
