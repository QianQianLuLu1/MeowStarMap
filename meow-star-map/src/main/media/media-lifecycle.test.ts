import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { createNodeSqlite } from '../database/__tests__/node-sqlite-adapter'
import { runMigrations } from '../database/migrations'
import { MediaRepository } from '../database/repositories/media-repository'
import type { SqliteDatabase } from '../database/sqlite'
import { createSyncWriter } from '../database/write-executor'
import { FileRemover } from './file-trash'
import { MediaLifecycleService } from './media-lifecycle'

let root: string
let db: SqliteDatabase
let repo: MediaRepository
let trashDir: string
let trashCounter: number
let service: MediaLifecycleService
let purgeThumbnail: Mock<(filePath: string) => Promise<void>>

function gamePath(...segments: string[]): string {
  return path.join(root, 'X6Game', ...segments)
}

const HQ = (): string =>
  gamePath('Saved', 'GamePlayPhotos', '1', 'NikkiPhotos_HighQuality', 'a.jpg')
const LQ = (): string =>
  gamePath('Saved', 'GamePlayPhotos', '1', 'NikkiPhotos_LowQuality', 'a.jpg')
const SCREENSHOT = (): string => gamePath('ScreenShot', 'a.jpg')
const SAVED_SCREENSHOT = (): string => gamePath('Saved', 'ScreenShot', 'a.jpg')

async function touch(filePath: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, 'x')
}

function insertMedia(filePath: string, overrides: Record<string, unknown> = {}): number {
  const row = {
    file_path: filePath,
    file_name: path.basename(filePath),
    file_type: 'image',
    file_ext: '.jpg',
    file_size: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    modified_at: '2026-01-01T00:00:00.000Z',
    source_path: path.dirname(filePath),
    indexed_at: '2026-01-01T00:00:00.000Z',
    album_type: '游戏截图',
    album_key: 'nikkiphotos_highquality',
    account_uid: '1',
    media_source: 'game',
    ...overrides
  }
  const columns = Object.keys(row)
  const placeholders = columns.map(() => '?').join(',')
  const result = db
    .prepare(`INSERT INTO media_files (${columns.join(',')}) VALUES (${placeholders})`)
    .run(...Object.values(row))
  return Number(result.lastInsertRowid)
}

function rowOf(id: number): { is_deleted: number; delete_origin: string | null } | undefined {
  return db
    .prepare<{ is_deleted: number; delete_origin: string | null }>(
      'SELECT is_deleted, delete_origin FROM media_files WHERE id = ?'
    )
    .get(id)
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'msm-lifecycle-'))
  trashDir = path.join(root, 'system-trash')
  await fs.mkdir(trashDir, { recursive: true })
  trashCounter = 0
  db = createNodeSqlite()
  runMigrations(db)
  repo = new MediaRepository(db, createSyncWriter(db))
  purgeThumbnail = vi.fn<(filePath: string) => Promise<void>>(async () => {})
  service = new MediaLifecycleService({
    media: repo,
    purgeThumbnail,
    log: () => {},
    trashToSystem: async (filePath) => {
      const target = path.join(trashDir, `${trashCounter++}-${path.basename(filePath)}`)
      await fs.rename(filePath, target)
    }
  })
})

afterEach(async () => {
  db.close()
  await fs.rm(root, { recursive: true, force: true })
})

