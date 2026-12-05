import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createNodeSqlite } from '../database/__tests__/node-sqlite-adapter'
import { runMigrations } from '../database/migrations'
import { createSyncWriter, type WriteExecutor } from '../database/write-executor'
import { MediaRepository } from '../database/repositories/media-repository'
import { HistoryRepository } from '../database/repositories/history-repository'
import { MediaFileService, expandNamingPattern } from './file-operations'

let dir: string
let db: ReturnType<typeof createNodeSqlite>
let writer: WriteExecutor
let repo: MediaRepository
let history: HistoryRepository
let service: MediaFileService
let shown: string[]

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'msm-files-'))
  db = createNodeSqlite()
  runMigrations(db)
  writer = createSyncWriter(db)
  repo = new MediaRepository(db, writer)
  history = new HistoryRepository(db, writer)
  shown = []
  service = new MediaFileService({
    media: repo,
    history,
    showInFolder: (filePath) => shown.push(filePath),
    log: () => {}
  })
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function insertFile(name: string, content = name): number {
  const filePath = path.join(dir, name)
  writeFileSync(filePath, content)
  const result = db
    .prepare(
      `INSERT INTO media_files(file_path,file_name,file_type,file_ext,file_size,created_at,modified_at,source_path,indexed_at,album_type,album_key,account_uid,media_source)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      filePath,
      name,
      'image',
      path.extname(name),
      1,
      '2026-01-02T03:04:05.000Z',
      '2026-01-02T03:04:05.000Z',
      dir,
      '2026-01-02T03:04:05.000Z',
      '游戏截图',
      'screenshot',
      '10086',
      'game'
    )
  return Number(result.lastInsertRowid)
}

describe('文件名模板', () => {
  it('展开 name/ext/date/album；缺 {ext} 时自动补扩展名', () => {
    const file = {
      fileName: 'a.jpg',
      fileExt: '.jpg',
      createdAt: '2026-01-02T03:04:05.000Z',
      albumKey: 'screenshot'
    } as never
    expect(expandNamingPattern('{date}-{name}{ext}', file)).toBe('20260102-a.jpg')
    expect(expandNamingPattern('{album}-{name}', file)).toBe('游戏截图-a.jpg')
  })
})

describe('MediaFileService', () => {
  it('重命名文件并同步库内路径', async () => {
    const id = insertFile('a.jpg', 'hello')
    const result = await service.rename(id, 'b.jpg')
    expect(result.file.fileName).toBe('b.jpg')
    expect(result.file.filePath.endsWith('b.jpg')).toBe(true)
    expect(readFileSync(result.file.filePath, 'utf8')).toBe('hello')
  })

  it('重命名可通过操作历史撤销', async () => {
    const id = insertFile('a.jpg', 'hello')
    await service.rename(id, 'b.jpg')
    const [entry] = history.list()
    expect(entry?.kind).toBe('rename')
    await service.undo(entry!.id)
    expect(repo.get(id)?.fileName).toBe('a.jpg')
    expect(readFileSync(path.join(dir, 'a.jpg'), 'utf8')).toBe('hello')
    expect(history.get(entry!.id)?.undone).toBe(true)
  })

  it('导出按模板复制，重名自动加序号', async () => {
    const id = insertFile('a.jpg', 'x')
    const target = path.join(dir, 'out')
    mkdirSync(target)
    writeFileSync(path.join(target, 'a.jpg'), 'existing')
    const result = await service.export([id], target, '{name}{ext}')
    expect(result.exported).toBe(1)
    expect(readFileSync(path.join(target, 'a (1).jpg'), 'utf8')).toBe('x')
  })

  it('移动更新库内路径，复制不改库', async () => {
    const id = insertFile('a.jpg', 'x')
    const target = path.join(dir, 'moved')
    mkdirSync(target)
    const moved = await service.transfer([id], 'move', target)
    expect(moved.affected).toBe(1)
    expect(repo.get(id)?.filePath).toBe(path.join(target, 'a.jpg'))
    expect(readFileSync(path.join(target, 'a.jpg'), 'utf8')).toBe('x')

    const copyTarget = path.join(dir, 'copied')
    mkdirSync(copyTarget)
    const copied = await service.transfer([id], 'copy', copyTarget)
    expect(copied.affected).toBe(1)
    expect(repo.get(id)?.filePath).toBe(path.join(target, 'a.jpg'))
    expect(readFileSync(path.join(copyTarget, 'a.jpg'), 'utf8')).toBe('x')
  })

  it('在文件夹中显示调用 shell 回调', () => {
    const id = insertFile('a.jpg')
    service.reveal(id)
    expect(shown).toHaveLength(1)
    expect(shown[0]?.endsWith('a.jpg')).toBe(true)
  })
})
