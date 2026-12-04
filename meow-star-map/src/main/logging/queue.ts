export interface QueueTask {
  /** 仅用于丢弃/异常日志，不做业务判断 */
  label: string
  run: () => Promise<unknown>
}

export interface BoundedTaskQueueOptions {
  capacity?: number
  onDrop?: (task: QueueTask) => void
  onError?: (task: QueueTask, error: unknown) => void
}

/**
 * 有界串行任务队列：并发固定为 1，队列满时拒绝新任务（调用方自行记日志）。
 * 只服务 best-effort 的后台上报，不保证不丢；保证的是内存上限与顺序。
 */
export class BoundedTaskQueue {
  private readonly pending: QueueTask[] = []
  private readonly capacity: number
  private readonly onDrop?: (task: QueueTask) => void
  private readonly onError?: (task: QueueTask, error: unknown) => void
  private active: Promise<void> | null = null
  private dropped = 0

  constructor(options: BoundedTaskQueueOptions = {}) {
    this.capacity = Math.max(1, options.capacity ?? 8)
    this.onDrop = options.onDrop
    this.onError = options.onError
  }

  enqueue(task: QueueTask): boolean {
    if (this.pending.length >= this.capacity) {
      this.dropped += 1
      this.onDrop?.(task)
      return false
    }
    this.pending.push(task)
    this.drain()
    return true
  }

  get size(): number {
    return this.pending.length
  }

  get droppedCount(): number {
    return this.dropped
  }

  /** 等待队列彻底排空（测试与退出前使用） */
  async whenIdle(): Promise<void> {
    while (this.active) {
      await this.active
    }
  }

  private drain(): void {
    if (this.active) return
    this.active = this.run().finally(() => {
      this.active = null
      if (this.pending.length > 0) this.drain()
    })
  }

  private async run(): Promise<void> {
    while (this.pending.length > 0) {
      const task = this.pending.shift() as QueueTask
      try {
        await task.run()
      } catch (error) {
        this.onError?.(task, error)
      }
    }
  }
}
