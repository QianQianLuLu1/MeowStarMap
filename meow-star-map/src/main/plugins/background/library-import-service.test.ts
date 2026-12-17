import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createNodeSqlite } from '../../database/__tests__/node-sqlite-adapter'
import { runMigrations } from '../../database/migrations'
import type { SqliteDatabase } from '../../database/sqlite'
import { PluginFilesService } from './files-service'
import { PluginLibraryImportService } from './library-import-service'
import { PluginLibraryService } from './library-service'

let db: SqliteDatabase
let root: string
let pluginRoot: string
let importDir: string
let files: PluginFilesService
let library: PluginLibraryService
let service: PluginLibraryImportService

beforeEach(() => {
  db = createNodeSqlite()
  runMigrations(db)
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-library-import-'))
  pluginRoot = path.join(root, 'plugin-files')
  importDir = path.join(root, 'library-import')
  files = new PluginFilesService(pluginRoot)
  library = new PluginLibraryService(db)
  service = new PluginLibraryImportService({
    db,
    writer: {
      execute: async (sql, params = []) => {
        const result = db.prepare(sql).run(...params)
        return { changes: result.changes, lastInsertRowid: result.lastInsertRowid }
      }
    },
    files,
    library,
    importDir,
    onChanged: () => {}
  })
  fs.mkdirSync(path.join(pluginRoot, 'share'), { recursive: true })
})

afterEach(() => {
  db.close()
  fs.rmSync(root, { recursive: true, force: true })
})

async function makeImage(rel: string, width = 2, color = '#ff0000'): Promise<string> {
  const target = path.join(pluginRoot, 'share', rel)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  await sharp({
    create: { width, height: 1, channels: 3, background: color }
  })
    .jpeg()
    .toFile(target)
  return target
}

function rows(): Array<Record<string, unknown>> {
  return db.prepare('SELECT * FROM media_files ORDER BY id').all() as Array<
    Record<string, unknown>
  >
}

describe('PluginLibraryImportService', () => {
  it('把暂存图片迁入图库并记录来源、标签与尺寸', async () => {
    const source = await makeImage('cache/photo.jpg')
    const result = await service.import('share', {
      items: [{ path: 'cache/photo.jpg', albumKey: 'custom:手机相册', tags: ['手机相册'] }]
    })

    expect(result.imported).toBe(1)
    const entry = result.items[0]!
    expect(entry.status).toBe('imported')
    expect(fs.existsSync(source)).toBe(false)
    expect(entry.item?.filePath.startsWith(importDir)).toBe(true)
    expect(entry.item?.width).toBe(2)
    expect(entry.item?.height).toBe(1)

    const [row] = rows()
    expect(row?.['album_key']).toBe('custom:手机相册')
    expect(row?.['album_type']).toBe('手机相册')
    expect(row?.['media_source']).toBe('plugin')
    expect(row?.['tags']).toBe('["手机相册"]')
    expect(row?.['sha256']).toMatch(/^[a-f0-9]{64}$/)
  })

  it('相同内容去重并清理暂存文件', async () => {
    const first = await makeImage('cache/a.jpg')
    await service.import('share', { items: [{ path: 'cache/a.jpg' }] })
    fs.copyFileSync(
      path.join(importDir, 'share', 'a.jpg'),
      first
    )

    const result = await service.import('share', { items: [{ path: 'cache/a.jpg' }] })
    expect(result.duplicates).toBe(1)
    expect(result.items[0]?.status).toBe('duplicate')
    expect(fs.existsSync(first)).toBe(false)
    expect(rows()).toHaveLength(1)
  })

  it('重名时追加序号，不覆盖已有文件', async () => {
    await makeImage('cache/photo.jpg', 2, '#ff0000')
    await service.import('share', { items: [{ path: 'cache/photo.jpg' }] })
    await makeImage('cache/photo.jpg', 3, '#00ff00')
    const second = await service.import('share', { items: [{ path: 'cache/photo.jpg' }] })

    expect(second.imported).toBe(1)
    const names = fs.readdirSync(path.join(importDir, 'share')).sort()
    expect(names).toEqual(['photo (2).jpg', 'photo.jpg'])
    expect(rows()).toHaveLength(2)
  })

  it('拒绝越界路径与非媒体文件，并保留暂存文件', async () => {
    fs.writeFileSync(path.join(pluginRoot, 'escape.jpg'), 'x')
    const text = path.join(pluginRoot, 'share', 'note.txt')
    fs.writeFileSync(text, 'not media')

    const result = await service.import('share', {
      items: [
        { path: '../escape.jpg' },
        { path: 'note.txt' }
      ]
    })

    expect(result.failed).toBe(2)
    expect(fs.existsSync(path.join(pluginRoot, 'escape.jpg'))).toBe(true)
    expect(fs.existsSync(text)).toBe(true)
    expect(rows()).toHaveLength(0)
  })

  it('sha256 不一致时失败且不移走源文件', async () => {
    const source = await makeImage('cache/hash.jpg')
    const result = await service.import('share', {
      items: [{ path: 'cache/hash.jpg', sha256: '0'.repeat(64) }]
    })

    expect(result.failed).toBe(1)
    expect(result.items[0]?.message).toContain('sha256')
    expect(fs.existsSync(source)).toBe(true)
    expect(rows()).toHaveLength(0)
  })

  it('removeSource=false 时复制入库并保留暂存文件', async () => {
    const source = await makeImage('cache/keep.jpg')
    const result = await service.import('share', {
      items: [{ path: 'cache/keep.jpg' }],
      removeSource: false
    })

    expect(result.imported).toBe(1)
    expect(fs.existsSync(source)).toBe(true)
    expect(rows()).toHaveLength(1)
  })

  it('不同插件并导入相同内容时仍然只入库一次', async () => {
    const source = await makeImage('cache/same.jpg')
    const other = path.join(pluginRoot, 'other', 'same.jpg')
    fs.mkdirSync(path.dirname(other), { recursive: true })
    fs.copyFileSync(source, other)

    const [first, second] = await Promise.all([
      service.import('share', { items: [{ path: 'cache/same.jpg' }] }),
      service.import('other', { items: [{ path: 'same.jpg' }] })
    ])

    expect(first.imported + second.imported).toBe(1)
    expect(first.duplicates + second.duplicates).toBe(1)
    expect(rows()).toHaveLength(1)
  })

  it.each([
    ['移入', true, 'cache/rollback-move.jpg'],
    ['复制', false, 'cache/rollback-copy.jpg']
  ] as const)('数据库写入失败时回滚%s入库，不留下孤儿文件', async (_label, removeSource, rel) => {
    const source = await makeImage(rel)
    const broken = new PluginLibraryImportService({
      db,
      writer: { execute: async () => Promise.reject(new Error('写入失败')) },
      files,
      library,
      importDir,
      onChanged: () => {}
    })

    const result = await broken.import('share', {
      items: [{ path: rel }],
      removeSource
    })

    expect(result.failed).toBe(1)
    expect(fs.existsSync(source)).toBe(true)
    expect(rows()).toHaveLength(0)
    const targetDir = path.join(importDir, 'share')
    expect(fs.existsSync(targetDir) ? fs.readdirSync(targetDir) : []).toEqual([])
  })

  it('空批次与超限批次直接报错', async () => {
    await expect(service.import('share', { items: [] })).rejects.toThrow('items')
    await expect(
      service.import('share', {
        items: Array.from({ length: 51 }, () => ({ path: 'cache/x.jpg' }))
      })
    ).rejects.toThrow('50')
  })
})
