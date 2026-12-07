import { nowIso } from '../../../shared/media/timestamp'
import type { SqliteDatabase } from '../sqlite'
import type { WriteExecutor } from '../write-executor'

export interface HistoryEntry {
  id: number
  kind: 'rename' | 'move'
  payload: Record<string, unknown>
  createdAt: string
  undone: boolean
}

interface HistoryRow {
  id: number
  kind: string
  payload: string
  created_at: string
  undone: number
}

export class HistoryRepository {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly writer: WriteExecutor
  ) {}

  async add(kind: 'rename' | 'move', payload: Record<string, unknown>): Promise<void> {
    await this.writer.execute(
      'INSERT INTO operation_history(kind, payload, created_at, undone) VALUES (?, ?, ?, 0)',
      [kind, JSON.stringify(payload), nowIso()]
    )
  }

  list(limit = 50): HistoryEntry[] {
    const rows = this.db
      .prepare<HistoryRow>(
        "SELECT id, kind, payload, created_at, undone FROM operation_history WHERE kind IN ('rename', 'move') ORDER BY id DESC LIMIT ?"
      )
      .all(Math.max(1, Math.min(200, limit)))
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind === 'move' ? 'move' : 'rename',
      payload: JSON.parse(row.payload) as Record<string, unknown>,
      createdAt: row.created_at,
      undone: row.undone === 1
    }))
  }

  get(id: number): HistoryEntry | null {
    const row = this.db
      .prepare<HistoryRow>(
        "SELECT id, kind, payload, created_at, undone FROM operation_history WHERE id = ? AND kind IN ('rename', 'move')"
      )
      .get(id)
    if (!row) return null
    return {
      id: row.id,
      kind: row.kind === 'move' ? 'move' : 'rename',
      payload: JSON.parse(row.payload) as Record<string, unknown>,
      createdAt: row.created_at,
      undone: row.undone === 1
    }
  }

  async markUndone(id: number): Promise<void> {
    await this.writer.execute('UPDATE operation_history SET undone = 1 WHERE id = ?', [id])
  }
}
