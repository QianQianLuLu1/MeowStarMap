import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { MediaListInput } from '../../../shared/contracts/domains/media'
import { createNodeSqlite } from '../__tests__/node-sqlite-adapter'
import { runMigrations } from '../migrations'
import type { SqliteDatabase } from '../sqlite'
import { createSyncWriter, type WriteExecutor } from '../write-executor'
import { CategoriesRepository } from './categories-repository'
import { ImportRootRepository } from './import-root-repository'
import { MediaRepository } from './media-repository'
import { SettingsRepository } from './settings-repository'

let db: SqliteDatabase
let writer: WriteExecutor
let seq = 0

beforeEach(() => {
  db = createNodeSqlite()
  runMigrations(db)
  writer = createSyncWriter(db)
  seq = 0
})

afterEach(() => {
  db.close()
})

function listInput(overrides: Partial<MediaListInput> = {}): MediaListInput {
  return {
    scope: 'all',
    trashOrigin: 'all',
    sortBy: 'createdAt',
    sortOrder: 'desc',
    accountUid: 'all',
    albumKey: 'all',
    keyword: '',
    sceneCategory: 'all',
    outfit: 'all',
    minRating: 0,
    favoriteOnly: false,
    categoryId: null,
    mediaSource: 'gallery',
    hideDuplicates: true,
    corrupted: 'all',
    missingOnly: false,
    ...overrides
  }
}

function insertMedia(overrides: Record<string, unknown> = {}): number {
  seq += 1
  const created = overrides['created_at'] ?? `2026-01-${String(seq).padStart(2, '0')} 00:00:00`
  const row = {
    file_path: `/photos/${seq}.jpg`,
    file_name: `${seq}.jpg`,
    file_type: 'image',
    file_ext: '.jpg',
    file_size: 1000 + seq,
    created_at: created,
    modified_at: created,
    source_path: '/photos',
    indexed_at: created,
    album_type: '游戏截图',
    album_key: 'screenshot',
    account_uid: '10086',
    media_source: 'game',
    ...overrides
  }
  const keys = Object.keys(row)
  const result = db
    .prepare(
      `INSERT INTO media_files(${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`
    )
    .run(...Object.values(row))
  return result.lastInsertRowid
}

