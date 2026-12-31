// @core-change: 后台插件新增宿主代查叠纸账号数据（paper.read）的消息协议。
import type { PluginManifest } from '../../../shared/plugin-kernel/manifest'

export type BackgroundClass = 'job' | 'scheduled' | 'service' | 'on-demand'

/** 兼容旧清单：scheduled 未声明 schedule 且仅用于 handler 的插件按 on-demand 处理 */
export function effectiveBackgroundMode(manifest: PluginManifest): {
  mode: BackgroundClass
  legacyScheduled?: boolean
} {
  const background = manifest.background
  if (!background) return { mode: 'service' }
  if (
    background.mode === 'scheduled' &&
    !background.schedule &&
    manifest.slots.includes('main.handlers') &&
    manifest.listeners.length === 0 &&
    !background.protocol
  ) {
    return { mode: 'on-demand', legacyScheduled: true }
  }
  return { mode: background.mode }
}

export interface BackgroundPluginDescriptor {
  name: string
  /** 后台入口绝对路径 */
  entry: string
  manifest: PluginManifest
}

export type BackgroundStorageOp = 'get' | 'set' | 'remove'

export interface BackgroundHttpRequest {
  method: string
  url: string
  headers: Record<string, string>
  bodyBase64: string
  remoteAddress: string | null
}

export interface BackgroundHttpResponse {
  status: number
  headers?: Record<string, string>
  body?: string
  bodyEncoding?: 'utf8' | 'base64'
  /** 已入库媒体文件；宿主负责 Range 与读取校验 */
  file?: string
  /** 请求宿主生成/读取媒体缩略图；插件不接触缓存路径 */
  thumbnail?: {
    mediaId: number
    quality?: 'low' | 'standard' | 'high'
  }
}

export type BackgroundFilesOp = 'list' | 'stat' | 'read' | 'write' | 'append' | 'remove'

export interface BackgroundPluginFile {
  name: string
  path: string
  type: 'file' | 'directory'
  size: number
}

export interface BackgroundPluginFileStat {
  type: 'file' | 'directory'
  size: number
  modifiedAt: string
}

export interface BackgroundLibraryCursor {
  /** COALESCE(updated_at, modified_at)，ISO 时间 */
  updatedAt: string
  id: number
}

export interface BackgroundLibraryListInput {
  cursor?: BackgroundLibraryCursor
  /** 默认 200，最大 500 */
  limit?: number
  includeDeleted?: boolean
}

export interface BackgroundLibraryItem {
  id: number
  filePath: string
  fileName: string
  fileType: string
  fileExt: string
  fileSize: number
  width: number | null
  height: number | null
  duration: number | null
  createdAt: string
  modifiedAt: string
  /** COALESCE(updated_at, modified_at) */
  updatedAt: string
  indexedAt: string
  sha256: string | null
  favorite: boolean
  rating: number
  tags: string[]
  notes: string
  albumKey: string
  sceneCategory: string | null
  accountUid: string
  mediaSource: string
  isDuplicate: boolean
  isMissing: boolean
  isCorrupted: boolean
  deleted: boolean
  deletedAt: string | null
  editorMetadata: string | null
  thumbnail: string | null
}

export interface BackgroundLibraryListResult {
  items: BackgroundLibraryItem[]
  nextCursor: BackgroundLibraryCursor | null
}

export interface BackgroundLibraryCount {
  total: number
  deleted: number
}

export interface BackgroundLibraryImportItem {
  /** plugin-files 内的相对路径（分块下载的暂存文件） */
  path: string
  /** 入库文件名；默认取源文件名，扩展名必须仍是图片/视频 */
  fileName?: string
  /** 期望的 sha256；宿主始终重算，不一致则单项失败 */
  sha256?: string
  tags?: string[]
  /** 稳定相册键；默认 unknown */
  albumKey?: string
  /** 写入 media_source 的来源标记；默认 plugin */
  source?: string
}

export interface BackgroundLibraryImportInput {
  items: BackgroundLibraryImportItem[]
  /** 默认 true：成功入库或判定重复后删除暂存源文件 */
  removeSource?: boolean
}

export interface BackgroundLibraryImportResultItem {
  path: string
  status: 'imported' | 'duplicate' | 'failed'
  mediaId?: number
  message?: string
  item?: BackgroundLibraryItem
}

export interface BackgroundLibraryImportResult {
  items: BackgroundLibraryImportResultItem[]
  imported: number
  duplicates: number
  failed: number
}

export type BackgroundTaskState = 'running' | 'done' | 'error' | 'cancelled'

export interface BackgroundIdentitySummary {
  publicKey: string
  fingerprint: string
}

export interface BackgroundWsEvent {
  connectionId: number
  event: 'open' | 'message' | 'close' | 'error'
  data?: string
  code?: number
  reason?: string
  reconnected?: boolean
  willRetry?: boolean
  message?: string
}

export interface BackgroundProbeSummary {
  version: 1
  probedAt: string
  interfaces: { kind: string }[]
  ipv4: {
    egress: 'public' | 'cgnat' | 'private' | 'unknown'
    udpAllowed: boolean
    mapping: string
    filtering: string
  }
  ipv6: {
    available: boolean
    outbound: boolean
    inbound: string
    prefixStable: boolean
  }
  quality: { rttMs?: number; jitterMs?: number; lossPct?: number }
  budget: {
    uploadedTodayBytes: number
    uploadedMonthBytes: number
    capMbps: number
    throttled: boolean
  }
  path: 'direct' | 'proxy' | 'vpn' | 'unknown'
  confidence: 'high' | 'medium' | 'low'
  reasons: string[]
}

