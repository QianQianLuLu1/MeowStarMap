import type { RendererPlugin } from '@shared/plugin-sdk'

/**
 * 内置插件加载器表（第一批静态装配）。
 * 键须与主进程内置清单的插件 name 一致；后续插件包化后改为动态发现。
 */
export const BUILTIN_RENDERER_PLUGINS: Record<string, () => Promise<RendererPlugin>> = {
  'meow-star-map.core-ui': async () => (await import('@plugins/core-ui/index')).plugin,
  'meow-star-map.example-extension': async () =>
    (await import('@plugins/example-extension/index')).plugin,
  'meow-star-map.custom-update-source': async () =>
    (await import('@plugins/custom-update-source/index')).plugin
}
