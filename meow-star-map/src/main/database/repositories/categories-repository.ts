import type { CategoryDto } from '../../../shared/contracts/domains/categories'
import type { SqliteDatabase } from '../sqlite'
import type { WriteExecutor, WriteStatement } from '../write-executor'

interface CategoryRow {
  id: number
  name: string
  icon: string | null
  color: string | null
  sort_order: number
  parent_id: number | null
  created_at: string
}

interface CategoryPatch {
  name?: string
  icon?: string | null
  color?: string | null
  parentId?: number | null
}

const PATCH_COLUMNS: Record<keyof CategoryPatch, string> = {
  name: 'name',
  icon: 'icon',
  color: 'color',
  parentId: 'parent_id'
}

export class CategoriesRepository {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly writer: WriteExecutor
  ) {}

  list(): CategoryDto[] {
    const rows = this.db
      .prepare<CategoryRow>(
        'SELECT id, name, icon, color, sort_order, parent_id, created_at FROM categories WHERE is_system = 0 ORDER BY sort_order ASC, id ASC'
      )
      .all()
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      icon: row.icon,
      color: row.color,
      sortOrder: row.sort_order,
      parentId: row.parent_id,
      createdAt: row.created_at
    }))
  }

  async create(input: {
    name: string
    icon?: string
    color?: string
    parentId?: number
  }): Promise<number> {
    if (input.parentId !== undefined) this.assertParent(null, input.parentId)
    const row = this.db
      .prepare<{ next: number }>('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM categories')
      .get()
    const result = await this.writer.execute(
      "INSERT INTO categories(name, icon, color, sort_order, parent_id, is_system, created_at) VALUES (?, ?, ?, ?, ?, 0, datetime('now'))",
      [
        input.name,
        input.icon ?? null,
        input.color ?? null,
        row?.next ?? 1,
        input.parentId ?? null
      ]
    )
    return result.lastInsertRowid
  }

  async update(id: number, patch: CategoryPatch): Promise<void> {
    this.assertEditable(id)
    if (patch.parentId !== undefined) this.assertParent(id, patch.parentId)

    const sets: string[] = []
    const params: unknown[] = []
    for (const key of Object.keys(PATCH_COLUMNS) as (keyof CategoryPatch)[]) {
      const value = patch[key]
      if (value === undefined) continue
      sets.push(`${PATCH_COLUMNS[key]} = ?`)
      params.push(value)
    }
    params.push(id)
    const result = await this.writer.execute(
      `UPDATE categories SET ${sets.join(', ')} WHERE id = ? AND is_system = 0`,
      params
    )
    if (result.changes === 0) throw new Error('分类不存在')
  }

  async delete(id: number): Promise<void> {
    this.assertEditable(id)
    const statements: WriteStatement[] = [
      { sql: 'UPDATE categories SET parent_id = NULL WHERE parent_id = ?', params: [id] },
      { sql: 'UPDATE media_files SET category_id = NULL WHERE category_id = ?', params: [id] },
      { sql: 'DELETE FROM categories WHERE id = ? AND is_system = 0', params: [id] }
    ]
    await this.writer.transaction(statements)
  }

  async reorder(items: { id: number; sortOrder: number; parentId?: number | null }[]): Promise<void> {
    for (const item of items) {
      if (item.parentId !== undefined) this.assertParent(item.id, item.parentId)
    }
    const statements: WriteStatement[] = items.map((item) =>
      item.parentId === undefined
        ? { sql: 'UPDATE categories SET sort_order = ? WHERE id = ? AND is_system = 0', params: [item.sortOrder, item.id] }
        : {
            sql: 'UPDATE categories SET sort_order = ?, parent_id = ? WHERE id = ? AND is_system = 0',
            params: [item.sortOrder, item.parentId, item.id]
          }
    )
    await this.writer.transaction(statements)
  }

  private assertEditable(id: number): void {
    const row = this.db
      .prepare<{ is_system: number }>('SELECT is_system FROM categories WHERE id = ?')
      .get(id)
    if (!row) throw new Error('分类不存在')
    if (row.is_system === 1) throw new Error('系统分类不可修改')
  }

  private assertParent(selfId: number | null, parentId: number | null): void {
    if (parentId === null) return
    if (selfId !== null && parentId === selfId) throw new Error('分类不能作为自己的父级')
    const parent = this.db
      .prepare<{ is_system: number }>('SELECT is_system FROM categories WHERE id = ?')
      .get(parentId)
    if (!parent) throw new Error('父级分类不存在')
    if (parent.is_system === 1) throw new Error('不能挂到系统分类下')
    if (selfId === null) return

    // 防环：沿父链上溯，命中自身即拒绝
    let cursor: number | null = parentId
    for (let depth = 0; depth < 100 && cursor !== null; depth += 1) {
      const row: { parent_id: number | null } | undefined = this.db
        .prepare<{ parent_id: number | null }>('SELECT parent_id FROM categories WHERE id = ?')
        .get(cursor)
      if (!row) return
      if (row.parent_id === selfId) throw new Error('分类层级不能形成环')
      cursor = row.parent_id
    }
  }
}
