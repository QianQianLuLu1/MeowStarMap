export interface LibraryItem {
  id: number
  filePath: string
  fileType: string
  fileSize?: number
  modifiedAt: string
  accountUid?: string
  deleted?: boolean
  isMissing?: boolean
}

export interface LibraryCursor {
  updatedAt: string
  id: number
}

export type TaskState = 'running' | 'done' | 'error' | 'cancelled'

export interface TaskBridge {
  report?(update: {
    label?: string
    percent?: number | null
    message?: string | null
    state?: TaskState
  }): void
  onCancel?(listener: () => void): void
  isCancelled?(): boolean
}

export interface BackgroundContext {
  manifest: { name: string }
  log(level: 'info' | 'warn' | 'error', message: string): void
  handlers: {
    register(name: string, handler: (payload: unknown) => unknown | Promise<unknown>): void
  }
  library: {
    get(id: number): Promise<LibraryItem | null>
    getMany?(ids: number[]): Promise<LibraryItem[]>
    list?(input: { limit: number; cursor?: LibraryCursor }): Promise<{
      items: LibraryItem[]
      nextCursor: LibraryCursor | null
    }>
  }
  task?: TaskBridge
  notify?(message: string): void
  files?: {
    readBase64(path: string): Promise<string>
    writeBase64(path: string, dataBase64: string): Promise<void>
    remove(path: string): Promise<void>
  }
  storage?: {
    get(key: string): Promise<unknown>
    set(key: string, value: unknown): Promise<void>
    remove(key: string): Promise<void>
  }
}