export interface BackgroundPaperNotebookResult {
  loggedIn: boolean
  status?: number
  contentType?: string
  /** 原始响应体（可能是 JSON，也可能是 Snappy 压缩 JSON） */
  bodyBase64?: string
  error?: string
}

export interface BackgroundPaperSuitListResult {
  loggedIn: boolean
  status?: number
  /** 奇想手账套装列表接口原始 JSON 响应体 */
  bodyText?: string
  error?: string
}

export interface BackgroundTaskUpdate {
  plugin: string
  label: string
  percent: number | null
  message: string | null
  state: BackgroundTaskState
}

export type HostToRuntimeMessage =
  | { type: 'start'; plugin: BackgroundPluginDescriptor }
  | { type: 'stop'; name: string }
  | { type: 'handler-call'; id: number; plugin: string; name: string; payload?: unknown }
  | { type: 'task-cancel'; plugin: string }
  | { type: 'storage-result'; id: number; value?: unknown; error?: string }
  | {
      type: 'tls-result'
      id: number
      identity?: { fingerprintSha256: string; certificatePem: string }
      error?: string
    }
  | {
      type: 'server-result'
      requestId: number
      listenerId?: string
      port?: number
      addresses?: string[]
      error?: string
    }
  | { type: 'library-result'; id: number; value?: unknown; error?: string }
  | { type: 'files-result'; id: number; value?: unknown; error?: string }
  | {
      type: 'identity-result'
      id: number
      identity?: BackgroundIdentitySummary
      signature?: string
      error?: string
    }
  | { type: 'probe-result'; id: number; summary?: BackgroundProbeSummary; error?: string }
  | {
      type: 'paper-result'
      id: number
      value?: BackgroundPaperNotebookResult | BackgroundPaperSuitListResult
      error?: string
    }
  | { type: 'ws-open-result'; id: number; connectionId?: number; error?: string }
  | { type: 'ws-op-result'; id: number; error?: string }
  | { type: 'ws-event'; plugin: string; event: BackgroundWsEvent }
  | {
      type: 'http-request'
      id: number
      plugin: string
      listenerId: string
      request: BackgroundHttpRequest
    }
  | {
      type: 'ws-open'
      connectionId: number
      plugin: string
      listenerId: string
      url: string
      headers: Record<string, string>
    }
  | {
      type: 'ws-message'
      connectionId: number
      plugin: string
      listenerId: string
      data: string
    }
  | { type: 'ws-close'; connectionId: number; plugin: string; listenerId: string }
  | { type: 'dispose' }

export type RuntimeToHostMessage =
  | { type: 'activated'; plugin: string }
  | { type: 'ready' }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; plugin?: string; message: string }
  | { type: 'handlers'; plugin: string; names: string[] }
  | { type: 'handler-result'; id: number; value?: unknown; error?: string }
  | { type: 'task-update'; task: BackgroundTaskUpdate }
  | { type: 'notice'; plugin: string; message: string }
  | { type: 'plugin-event'; plugin: string; name: string; payload: unknown }
  | {
      type: 'storage-request'
      id: number
      plugin: string
      op: BackgroundStorageOp
      key?: string
      value?: unknown
    }
  | { type: 'tls-request'; id: number; plugin: string }
  | {
      type: 'server-start'
      requestId: number
      plugin: string
      listenerId: string
      port?: number
      browser?: boolean
      bind?: 'lan' | 'loopback'
      origins?: string[]
      strictPort?: boolean
    }
  | {
      type: 'library-request'
      id: number
      plugin: string
      op:
        | 'list'
        | 'get'
        | 'get-many'
        | 'count'
        | 'trash'
        | 'restore'
        | 'rename'
        | 'transfer'
        | 'import'
        | 'permanent-delete'
        | 'empty-trash'
      input?: unknown
    }
  | {
      type: 'files-request'
      id: number
      plugin: string
      op: BackgroundFilesOp
      path?: string
      dataBase64?: string
    }
  | {
      type: 'identity-request'
      id: number
      plugin: string
      op: 'summary' | 'sign'
      purpose?: string
      dataBase64?: string
    }
  | { type: 'probe-request'; id: number; plugin: string; force: boolean }
  | { type: 'paper-request'; id: number; plugin: string; op: 'notebook' | 'suit-list' }
  | { type: 'ws-open-request'; id: number; plugin: string; url: string }
  | { type: 'ws-send-request'; id: number; plugin: string; connectionId: number; data: string }
  | { type: 'ws-close-request'; id: number; plugin: string; connectionId: number }
  | {
      type: 'http-response'
      id: number
      plugin: string
      listenerId: string
      response: BackgroundHttpResponse
    }
  | { type: 'ws-send'; plugin: string; listenerId: string; connectionId: number; data: string }
  | { type: 'ws-close'; plugin: string; listenerId: string; connectionId: number }
  | { type: 'error'; plugin: string; message: string }
