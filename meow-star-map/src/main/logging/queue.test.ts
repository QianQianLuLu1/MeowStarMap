import { describe, expect, it, vi } from 'vitest'
import { BoundedTaskQueue } from './queue'

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('有界任务队列', () => {
  it('串行执行；队列满时拒绝新任务并记录丢弃', async () => {
    const gate = deferred()
    const executed: string[] = []
    const onDrop = vi.fn()
    const queue = new BoundedTaskQueue({ capacity: 2, onDrop })

    queue.enqueue({
      label: 'a',
      run: async () => {
        executed.push('a')
        await gate.promise
      }
    })
    queue.enqueue({ label: 'b', run: async () => void executed.push('b') })
    queue.enqueue({ label: 'c', run: async () => void executed.push('c') })
    // 队首 a 正在执行，b/c 占满 pending，d 必须被拒
    expect(queue.enqueue({ label: 'd', run: async () => void executed.push('d') })).toBe(false)
    expect(onDrop).toHaveBeenCalledWith(expect.objectContaining({ label: 'd' }))
    expect(queue.droppedCount).toBe(1)

    gate.resolve()
    await queue.whenIdle()
    expect(executed).toEqual(['a', 'b', 'c'])
  })

  it('单个任务异常被隔离，后续任务照常执行', async () => {
    const onError = vi.fn()
    const executed: string[] = []
    const queue = new BoundedTaskQueue({ onError })

    queue.enqueue({
      label: 'boom',
      run: async () => {
        throw new Error('network down')
      }
    })
    queue.enqueue({ label: 'ok', run: async () => void executed.push('ok') })
    await queue.whenIdle()

    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0]![0]).toMatchObject({ label: 'boom' })
    expect(executed).toEqual(['ok'])
  })
})
