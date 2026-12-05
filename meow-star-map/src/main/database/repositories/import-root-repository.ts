import type { SqliteDatabase } from '../sqlite'
import type { WriteExecutor } from '../write-executor'

export interface ImportRoot {
  id: number
  rootPath: string
  createdAt: string
  disabled: boolean
}

interface ImportRootRow {
  id: number
  root_path: string
  created_at: string
  disabled: number
}

export class ImportRootRepository {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly writer: WriteExecutor
  ) {}

  list(): ImportRoot[] {
    return this.db
      .prepare<ImportRootRow>(
        'SELECT id, root_path, created_at, disabled FROM import_roots ORDER BY id ASC'
      )
      .all()
      .map((row) => ({
        id: row.id,
        rootPath: row.root_path,
        createdAt: row.created_at,
        disabled: row.disabled === 1
      }))
  }

  listActivePaths(): string[] {
    return this.db
      .prepare<{ root_path: string }>(
        'SELECT root_path FROM import_roots WHERE disabled = 0 ORDER BY id ASC'
      )
      .all()
      .map((row) => row.root_path)
  }

  /** 登记导入根；已存在时返回 false（供界面区分「新增」与「已登记」） */
  async add(rootPath: string): Promise<boolean> {
    const result = await this.writer.execute(
      "INSERT OR IGNORE INTO import_roots(root_path, created_at, disabled) VALUES (?, datetime('now'), 0)",
      [rootPath]
    )
    return result.changes > 0
  }

  async setDisabled(rootPath: string, disabled: boolean): Promise<void> {
    const result = await this.writer.execute(
      'UPDATE import_roots SET disabled = ? WHERE root_path = ?',
      [disabled ? 1 : 0, rootPath]
    )
    if (result.changes === 0) throw new Error('导入根不存在')
  }

  async remove(rootPath: string): Promise<boolean> {
    const result = await this.writer.execute('DELETE FROM import_roots WHERE root_path = ?', [
      rootPath
    ])
    if (result.changes === 0) throw new Error('导入根不存在')
    return true
  }
}
