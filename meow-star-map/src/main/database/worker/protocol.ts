export interface DbStatement {
  sql: string
  params: unknown[]
}

export interface DbRunSummary {
  changes: number
  lastInsertRowid: number
}

/** 扫描批量入库行（结构对齐 media_files 列；扫描 worker 产出的子集） */
export interface DbMediaUpsertRow {
  filePath: string
  fileName: string
  fileType: 'image' | 'video'
  fileExt: string
  fileSize: number
  width: number | null
  height: number | null
  duration: number | null
  createdAt: string
  modifiedAt: string
  sourcePath: string
  indexedAt: string
  sceneCategory: string
  sceneTime: string
  outfit: string
  accountUid: string
  albumType: string
  albumKey: string
  mediaSource: 'game' | 'launcher' | 'cloud' | 'local_screenshot'
  thumbnail: string | null
}

export type DbWorkerCommand =
  | { type: 'execute'; id: number; dbPath: string; sql: string; params: unknown[] }
  | { type: 'transaction'; id: number; dbPath: string; statements: DbStatement[] }
  | { type: 'upsert-media'; id: number; dbPath: string; rows: DbMediaUpsertRow[] }
  | { type: 'dispose' }

export type DbWorkerEvent =
  | ({ type: 'result'; id: number } & DbRunSummary)
  | { type: 'results'; id: number; results: DbRunSummary[] }
  | { type: 'error'; id: number; message: string }
  | { type: 'log'; level: 'warn' | 'error'; message: string }
  | { type: 'disposed' }
