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
  },
  /** 原生全屏（用于幻灯片播放），ESC 由主进程退出全屏并广播回渲染层 */
  'window:set-fullscreen': {
    input: z.object({ fullscreen: z.boolean() }),
    output: z.object({ fullscreen: z.boolean() })
  },
  /** 把当前窗口打开的子窗口（插件独立窗口）置顶并聚焦 */
  'window:raise-popups': {
    input: z.void(),
    output: z.object({ raised: z.number() })
  }
}
