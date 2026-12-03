import type { SqliteDatabase } from '../sqlite'
import type { WriteExecutor } from '../write-executor'

function isCompatible<T>(fallback: T, value: unknown): value is T {
  if (Array.isArray(fallback)) return Array.isArray(value)
  if (fallback !== null && typeof fallback === 'object') {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
  }
  return typeof value === typeof fallback
}

/** app_settings 键值仓储：值为 JSON 文本，类型不符时回退默认值（与旧版口径一致） */
export class SettingsRepository {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly writer: WriteExecutor
  ) {}

  get<T>(key: string, fallback: T): T {
    const row = this.db
      .prepare<{ value: string }>('SELECT value FROM app_settings WHERE key = ?')
      .get(key)
    if (!row) return fallback
    try {
      const parsed: unknown = JSON.parse(row.value)
      return isCompatible(fallback, parsed) ? parsed : fallback
    } catch {
      return fallback
    }
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.writer.execute(
      'INSERT INTO app_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, JSON.stringify(value)]
    )
  }
}