describe('MediaRepository.list', () => {
  it('默认口径排除删除/重复/启动器缓存，并返回总数与类型计数', () => {
    const repo = new MediaRepository(db, writer)
    const a = insertMedia({ created_at: '2026-01-01 00:00:00' })
    const b = insertMedia({
      created_at: '2026-01-02 00:00:00',
      file_type: 'video',
      file_ext: '.mp4'
    })
    insertMedia({ created_at: '2026-01-03 00:00:00', media_source: 'launcher' })
    insertMedia({ created_at: '2026-01-04 00:00:00', is_deleted: 1 })
    insertMedia({ created_at: '2026-01-05 00:00:00', is_duplicate: 1 })
    const c = insertMedia({ created_at: '2026-01-06 00:00:00', media_source: 'cloud' })

    const result = repo.list(listInput({ page: 0, pageSize: 10 }))
    expect(result.files.map((file) => file.id)).toEqual([c, b, a])
    expect(result.total).toBe(3)
    expect(result.typeCounts).toEqual({ image: 2, video: 1 })
    expect(result.hasMore).toBe(false)
  })

  it('关键字匹配文件名/路径/标签/备注，大小写不敏感且 %_ 按字面量', () => {
    const repo = new MediaRepository(db, writer)
    insertMedia({ file_name: 'Nikki_Sunset.jpg', file_path: '/photos/Nikki_Sunset.jpg' })
    insertMedia({ file_name: 'beach.jpg', file_path: '/photos/beach.jpg', tags: '["海边","旅行"]' })
    insertMedia({ file_name: 'note.jpg', file_path: '/photos/note.jpg', notes: '拍到了彩虹' })

    const names = (keyword: string): string[] =>
      repo
        .list({ ...listInput(), keyword, pageSize: 100 })
        .files.map((file) => file.fileName)

    expect(names('nikki')).toEqual(['Nikki_Sunset.jpg'])
    expect(names('海边')).toEqual(['beach.jpg'])
    expect(names('彩虹')).toEqual(['note.jpg'])
    expect(names('photos/beach')).toEqual(['beach.jpg'])
    // LIKE 通配符按字面量处理
    expect(names('%')).toEqual([])
  })

  it('支持来源、相册、删除状态与损坏筛选', () => {
    const repo = new MediaRepository(db, writer)
    const launcher = insertMedia({ media_source: 'launcher', album_key: 'mallpic' })
    const deleted = insertMedia({ is_deleted: 1, deleted_at: '2026-02-01 00:00:00' })
    const corrupted = insertMedia({ is_corrupted: 1 })
    const target = insertMedia({ album_key: 'highquality' })

    expect(repo.list(listInput({ mediaSource: 'launcher' })).files.map((f) => f.id)).toEqual([
      launcher
    ])
    expect(repo.list(listInput({ scope: 'trash' })).files.map((f) => f.id)).toEqual([deleted])
    expect(repo.list(listInput({ corrupted: 'only' })).files.map((f) => f.id)).toEqual([corrupted])
    expect(repo.list(listInput({ corrupted: 'hide' })).files.map((f) => f.id)).not.toContain(
      corrupted
    )
    expect(repo.list(listInput({ albumKey: 'highquality' })).files.map((f) => f.id)).toEqual([
      target
    ])
  })

  it('收藏与分类筛选只返回命中项', () => {
    const repo = new MediaRepository(db, writer)
    const category = Number(
      db
        .prepare(
          "INSERT INTO categories(name, sort_order, is_system, created_at) VALUES ('角色', 1, 0, datetime('now'))"
        )
        .run().lastInsertRowid
    )
    const favorite = insertMedia({ is_favorite: 1 })
    const categorized = insertMedia({ category_id: category })
    const both = insertMedia({ is_favorite: 1, category_id: category })
    insertMedia()

    const ids = (overrides: Partial<MediaListInput>): number[] =>
      repo
        .list(listInput(overrides))
        .files.map((file) => file.id)
        .sort((x, y) => x - y)

    expect(ids({ favoriteOnly: true })).toEqual([favorite, both].sort((x, y) => x - y))
    expect(ids({ categoryId: category })).toEqual([categorized, both].sort((x, y) => x - y))
  })

  it('keyset 游标分页不重复不遗漏', () => {
    const repo = new MediaRepository(db, writer)
    const ids = Array.from({ length: 5 }, (_, index) =>
      insertMedia({ created_at: `2026-03-0${index + 1} 00:00:00` })
    ).reverse()

    const collected: number[] = []
    let cursor: MediaListInput['cursor'] = null
    for (let page = 0; page < 5; page += 1) {
      const result = repo.list(listInput({ pageSize: 2, cursor }))
      collected.push(...result.files.map((file) => file.id))
      if (!result.hasMore) break
      cursor = result.nextCursor
    }
    expect(collected).toEqual(ids)
  })

  it('升序排序与游标同样可用', () => {
    const repo = new MediaRepository(db, writer)
    const ids = Array.from({ length: 4 }, (_, index) =>
      insertMedia({ created_at: `2026-04-0${index + 1} 00:00:00` })
    )
    const first = repo.list(listInput({ sortOrder: 'asc', pageSize: 3 }))
    expect(first.files.map((file) => file.id)).toEqual(ids.slice(0, 3))
    expect(first.nextCursor).not.toBeNull()
    const second = repo.list(
      listInput({ sortOrder: 'asc', pageSize: 3, cursor: first.nextCursor })
    )
    expect(second.files.map((file) => file.id)).toEqual(ids.slice(3))
  })
})

