import { DatabaseSync } from 'node:sqlite'
import type { SqliteDatabase, SqliteStatement } from '../sqlite'

/** 测试适配器：用 Node 内置 node:sqlite 提供与 better-sqlite3 相同的最小接口 */
export function createNodeSqlite(): SqliteDatabase & { raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:')
  return {
    raw,
    exec(sql: string) {
      raw.exec(sql)
    },
    prepare<Row = unknown>(sql: string): SqliteStatement<Row> {
      const statement = raw.prepare(sql)
      return {
        all(...params: unknown[]): Row[] {
          return statement.all(...(params as never[])) as Row[]
        },
        get(...params: unknown[]): Row | undefined {
          return statement.get(...(params as never[])) as Row | undefined
        },
        run(...params: unknown[]) {
          const result = statement.run(...(params as never[]))
          return {
            changes: Number(result.changes),
            lastInsertRowid: Number(result.lastInsertRowid)
          }
        }
      }
    },
    pragma(source: string) {
      return raw.prepare(`PRAGMA ${source}`).all()
    },
    close() {
      raw.close()
    }
  }
}
