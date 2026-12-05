import { z } from 'zod'

export const healthChannels = {
  /** 渲染层插件激活完成后的就绪心跳（主进程 watchdog 依此取消计时） */
  'health:ui-ready': {
    input: z.object({ plugin: z.string().min(1).max(128) }),
    output: z.object({ ok: z.boolean() })
  },
  /** 渲染层捕获到插件异常（ErrorBoundary / 激活失败） */
  'health:plugin-error': {
    input: z.object({
      plugin: z.string().min(1).max(128),
      message: z.string().max(2000)
    }),
    output: z.object({ action: z.enum(['disabled', 'rollback', 'none']) })
  }
}
