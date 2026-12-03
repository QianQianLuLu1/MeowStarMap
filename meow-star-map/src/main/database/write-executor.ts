import type { SqliteDatabase } from './sqlite'

export interface WriteSummary {
  changes: number
  lastInsertRowid: number
}

export interface WriteStatement {
  sql: string
  params: unknown[]
}

export interface WriteExecutor {
  execute(sql: string, params?: unknown[]): Promise<WriteSummary>
  transaction(statements: WriteStatement[]): Promise<WriteSummary[]>
}

/** 未注入写 worker 时（测试 / 单测环境）降级为同步直写 */
export function createSyncWriter(db: SqliteDatabase): WriteExecutor {
  return {
    async execute(sql, params = []) {
      return db.prepare(sql).run(...params)
    },
    async transaction(statements) {
      db.exec('BEGIN')
      try {
        const results = statements.map((statement) =>
          db.prepare(statement.sql).run(...statement.params)
        )
        db.exec('COMMIT')
        return results
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    }
  }
}
