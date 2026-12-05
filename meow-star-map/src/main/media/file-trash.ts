import fs from 'node:fs'
import fsp from 'node:fs/promises'

export type FileRemovalStatus = 'removed' | 'missing' | 'failed'

export interface FileRemovalResult {
  status: FileRemovalStatus
  /** 仅 status='failed' 时有值，供界面列出原因 */
  message?: string
}

const DEFAULT_RETRY_BACKOFF_MS = [50, 150]
/** 连续失败上限：触发后中止本轮，避免整盘只读/网络断开时对几千个文件反复重试 */
const CONSECUTIVE_FAILURE_LIMIT = 10

async function exists(target: string): Promise<boolean> {
  try {
    await fsp.access(target, fs.constants.F_OK)
    return true
  } catch {
    return false
  }
}

function isNotFound(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 文件移除器：默认移入系统回收站，失败重试有限次，连续失败熔断。
 *
 * 关键约束：**绝不把「移入系统回收站失败」降级成永久删除**。移不动就上报失败，
 * 由调用方保留数据库记录（用户看得见、可重试），静默 unlink 会直接丢失用户数据。
 * `skipSystemTrash` 是用户在界面上显式选择「跳过系统回收站」时的出路，
 * 用于可移动磁盘/网络盘这类系统回收站 API 必然失败的位置。
 */
export class FileRemover {
  private consecutiveFailures = 0
  aborted = false

  constructor(
    private readonly deps: {
      trashToSystem(filePath: string): Promise<void>
      skipSystemTrash: boolean
      retryBackoffMs?: number[]
    }
  ) {}

  async remove(filePath: string): Promise<FileRemovalResult> {
    if (this.aborted) {
      return { status: 'failed', message: '本轮已因连续失败中止' }
    }
    const backoff = this.deps.retryBackoffMs ?? DEFAULT_RETRY_BACKOFF_MS
    let lastMessage = '未知错误'

    for (let attempt = 0; attempt <= backoff.length; attempt += 1) {
      try {
        if (this.deps.skipSystemTrash) await fsp.unlink(filePath)
        else await this.deps.trashToSystem(filePath)
        this.consecutiveFailures = 0
        return { status: 'removed' }
      } catch (error) {
        if (isNotFound(error)) {
          this.consecutiveFailures = 0
          return { status: 'missing' }
        }
        lastMessage = error instanceof Error ? error.message : String(error)
        const waitMs = backoff[attempt]
        if (waitMs !== undefined) await sleep(waitMs)
      }
    }

    // 重试期间文件可能被其他流程移走：以最终存在性为准，避免把已成功计成失败
    if (!(await exists(filePath))) {
      this.consecutiveFailures = 0
      return { status: 'missing' }
    }
    this.consecutiveFailures += 1
    if (this.consecutiveFailures >= CONSECUTIVE_FAILURE_LIMIT) this.aborted = true
    return { status: 'failed', message: lastMessage }
  }
}
