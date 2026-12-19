/** 插件后台任务取消状态：取消只对当前这一轮 handler 生效。 */
export interface TaskCancellationState {
  cancelled: boolean
  active: number
}

/**
 * 进入一次 handler 调用。只有当前没有任何 handler 在跑时才视为新任务，
 * 重置上一轮遗留的 cancelled 标志；同一轮内并发调用不清除取消。
 */
export function beginHandlerTask(state: TaskCancellationState): void {
  if (state.active === 0) state.cancelled = false
  state.active += 1
}

export function endHandlerTask(state: TaskCancellationState): void {
  state.active = Math.max(0, state.active - 1)
}