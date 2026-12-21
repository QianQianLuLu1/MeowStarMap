import { describe, expect, it } from 'vitest'
import { beginHandlerTask, endHandlerTask, type TaskCancellationState } from './task-state'

describe('插件后台任务取消状态', () => {
  it('取消并完成一个任务后，下一个任务开始时重置取消标志（正常）', () => {
    const state: TaskCancellationState = { cancelled: false, active: 0 }
    beginHandlerTask(state)
    state.cancelled = true
    endHandlerTask(state)
    beginHandlerTask(state)
    expect(state.cancelled).toBe(false)
    endHandlerTask(state)
  })

  it('同一任务内并发调用 handler 时不会提前清除取消标志（边界）', () => {
    const state: TaskCancellationState = { cancelled: false, active: 0 }
    beginHandlerTask(state)
    state.cancelled = true
    beginHandlerTask(state)
    expect(state.cancelled).toBe(true)
    endHandlerTask(state)
    expect(state.cancelled).toBe(true)
    endHandlerTask(state)
    beginHandlerTask(state)
    expect(state.cancelled).toBe(false)
    endHandlerTask(state)
  })

  it('多余结束不会让活跃计数变成负数（异常）', () => {
    const state: TaskCancellationState = { cancelled: true, active: 0 }
    endHandlerTask(state)
    expect(state.active).toBe(0)
    beginHandlerTask(state)
    expect(state.cancelled).toBe(false)
    endHandlerTask(state)
    expect(state.active).toBe(0)
  })
})