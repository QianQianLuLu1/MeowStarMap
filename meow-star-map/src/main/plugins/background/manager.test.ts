import { afterEach, describe, expect, it, vi } from 'vitest'
import { validateManifest } from '../../../shared/plugin-kernel/manifest'

interface FakeWorker {
  mode: string
  messages: Array<Record<string, unknown>>
  disposed: boolean
  emit(message: Record<string, unknown>): void
  postMessage(message: Record<string, unknown>): void
  on(event: string, listener: (payload: unknown) => void): void
  kill(): void
}

const state = vi.hoisted(() => ({ workers: [] as FakeWorker[] }))

vi.mock('electron', () => ({
  utilityProcess: {
    fork: vi.fn((_path: string, args: string[]) => {
      let onMessage: ((payload: unknown) => void) | null = null
      const fake: FakeWorker = {
        mode: args[0] ?? '',
        messages: [],
        disposed: false,
        emit(message) {
          onMessage?.(message)
        },
        on(event, listener) {
          if (event === 'message') onMessage = listener
        },
        postMessage(message) {
          fake.messages.push(message)
          if (message.type === 'start') {
            const plugin = message.plugin as { name: string }
            setImmediate(() => fake.emit({ type: 'activated', plugin: plugin.name }))
          } else if (message.type === 'handler-call') {
            setImmediate(() =>
              fake.emit({
                type: 'handler-result',
                id: message.id,
                value: { handler: message.name }
              })
            )
          } else if (message.type === 'dispose') {
            fake.disposed = true
          }
        },
        kill: vi.fn()
      }
      state.workers.push(fake)
      setImmediate(() => fake.emit({ type: 'ready' }))
      return fake
    })
  }
}))

import { PluginBackgroundManager } from './manager'

function manifest() {
  return validateManifest({
    name: 'local.score-plugin',
    version: '1.0.0',
    kind: 'extension',
    type: 'hybrid',
    engines: { meowStarMap: '^3.0.0' },
    slots: ['main.handlers'],
    background: { mode: 'on-demand' }
  })
}