describe('MediaLifecycleService.permanentDelete', () => {
  it('主文件与同图衍生副本一并移入系统回收站，副本记录一并删除', async () => {
    for (const filePath of [HQ(), LQ(), SCREENSHOT(), SAVED_SCREENSHOT()]) await touch(filePath)
    const hqId = insertMedia(HQ())
    const lqId = insertMedia(LQ(), { album_key: 'nikkiphotos_lowquality' })
    const shotId = insertMedia(SCREENSHOT(), { media_source: 'local_screenshot' })
    const savedShotId = insertMedia(SAVED_SCREENSHOT(), { media_source: 'launcher' })

    const result = await service.permanentDelete([hqId], { skipSystemTrash: false })

    expect(result.filesRemoved).toBe(4)
    expect(result.variantsRemoved).toBe(3)
    expect(result.recordsDeleted).toBe(4)
    expect(result.failedCount).toBe(0)
    for (const filePath of [HQ(), LQ(), SCREENSHOT(), SAVED_SCREENSHOT()]) {
      expect(await exists(filePath)).toBe(false)
    }
    for (const id of [hqId, lqId, shotId, savedShotId]) expect(rowOf(id)).toBeUndefined()
  })

  it('副本已被用户单独放进回收站：文件与记录都保留', async () => {
    await touch(HQ())
    await touch(LQ())
    const hqId = insertMedia(HQ())
    const lqId = insertMedia(LQ(), {
      is_deleted: 1,
      deleted_at: '2026-01-02T00:00:00.000Z',
      delete_origin: 'user'
    })

    const result = await service.permanentDelete([hqId], { skipSystemTrash: false })

    expect(result.variantsKept).toBe(1)
    expect(await exists(LQ())).toBe(true)
    expect(rowOf(lqId)).toMatchObject({ is_deleted: 1, delete_origin: 'user' })
  })

  it('移入系统回收站失败：记录保留在回收站、文件不动、绝不下放为永久删除', async () => {
    await touch(HQ())
    const hqId = insertMedia(HQ())
    const failing = new MediaLifecycleService({
      media: repo,
      purgeThumbnail,
      log: () => {},
      trashToSystem: async () => {
        throw new Error('EPERM: 操作被拒绝')
      }
    })

    const result = await failing.permanentDelete([hqId], { skipSystemTrash: false })

    expect(result.failedCount).toBe(1)
    expect(result.recordsKeptInTrash).toBe(1)
    expect(result.recordsDeleted).toBe(0)
    expect(result.failed[0]?.path).toBe(HQ())
    expect(await exists(HQ())).toBe(true)
    expect(rowOf(hqId)).toMatchObject({ is_deleted: 1, delete_origin: 'user' })
  })

  it('文件本就不存在：计为缺失并清掉记录', async () => {
    const hqId = insertMedia(HQ())

    const result = await service.permanentDelete([hqId], { skipSystemTrash: false })

    expect(result.filesMissing).toBe(1)
    expect(result.recordsDeleted).toBe(1)
    expect(rowOf(hqId)).toBeUndefined()
  })

  it('skipSystemTrash 时直接删除文件', async () => {
    await touch(HQ())
    const hqId = insertMedia(HQ())

    const result = await service.permanentDelete([hqId], { skipSystemTrash: true })

    expect(result.filesRemoved).toBe(1)
    expect(await exists(HQ())).toBe(false)
    expect(rowOf(hqId)).toBeUndefined()
  })

  it('删除前请求清理对应缩略图缓存', async () => {
    await touch(HQ())
    const hqId = insertMedia(HQ())

    await service.permanentDelete([hqId], { skipSystemTrash: false })

    expect(purgeThumbnail).toHaveBeenCalledWith(HQ())
  })
})

describe('MediaLifecycleService.emptyTrash', () => {
  it('只清空用户主动删除的条目，移除导入源触发的 root 条目保持原样', async () => {
    const userFile = path.join(root, 'imports', 'u.jpg')
    const rootFile = path.join(root, 'imports', 'r.jpg')
    await touch(userFile)
    await touch(rootFile)
    const userId = insertMedia(userFile, {
      is_deleted: 1,
      deleted_at: '2026-01-02T00:00:00.000Z',
      delete_origin: 'user'
    })
    const rootId = insertMedia(rootFile, {
      is_deleted: 1,
      deleted_at: '2026-01-02T00:00:00.000Z',
      delete_origin: 'root'
    })

    const result = await service.emptyTrash({ skipSystemTrash: false })

    expect(result.recordsDeleted).toBe(1)
    expect(rowOf(userId)).toBeUndefined()
    expect(await exists(userFile)).toBe(false)
    expect(rowOf(rootId)).toMatchObject({ is_deleted: 1, delete_origin: 'root' })
    expect(await exists(rootFile)).toBe(true)
  })
})

describe('FileRemover 熔断', () => {
  it('连续失败达到上限后中止本轮，不再尝试后续文件', async () => {
    const remover = new FileRemover({
      skipSystemTrash: false,
      retryBackoffMs: [],
      trashToSystem: async () => {
        throw new Error('EPERM')
      }
    })
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'msm-remover-'))
    const filePath = path.join(dir, 'a.bin')
    await fs.writeFile(filePath, 'x')
    try {
      for (let index = 0; index < 9; index += 1) {
        expect((await remover.remove(filePath)).status).toBe('failed')
      }
      expect(remover.aborted).toBe(false)
      expect((await remover.remove(filePath)).status).toBe('failed')
      expect(remover.aborted).toBe(true)
      expect((await remover.remove(filePath)).status).toBe('failed')
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})
