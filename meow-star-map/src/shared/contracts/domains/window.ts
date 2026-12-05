import { z } from 'zod'

/** 自绘标题栏的窗口控制；全部走契约通道，渲染层不直接持有 Electron 能力 */
export const windowChannels = {
  'window:get-state': {
    input: z.void(),
    output: z.object({ maximized: z.boolean() })
  },
  'window:minimize': {
    input: z.void(),
    output: z.object({ ok: z.literal(true) })
  },
  'window:toggle-maximize': {
    input: z.void(),
    output: z.object({ maximized: z.boolean() })
  },
  'window:close': {
    input: z.void(),
    output: z.object({ ok: z.literal(true) })
  }
}
