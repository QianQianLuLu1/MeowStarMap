import { describe, expect, it, vi } from 'vitest'
import type { ScanComplete, ScannerStatus } from '../../shared/contracts/domains/scanner'
import { HOST_TASK_SOURCE } from '../../shared/contracts/domains/tasks'
import type { BackgroundTaskUpdate } from '../plugins/background/protocol'
import { TaskCenter } from './task-center'

function scannerStatus(overrides: Partial<ScannerStatus> = {}): ScannerStatus {
  return {
    status: 'running',
    phase: 'scanning',
    scanned: 120,
    found: 30,
    saved: 30,
    currentPath: null,
    roots: ['D:/Photos'],
    startedAt: new Date().toISOString(),
    finishedAt: null,
    message: null,
    ...overrides
  }
}

function createCenter(tasks: BackgroundTaskUpdate[] = []) {
  const broadcast = vi.fn()
  const stop = vi.fn(async () => ({ stopping: true as const }))
  const cancelTask = vi.fn()
  const dismissTask = vi.fn()
  const center = new TaskCenter({
    background: {
      listTasks: () => tasks,
      cancelTask,
      dismissTask
    },
    scanner: { stop },
    broadcast
  })
  return { center, broadcast, stop, cancelTask, dismissTask }
}

describe('统一任务中心', () => {
  it('合并插件任务与宿主扫描任务，并随扫描进度广播', () => {
    const pluginTask: BackgroundTaskUpdate = {
      plugin: 'nikki.decoder',
      label: '解码游戏照片',
      percent: 50,
      message: '1 / 2',
      state: 'running'
    }
    const { center, broadcast } = createCenter([pluginTask])
    center.onScannerProgress(scannerStatus())
    expect(broadcast).toHaveBeenLastCalledWith('plugins:task', {
      plugin: HOST_TASK_SOURCE,
      label: '扫描图库',
      percent: null,
      message: '已扫描 120 · 已保存 30',
      state: 'running'
    })
    expect(center.list()).toEqual([
      pluginTask,
      {
        plugin: HOST_TASK_SOURCE,
        label: '扫描图库',
        percent: null,
        message: '已扫描 120 · 已保存 30',
        state: 'running'
      }
    ])
  })

  it('扫描完成后从列表移除；失败任务保留并可关闭', () => {
    const { center, broadcast } = createCenter()
    center.onScannerProgress(scannerStatus())
    const done: ScanComplete = {
      success: true,
      message: '扫描完成',
      found: 3,
      saved: 3,
      roots: ['D:/Photos']
    }
    center.onScannerComplete(done)
    expect(broadcast).toHaveBeenLastCalledWith(
      'plugins:task',
      expect.objectContaining({ plugin: HOST_TASK_SOURCE, state: 'done' })
    )
    expect(center.list()).toEqual([])

    center.onScannerComplete({ ...done, success: false, message: '扫描失败' })
    expect(center.list()).toEqual([
      expect.objectContaining({ plugin: HOST_TASK_SOURCE, state: 'error', message: '扫描失败' })
    ])
    center.dismiss(HOST_TASK_SOURCE)
    expect(center.list()).toEqual([])
  })

  it('取消扫描任务调用 scanner.stop，取消插件任务转发后台管理器', () => {
    const { center, stop, cancelTask } = createCenter()
    center.cancel(HOST_TASK_SOURCE)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(cancelTask).not.toHaveBeenCalled()
    center.cancel('nikki.decoder')
    expect(cancelTask).toHaveBeenCalledWith('nikki.decoder')
  })
})
