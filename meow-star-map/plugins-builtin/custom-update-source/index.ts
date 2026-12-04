import { validateManifest } from '@shared/plugin-kernel/manifest'
import type { RendererPlugin } from '@shared/plugin-sdk'

/**
 * 自定义更新源插件：本身不渲染界面，只声明一个可配置的更新源。
 * 地址在「关于」页填写（持久化后覆盖 manifest 初始值），检查/下载/校验仍由主进程完成。
 */
export const plugin: RendererPlugin = {
  manifest: validateManifest({
    name: 'meow-star-map.custom-update-source',
    version: '0.1.0',
    kind: 'extension',
    type: 'renderer',
    description: '自定义更新源：在「关于」中填写 https 更新元数据地址',
    engines: { meowStarMap: '^0.1.0' },
    slots: [],
    updateProviders: [{ id: 'custom', label: '自定义地址', configurable: true }]
  }),
  activate() {}
}
