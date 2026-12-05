import fs from 'node:fs'
import path from 'node:path'
import { importLegacyDatabase, type LegacyImportReport } from './legacy-import'
import type { SqliteDatabase } from './sqlite'

export interface LegacyImportRunOptions {
  /** %APPDATA%（旧版 wxnn 数据目录所在父目录） */
  appDataPath: string
  /** 当前应用 userData（快照/报告/标记落地位置） */
  userDataPath: string
  db: SqliteDatabase
  /** 打包态或显式 MSM_LEGACY_IMPORT=1 时才执行，避免 dev 调试误合并 */
  enabled: boolean
  log: (message: string) => void
}

interface ImportState {
  sourcePath: string
  size: number
  mtimeMs: number
  importedAt: string
}

/** 旧版 A 代（wxnn-photo-manager）数据库位置；不存在返回 null */
export function resolveLegacyWxnnDbPath(appDataPath: string): string | null {
  const candidate = path.join(appDataPath, 'wxnn-photo-manager', 'database', 'wxnn_photo_manager.db')
  try {
    return fs.statSync(candidate).isFile() ? candidate : null
  } catch {
    return null
  }
}

function readState(statePath: string): ImportState | null {
  try {
    return JSON.parse(fs.readFileSync(statePath, 'utf8')) as ImportState
  } catch {
    return null
  }
}

function sqlString(value: string): string {
  return `'${value.replace(/\\/g, '/').replace(/'/g, "''")}'`
}

/**
 * 启动时自动合并旧版 wxnn 数据：源库先快照到 userData/legacy，目标库先备份，
 * 合并后写报告与幂等状态（源库 size/mtime 未变则跳过）。任何失败只记录日志，不阻塞启动。
 */
export function runLegacyImportOnStartup(options: LegacyImportRunOptions): LegacyImportReport | null {
  if (!options.enabled) return null
  const source = resolveLegacyWxnnDbPath(options.appDataPath)
  if (!source) return null

  try {
    const stats = fs.statSync(source)
    const legacyDir = path.join(options.userDataPath, 'legacy')
    const statePath = path.join(legacyDir, 'import-state.json')
    const state = readState(statePath)
    if (
      state &&
      state.sourcePath === source &&
      state.size === stats.size &&
      state.mtimeMs === stats.mtimeMs
    ) {
      options.log('[legacy] 旧版数据未变化，跳过合并')
      return null
    }

    fs.mkdirSync(legacyDir, { recursive: true })
    const snapshot = path.join(legacyDir, 'wxnn_photo_manager.db')
    fs.copyFileSync(source, snapshot)
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(`${source}${suffix}`)) {
        fs.copyFileSync(`${source}${suffix}`, `${snapshot}${suffix}`)
      }
    }

    // 目标库先做一致性备份（VACUUM INTO 产出独立快照，含 WAL 已提交内容）
    const backupDir = path.join(options.userDataPath, 'backups')
    fs.mkdirSync(backupDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    options.db.exec(`VACUUM INTO ${sqlString(path.join(backupDir, `legacy-backup-${stamp}.db`))}`)

    const report = importLegacyDatabase(options.db, snapshot)

    const logsDir = path.join(options.userDataPath, 'logs')
    fs.mkdirSync(logsDir, { recursive: true })
    fs.writeFileSync(
      path.join(logsDir, 'legacy-import-report.json'),
      `${JSON.stringify({ importedAt: new Date().toISOString(), ...report }, null, 2)}\n`,
      'utf8'
    )
    const nextState: ImportState = {
      sourcePath: source,
      size: stats.size,
      mtimeMs: stats.mtimeMs,
      importedAt: new Date().toISOString()
    }
    fs.writeFileSync(statePath, `${JSON.stringify(nextState, null, 2)}\n`, 'utf8')

    options.log(
      `[legacy] 已合并旧版数据：新增 ${report.totals.imported}、合并 ${report.totals.merged}、` +
        `跳过 ${report.totals.skipped}、错误 ${report.totals.errors}`
    )
    return report
  } catch (error) {
    options.log(`[legacy] 旧版数据合并失败（不影响启动）：${String(error)}`)
    return null
  }
}
