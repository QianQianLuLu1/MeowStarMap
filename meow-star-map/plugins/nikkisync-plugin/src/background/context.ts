/** 宿主 hybrid 后台 ctx 的最小结构声明（与 docs/PLUGIN-DEVELOPMENT.md 对齐） */
export interface PluginManifest {
  name: string
  version: string
  [key: string]: unknown
}

export interface LibraryItem {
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

export interface LibraryCursor {
  updatedAt: string
  id: number
}

export interface LibraryPage {
  items: LibraryItem[]
  nextCursor: LibraryCursor | null
}

export interface HttpRequest {
  method: string
  url: string
  headers: Record<string, string>
  bodyBase64: string
  remoteAddress: string | null
}

export interface HttpResponse {
  status: number
  headers?: Record<string, string>
  body?: string
  bodyEncoding?: 'utf8' | 'base64'
  file?: string
}

export interface Socket {
  url: string
  headers: Record<string, string>
  send(data: string): void
  close(): void
  onMessage(listener: (data: string) => void): void
  onClose(listener: () => void): void
}

export interface PluginContext {
  manifest: PluginManifest
  log(level: 'info' | 'warn' | 'error', message: string): void
  handlers: {
    register(name: string, handler: (payload: unknown) => unknown | Promise<unknown>): void
  }
  events: {
    emit(name: string, payload?: unknown): void
  }
  task: {
    report(update: {
      label?: string
      percent?: number | null
      message?: string | null
      state?: 'running' | 'done' | 'error' | 'cancelled'
    }): void
    onCancel(listener: () => void): void
    isCancelled(): boolean
  }
  storage: {
    get<T = unknown>(key: string): Promise<T | null>
    set(key: string, value: unknown): Promise<void>
    remove(key: string): Promise<void>
  }
  tls: {
    identity(): Promise<{ fingerprintSha256: string; certificatePem: string }>
  }
  net: {
    serve(options: {
      port?: number
      onRequest?: (request: HttpRequest) => HttpResponse | Promise<HttpResponse>
      onWebSocket?: (socket: Socket) => void
    }): Promise<{ port: number; addresses: string[] }>
  }
  library: {
    list(input?: {
      cursor?: LibraryCursor
      limit?: number
      includeDeleted?: boolean
    }): Promise<LibraryPage>
  }
}
