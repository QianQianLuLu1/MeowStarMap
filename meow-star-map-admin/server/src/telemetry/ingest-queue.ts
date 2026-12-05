import type { Db } from '../db/index.js'
import { telemetryEvents } from '../db/schema.js'
import type { TelemetryEventInput } from '../contracts/telemetry.js'

export interface TelemetryQueuedEvent extends TelemetryEventInput {
  day: string
  receivedAt: number
}

export type TelemetryBatchSink = (rows: TelemetryQueuedEvent[]) => Promise<void>

export interface TelemetryQueueLog {
  warn(message: string, data?: Record<string, unknown>): void
  error(message: string, data?: Record<string, unknown>): void
}

export interface TelemetryIngestQueueOptions {
  /** 待落库条数上限；满了直接 429，宁可丢也不无限吃内存 */
  capacity?: number
  batchSize?: number
  log?: TelemetryQueueLog
}

export const TELEMETRY_QUEUE_CAPACITY = 2000
export const TELEMETRY_QUEUE_BATCH_SIZE = 50

/** MySQL 侧幂等：唯一键冲突静默忽略（重放/重试不重复计数） */
export function createTelemetrySink(db: Db): TelemetryBatchSink {
  return async (rows) => {
    if (rows.length === 0) return
    await db.insert(telemetryEvents).ignore().values(rows)
  }
}

/**
 * 埋点上报队列：请求线程只负责入队，单 worker 串行批量落库。
 * 上报入口不鉴权，靠「有界队列 + 溢出 429」做背压；落库失败只丢批次记日志。
 */
export class TelemetryIngestQueue {
  private readonly pending: TelemetryQueuedEvent[] = []
  private readonly capacity: number
  private readonly batchSize: number
  private readonly log: TelemetryQueueLog
  private active: Promise<void> | null = null
  private closed = false
  private dropped = 0

  constructor(
    private readonly sink: TelemetryBatchSink,
    options: TelemetryIngestQueueOptions = {}
  ) {
    this.capacity = Math.max(1, options.capacity ?? TELEMETRY_QUEUE_CAPACITY)
    this.batchSize = Math.max(1, options.batchSize ?? TELEMETRY_QUEUE_BATCH_SIZE)
    this.log = options.log ?? { warn: () => {}, error: () => {} }
  }

  /** 入队；队列满或已关闭返回 false（路由回 429，客户端静默丢弃） */
  enqueue(event: TelemetryQueuedEvent): boolean {
    if (this.closed || this.pending.length >= this.capacity) {
      this.dropped += 1
      // 丢弃日志限频，避免被打满时刷屏
      if (this.dropped === 1 || this.dropped % 100 === 0) {
        this.log.warn('埋点队列已满，丢弃上报', { dropped: this.dropped, capacity: this.capacity })
      }
      return false
    }
    this.pending.push(event)
    this.drain()
    return true
  }

  get size(): number {
    return this.pending.length
  }

  get droppedCount(): number {
    return this.dropped
  }

  /** 等队列排空（测试与关停前使用） */
  async whenIdle(): Promise<void> {
    while (this.active) {
      await this.active
    }
  }

  async close(): Promise<void> {
    this.closed = true
    await this.whenIdle()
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
      const batch = this.pending.splice(0, this.batchSize)
      try {
        await this.sink(batch)
      } catch (error) {
        // 落库失败不重试（重试由客户端下次上报覆盖），只记录批次大小
        this.log.error('埋点落库失败，批次已丢弃', {
          count: batch.length,
          error: String(error)
        })
      }
    }
  }
}
