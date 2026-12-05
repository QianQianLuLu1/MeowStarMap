import type { z } from 'zod'

/** 通道契约：主进程按表校验入参/出参，渲染层按表派生类型 */
export interface ChannelContract<I extends z.ZodType, O extends z.ZodType> {
  input: I
  output: O
}

/** 所有契约调用统一走这一个 IPC 通道，通道名在信封内传递 */
export const CONTRACT_CALL = 'contract:call'
