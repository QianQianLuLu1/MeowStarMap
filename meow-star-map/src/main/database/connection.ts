import fs from 'node:fs'
import path from 'node:path'
import { DatabaseError } from './errors'
import { runMigrations } from './migrations'
import { applyPragmas, type SqliteDatabase } from './sqlite'

type BetterSqlite3Module = typeof import('better-sqlite3')

/** 与旧版一致：{userData}/database/meow_star_map.db，升级即在同一文件上做加法迁移 */
export function resolveDatabasePath(userDataDir: string): string {
  return path.join(userDataDir, 'database', 'meow_star_map.db')
}

export class DatabaseManager {
  private connection: SqliteDatabase | null = null

  constructor(
    readonly dbPath: string,
    private readonly log: (message: string) => void = () => {}
  ) {}

  get db(): SqliteDatabase {
    if (!this.connection) throw new DatabaseError('query', '数据库尚未初始化')
    return this.connection
  }

  get isOpen(): boolean {
    return this.connection !== null
  }

  async open(): Promise<void> {
    if (this.connection) return
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true })

    let raw: SqliteDatabase
    try {
      // 惰性加载：ABI 不匹配等原生模块错误可被启动流程捕获，而不是模块加载期静默崩溃
      const mod = await import('better-sqlite3')
      const ctor = (typeof mod === 'function' ? mod : mod.default) as BetterSqlite3Module
      raw = new ctor(this.dbPath) as unknown as SqliteDatabase
    } catch (error) {
      throw new DatabaseError('open', '数据库打开失败（原生模块或文件不可用）', { cause: error })
    }

    try {
      applyPragmas(raw)
      this.assertIntegrity(raw)
      runMigrations(raw)
    } catch (error) {
      try {
        raw.close()
      } catch {
        // 保留原始错误
      }
      throw error
    }

    this.connection = raw
    this.log(`[db] opened ${this.dbPath}`)
  }

  close(): void {
    const db = this.connection
    if (!db) return
    this.connection = null
    try {
      db.pragma('wal_checkpoint(PASSIVE)')
    } catch {
      // checkpoint 失败不阻塞退出
    }
    try {
      db.close()
    } catch {
      // 已关闭或宿主回收时忽略
    }
  }

  private assertIntegrity(db: SqliteDatabase): void {
    const rows = db.pragma('quick_check') as Array<Record<string, unknown>>
    const value = rows[0]?.['quick_check']
    if (value !== 'ok') {
      throw new DatabaseError('integrity', '数据库完整性校验失败，请先备份并修复数据库文件')
    }
  }
}
