import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface FakeWorker {
  killed: boolean
  posted: unknown[]
  on(event: string, handler: (...args: unknown[]) => void): void
  once(event: string, handler: (...args: unknown[]) => void): void
  postMessage(message: unknown): void
  kill(): void
  emit(event: string, ...args: unknown[]): void
}

const h = vi.hoisted(() => {
  const workers: Array<{
    killed: boolean
    posted: unknown[]
    handlers: Map<string, Array<(...args: unknown[]) => void>>
  }> = []
  /** fork 后是否自动上报 ready；超时用例置 false 模拟 worker 卡死 */
  const auto = { ready: true }

  function emit(
    worker: (typeof workers)[number],
    event: string,
    ...args: unknown[]
  ): void {
    for (const handler of [...(worker.handlers.get(event) ?? [])]) handler(...args)
  }

  function createWorker(): FakeWorker {
    const worker = { killed: false, posted: [] as unknown[], handlers: new Map() }
    workers.push(worker)
    return {
      killed: false,
      posted: worker.posted,
      on(event, handler) {
        const list = worker.handlers.get(event) ?? []
        list.push(handler)
        worker.handlers.set(event, list)
      },
      once(event, handler) {
        const wrapped = (...args: unknown[]): void => {
          const list = worker.handlers.get(event) ?? []
          const index = list.indexOf(wrapped)
          if (index >= 0) list.splice(index, 1)
          handler(...args)
        }
        const list = worker.handlers.get(event) ?? []
        list.push(wrapped)
        worker.handlers.set(event, list)
      },
      postMessage(message) {
        worker.posted.push(message)
      },
      kill() {
        worker.killed = true
        // 真实 utilityProcess 的 exit 是异步事件：微任务后触发，模拟同款时序
        queueMicrotask(() => emit(worker, 'exit', 0))
      },
      emit(event, ...args) {
        emit(worker, event, ...args)
      }
    }
  }

  return { workers, auto, createWorker }
})

vi.mock('electron', () => ({
  utilityProcess: {
    fork: vi.fn(() => {
      const worker = h.createWorker()
      if (h.auto.ready) {
        queueMicrotask(() => worker.emit('message', { type: 'ready' }))
      }
      return worker
    })
  }
}))

vi.mock('./roots', () => ({
  detectRootCandidates: vi.fn(async () => [
    { path: 'C:\\fake-root', source: 'custom' as const, exists: true }
  ]),
  resolveScanChannels: vi.fn((roots: string[]) => ({
    channels: [
      { path: roots[0] ?? 'C:\\fake-root', kind: 'custom' as const, exempt: false, applyFilters: false }
    ],
    officialRoots: [],
    missingRoots: []
  }))
}))

import { ScannerManager } from './scanner-manager'

const READY_TIMEOUT_MS = 15_000

function createManager(): ScannerManager {
  return new ScannerManager(
    {} as never,
    {} as never,
    'scan-worker.js',
    () => {},
    () => []
  )
}

describe('ScannerManager worker 生命周期', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    h.workers.length = 0
    h.auto.ready = true
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('worker 及时 ready：start 成功并下发 start 命令', async () => {
    const manager = createManager()
    const result = await manager.start({ incremental: false })
    expect(result).toEqual({ started: true })
    expect(h.workers).toHaveLength(1)
    const startCommand = h.workers[0]!.posted.find(
      (message) => (message as { type: string }).type === 'start'
    )
    expect(startCommand).toBeTruthy()
  })

  it('worker 启动超时：start 失败且终止卡死的 worker', async () => {
    h.auto.ready = false
    const manager = createManager()
    const promise = manager.start({ incremental: false })
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS)
    const result = await promise
    expect(result).toEqual({ started: false })
    expect(h.workers[0]!.killed).toBe(true)
  })

  it('超时后再次 start：重新拉起新 worker 并成功', async () => {
    h.auto.ready = false
    const manager = createManager()
    const first = manager.start({ incremental: false })
    await vi.advanceTimersByTimeAsync(READY_TIMEOUT_MS)
    expect(await first).toEqual({ started: false })
    expect(h.workers[0]!.killed).toBe(true)

    h.auto.ready = true
    const second = await manager.start({ incremental: false })
    expect(second).toEqual({ started: true })
    expect(h.workers).toHaveLength(2)
    const startCommand = h.workers[1]!.posted.find(
      (message) => (message as { type: string }).type === 'start'
    )
    expect(startCommand).toBeTruthy()
  })
})
