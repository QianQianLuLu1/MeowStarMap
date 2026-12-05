import type { MediaKind } from '../../shared/media/media-types'
import type { MediaSource } from '../../shared/media/path-classifier'

export interface ScanRootCandidate {
  path: string
  source: 'custom' | 'registry' | 'manual'
  exists: boolean
}

/** 扫描到的一条媒体记录（字段集合对齐 media_files 写入列） */
export interface ScannedMediaRow {
  filePath: string
  fileName: string
  fileType: MediaKind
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
  mediaSource: MediaSource
  thumbnail: string | null
}

/** 扫描 worker 的目录规格：官方相册豁免过滤，次级通道保留缓存/小图过滤 */
export interface ScanRootSpec {
  path: string
  exempt: boolean
  applyFilters: boolean
}

export interface ScanExistingEntry {
  path: string
  modifiedAt: string
}

export type ScanWorkerCommand =
  | {
      type: 'start'
      roots: ScanRootSpec[]
      incremental: boolean
      existing: ScanExistingEntry[]
    }
  | { type: 'stop' }
  | { type: 'ack'; id: number }
  | { type: 'dispose' }

export interface ScanProgressPayload {
  phase: 'discovering' | 'scanning'
  scanned: number
  found: number
  currentPath: string | null
}

export type ScanWorkerEvent =
  | { type: 'ready' }
  | { type: 'progress'; payload: ScanProgressPayload }
  | { type: 'batch'; id: number; rows: ScannedMediaRow[] }
  | {
      type: 'complete'
      result: { success: boolean; message: string; found: number; roots: string[] }
    }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string }

export const SCAN_BATCH_SIZE = 500
/** 每批落库后的短暂让出，避免连续批次占满 CPU/磁盘 */
export const SCAN_BATCH_PAUSE_MS = 20
export const MAX_SCAN_DEPTH = 15
export const SMALL_IMAGE_BYTES = 5 * 1024