describe('MediaRepository 写操作', () => {
  it('收藏/评分/分类更新与不存在报错', async () => {
    const repo = new MediaRepository(db, writer)
    const categories = new CategoriesRepository(db, writer)
    const id = insertMedia()
    const categoryId = await categories.create({ name: '旅行' })

    await repo.setFavorite(id, true)
    await repo.setRating(id, 5)
    await repo.setCategory(id, categoryId)
    await repo.setTags(id, ['旅行', '海边'])
    await repo.setNotes(id, '拍到了彩虹')

    const file = repo.get(id)
    expect(file?.isFavorite).toBe(true)
    expect(file?.rating).toBe(5)
    expect(file?.categoryId).toBe(categoryId)
    expect(file?.tags).toEqual(['旅行', '海边'])
    expect(file?.notes).toBe('拍到了彩虹')

    await expect(repo.setFavorite(9999, true)).rejects.toThrow('媒体不存在')
    await expect(repo.setCategory(id, 9999)).rejects.toThrow('分类不存在')
  })

  it('软删与恢复只影响目标状态', async () => {
    const repo = new MediaRepository(db, writer)
    const a = insertMedia()
    const b = insertMedia()

    expect(await repo.trash([a, b])).toBe(2)
    expect(repo.list(listInput()).files).toHaveLength(0)
    expect(repo.list(listInput({ scope: 'trash' })).files.map((f) => f.id)).toEqual([b, a])

    expect(await repo.trash([a])).toBe(0)
    expect(await repo.restore([a])).toBe(1)
    expect(repo.list(listInput()).files.map((f) => f.id)).toEqual([a])
  })

  it('软删写入带时区标记的 ISO 时间，重复删除不虚增计数', async () => {
    const repo = new MediaRepository(db, writer)
    const id = insertMedia()

    expect(await repo.trash([id])).toBe(1)
    const row = db
      .prepare<{ deleted_at: string; delete_origin: string }>(
        'SELECT deleted_at, delete_origin FROM media_files WHERE id = ?'
      )
      .get(id)
    expect(row?.deleted_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(row?.delete_origin).toBe('user')
    expect(repo.get(id)?.deletedAt).toBe(row?.deleted_at)
    expect(await repo.trash([id])).toBe(0)
  })

  it('存量无时区标记的时间按 UTC 归一，空来源归入用户删除', () => {
    const repo = new MediaRepository(db, writer)
    const id = insertMedia({
      created_at: '2026-01-01 00:00:00',
      is_deleted: 1,
      deleted_at: '2026-02-01 08:30:00'
    })

    const file = repo.get(id)
    expect(file?.createdAt).toBe('2026-01-01T00:00:00Z')
    expect(file?.deletedAt).toBe('2026-02-01T08:30:00Z')
    expect(file?.deleteOrigin).toBe('user')
  })

  it('回收站按来源分区：root 来源与用户删除互不混淆', () => {
    const repo = new MediaRepository(db, writer)
    const user = insertMedia({ is_deleted: 1, delete_origin: 'user' })
    const root = insertMedia({ is_deleted: 1, delete_origin: 'root' })
    const legacy = insertMedia({ is_deleted: 1 })

    const ids = (origin: 'all' | 'user' | 'root'): number[] =>
      repo
        .list(listInput({ scope: 'trash', trashOrigin: origin }))
        .files.map((file) => file.id)
        .sort((x, y) => x - y)

    expect(ids('user')).toEqual([user, legacy].sort((x, y) => x - y))
    expect(ids('root')).toEqual([root])
    expect(ids('all')).toEqual([user, root, legacy].sort((x, y) => x - y))
  })

  it('rating 为 NULL 时游标翻页不漏行（游标取列原值）', () => {
    const repo = new MediaRepository(db, writer)
    const ids = [insertMedia(), insertMedia({ rating: 3 }), insertMedia({ rating: 5 })]

    const collected: number[] = []
    let cursor: MediaListInput['cursor'] = null
    for (let page = 0; page < 5; page += 1) {
      const result = repo.list(listInput({ sortBy: 'rating', pageSize: 1, cursor }))
      collected.push(...result.files.map((file) => file.id))
      if (!result.hasMore) break
      cursor = result.nextCursor
    }
    expect(collected.sort((x, y) => x - y)).toEqual(ids.sort((x, y) => x - y))
  })

  it('清空集合排除 root 来源；hardDelete 与 listByPaths 按预期工作', async () => {
    const repo = new MediaRepository(db, writer)
    const user = insertMedia({ is_deleted: 1, delete_origin: 'user' })
    const root = insertMedia({ is_deleted: 1, delete_origin: 'root' })
    const target = insertMedia({ file_path: '/photos/variant.jpg' })

    expect(repo.listTrashIds()).toEqual([user])
    expect(repo.listByPaths(['/photos/variant.jpg']).map((row) => row.id)).toEqual([target])

    await repo.hardDelete([user, root])
    expect(repo.get(user)).toBeNull()
    expect(repo.get(root)).toBeNull()
    expect(repo.get(target)).not.toBeNull()
  })

  it('导入根软删与按前缀恢复：不误伤相邻目录、不复活用户删除', async () => {
    const repo = new MediaRepository(db, writer)
    const inside = insertMedia({ file_path: 'C:/Photos/a.jpg' })
    const nested = insertMedia({ file_path: 'c:\\photos\\sub\\b.jpg' })
    const sibling = insertMedia({ file_path: 'C:/Photos2/c.jpg' })
    const userDeleted = insertMedia({
      file_path: 'C:/Photos/user.jpg',
      is_deleted: 1,
      delete_origin: 'user'
    })

    expect(await repo.softDeleteByRootPath('C:\\Photos')).toBe(2)
    expect(repo.get(inside)?.deleteOrigin).toBe('root')
    expect(repo.get(nested)?.isDeleted).toBe(true)
    expect(repo.get(sibling)?.isDeleted).toBe(false)
    expect(repo.get(userDeleted)?.deleteOrigin).toBe('user')

    expect(await repo.restoreByRootPath('C:/Photos')).toBe(2)
    expect(repo.get(inside)?.isDeleted).toBe(false)
    expect(repo.get(userDeleted)?.isDeleted).toBe(true)

    expect(await repo.softDeleteByRootPath('C:/Photos')).toBe(2)
  })
})

describe('CategoriesRepository', () => {
  function insertSystemCategory(): number {
    const result = db
      .prepare(
        "INSERT INTO categories(name, sort_order, is_system, created_at) VALUES ('favorite', 7, 1, datetime('now'))"
      )
      .run()
    return result.lastInsertRowid
  }

  it('列表只返回用户分类', async () => {
    insertSystemCategory()
    const repo = new CategoriesRepository(db, writer)
    await repo.create({ name: '角色' })
    expect(repo.list().map((category) => category.name)).toEqual(['角色'])
  })

  it('创建/更新/删除并解除媒体与子分类引用', async () => {
    const repo = new CategoriesRepository(db, writer)
    const media = new MediaRepository(db, writer)
    const parent = await repo.create({ name: '父级' })
    const child = await repo.create({ name: '子级', parentId: parent })
    const mediaId = insertMedia({ category_id: child })

    await repo.update(child, { name: '子级改名', color: '#112233' })
    const updated = repo.list().find((category) => category.id === child)
    expect(updated?.name).toBe('子级改名')
    expect(updated?.color).toBe('#112233')

    await repo.delete(parent)
    const remaining = repo.list()
    expect(remaining.map((category) => category.id)).toEqual([child])
    expect(remaining[0]?.parentId).toBeNull()
    expect(media.get(mediaId)?.categoryId).toBe(child)
  })

  it('拒绝系统分类修改与父级成环', async () => {
    const repo = new CategoriesRepository(db, writer)
    const system = insertSystemCategory()
    await expect(repo.update(system, { name: 'x' })).rejects.toThrow('系统分类不可修改')

    const a = await repo.create({ name: 'A' })
    const b = await repo.create({ name: 'B', parentId: a })
    await expect(repo.update(a, { parentId: b })).rejects.toThrow('分类层级不能形成环')
  })

  it('重排写入 sort_order 与父级', async () => {
    const repo = new CategoriesRepository(db, writer)
    const a = await repo.create({ name: 'A' })
    const b = await repo.create({ name: 'B' })
    await repo.reorder([
      { id: a, sortOrder: 2, parentId: b },
      { id: b, sortOrder: 1 }
    ])
    const rows = repo.list()
    expect(rows.find((row) => row.id === a)).toMatchObject({ sortOrder: 2, parentId: b })
    expect(rows.find((row) => row.id === b)).toMatchObject({ sortOrder: 1, parentId: null })
  })
})

describe('SettingsRepository 与 ImportRootRepository', () => {
  it('设置读写与类型不符回退', async () => {
    const settings = new SettingsRepository(db, writer)
    expect(settings.get('missing', { a: 1 })).toEqual({ a: 1 })
    await settings.set('ui', { theme: 'soft-pink' })
    expect(settings.get('ui', { theme: 'default' })).toEqual({ theme: 'soft-pink' })

    await settings.set('broken', 42)
    expect(settings.get('broken', { theme: 'default' })).toEqual({ theme: 'default' })
  })

  it('导入根登记、禁用与删除', async () => {
    const roots = new ImportRootRepository(db, writer)
    await roots.add('D:\\Pictures')
    await roots.add('D:\\Pictures')
    expect(roots.list()).toHaveLength(1)
    expect(roots.listActivePaths()).toEqual(['D:\\Pictures'])

    await roots.setDisabled('D:\\Pictures', true)
    expect(roots.listActivePaths()).toEqual([])
    await roots.remove('D:\\Pictures')
    expect(roots.list()).toEqual([])
    await expect(roots.remove('D:\\Pictures')).rejects.toThrow('导入根不存在')
  })
})