function createManager(idleMs = 30, onTask = vi.fn(), extra: Record<string, unknown> = {}) {
  return new PluginBackgroundManager({
    workerPath: 'runtime.js',
    resolveEntry: (_name: string, entry: string) => entry,
    getManifest: () => undefined,
    onTask,
    onPluginEvent: vi.fn(),
    log: vi.fn(),
    onDemandIdleMs: idleMs,
    ws: { forget: vi.fn() },
    ...extra
  } as never)
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

afterEach(() => {
  state.workers.length = 0
})

describe('on-demand 后台', () => {
  it('启动时不拉起进程，首次调用 handler 才启动并解析结果', async () => {
    const manager = createManager(500)
    const target = manifest()
    manager.start(target)
    expect(state.workers).toHaveLength(0)
    expect(manager.isRunning(target.name)).toBe(false)

    await expect(manager.callHandler(target.name, 'ping')).resolves.toEqual({ handler: 'ping' })
    expect(state.workers).toHaveLength(1)
    expect(state.workers[0]!.mode).toBe('on-demand')
    expect(manager.isRunning(target.name)).toBe(true)
    manager.dispose()
  })

  it('空闲后回收进程，下一次调用重新拉起', async () => {
    const manager = createManager(30)
    const target = manifest()
    manager.start(target)
    await manager.callHandler(target.name, 'first')
    const first = state.workers[0]!
    await sleep(80)
    expect(first.messages.some((message) => message.type === 'dispose')).toBe(true)
    expect(manager.isRunning(target.name)).toBe(false)

    await expect(manager.callHandler(target.name, 'second')).resolves.toEqual({
      handler: 'second'
    })
    expect(state.workers).toHaveLength(2)
    manager.dispose()
  })

  it('运行中的长任务阻止回收，结束后再回收', async () => {
    const manager = createManager(30)
    const target = manifest()
    manager.start(target)
    await manager.callHandler(target.name, 'start')
    const worker = state.workers[0]!
    worker.emit({
      type: 'task-update',
      task: {
        plugin: target.name,
        label: '评分',
        percent: 10,
        message: null,
        state: 'running'
      }
    })
    await sleep(80)
    expect(worker.disposed).toBe(false)

    worker.emit({
      type: 'task-update',
      task: {
        plugin: target.name,
        label: '评分',
        percent: 100,
        message: null,
        state: 'done'
      }
    })
    await sleep(80)
    expect(worker.messages.some((message) => message.type === 'dispose')).toBe(true)
    manager.dispose()
  })
})

describe('长任务列表与取消', () => {
  it('列出运行中与失败任务，完成移出列表，失败可由宿主关闭', async () => {
    const onTask = vi.fn()
    const manager = createManager(500, onTask)
    const target = manifest()
    manager.start(target)
    await manager.callHandler(target.name, 'start')
    const worker = state.workers[0]!

    worker.emit({
      type: 'task-update',
      task: {
        plugin: target.name,
        label: '解码',
        percent: 25,
        message: '1 / 4',
        state: 'running'
      }
    })
    expect(manager.listTasks()).toEqual([
      { plugin: target.name, label: '解码', percent: 25, message: '1 / 4', state: 'running' }
    ])
    expect(onTask).toHaveBeenLastCalledWith(
      expect.objectContaining({ plugin: target.name, state: 'running' })
    )

    worker.emit({
      type: 'task-update',
      task: {
        plugin: target.name,
        label: '解码',
        percent: 100,
        message: null,
        state: 'done'
      }
    })
    expect(manager.listTasks()).toEqual([])

    worker.emit({
      type: 'task-update',
      task: {
        plugin: target.name,
        label: '解码',
        percent: 40,
        message: '失败',
        state: 'error'
      }
    })
    expect(manager.listTasks()).toEqual([
      { plugin: target.name, label: '解码', percent: 40, message: '失败', state: 'error' }
    ])
    manager.dismissTask(target.name)
    expect(manager.listTasks()).toEqual([])
    manager.dispose()
  })

  it('取消运行中任务会发送取消信号并立即从列表移除', async () => {
    const onTask = vi.fn()
    const manager = createManager(500, onTask)
    const target = manifest()
    manager.start(target)
    await manager.callHandler(target.name, 'start')
    const worker = state.workers[0]!
    worker.emit({
      type: 'task-update',
      task: {
        plugin: target.name,
        label: '解码',
        percent: 10,
        message: null,
        state: 'running'
      }
    })
    manager.cancelTask(target.name)
    expect(worker.messages.some((message) => message.type === 'task-cancel')).toBe(true)
    expect(manager.listTasks()).toEqual([])
    expect(onTask).toHaveBeenLastCalledWith({
      plugin: target.name,
      label: '解码',
      percent: 10,
      message: '已取消',
      state: 'cancelled'
    })
    manager.dispose()
  })
})

describe('paper 宿主代查', () => {
  function paperManifest(permissions: string[] = ['paper.read']) {
    return validateManifest({
      name: 'local.archive-plugin',
      version: '1.0.0',
      kind: 'extension',
      type: 'main-process',
      engines: { meowStarMap: '^3.0.0' },
      slots: ['main.handlers'],
      permissions,
      background: { mode: 'on-demand' }
    })
  }

  it('校验 paper.read 权限并把宿主结果回传给插件', async () => {
    const notebook = vi.fn(async () => ({ loggedIn: true, status: 200, bodyBase64: 'Zm9v' }))
    const suitList = vi.fn(async () => ({ loggedIn: true, status: 200, bodyText: '{}' }))
    const target = paperManifest()
    const manager = createManager(500, vi.fn(), {
      getManifest: (name: string) => (name === target.name ? target : undefined),
      paper: { notebook, suitList }
    })
    manager.start(target)
    await manager.callHandler(target.name, 'ping')
    const worker = state.workers[0]!

    worker.emit({ type: 'paper-request', id: 7, plugin: target.name, op: 'notebook' })
    await sleep(10)
    worker.emit({ type: 'paper-request', id: 8, plugin: target.name, op: 'suit-list' })
    await sleep(10)

    expect(notebook).toHaveBeenCalledTimes(1)
    expect(suitList).toHaveBeenCalledTimes(1)
    expect(worker.messages).toContainEqual({
      type: 'paper-result',
      id: 7,
      value: { loggedIn: true, status: 200, bodyBase64: 'Zm9v' }
    })
    expect(worker.messages).toContainEqual({
      type: 'paper-result',
      id: 8,
      value: { loggedIn: true, status: 200, bodyText: '{}' }
    })
    manager.dispose()
  })

  it('未声明 paper.read 时拒绝且不调用宿主账号服务', async () => {
    const notebook = vi.fn(async () => ({ loggedIn: true }))
    const target = paperManifest([])
    const manager = createManager(500, vi.fn(), {
      getManifest: (name: string) => (name === target.name ? target : undefined),
      paper: { notebook, suitList: vi.fn(async () => ({ loggedIn: true })) }
    })
    manager.start(target)
    await manager.callHandler(target.name, 'ping')
    const worker = state.workers[0]!

    worker.emit({ type: 'paper-request', id: 9, plugin: target.name, op: 'notebook' })
    await sleep(10)

    expect(notebook).not.toHaveBeenCalled()
    expect(worker.messages).toContainEqual({
      type: 'paper-result',
      id: 9,
      error: '插件未声明 paper.read 权限'
    })
    manager.dispose()
  })
})
