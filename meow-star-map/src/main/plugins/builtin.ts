import { validateManifest, type PluginManifest } from '../../shared/plugin-kernel/manifest'

/**
 * 内置插件清单（第一批：静态装配，随应用发行）。
 * core-ui 为默认 UI 插件：包办全部核心界面，内置且不可禁用。
 */
export const BUILTIN_PLUGINS: PluginManifest[] = [
  validateManifest({
    name: 'meow-star-map.core-ui',
    version: '3.0.0',
    kind: 'core-ui',
    type: 'renderer',
    description: '内置默认界面：图库默认 UI（内置插件，不可禁用）',
    engines: { meowStarMap: '^3.0.0' },
    slots: ['page', 'sidebar.entry', 'settings.section', 'gallery.view']
  }),
  validateManifest({
    name: 'meow-star-map.example-extension',
    version: '3.0.0',
    kind: 'extension',
    type: 'renderer',
    description: '示例扩展插件：演示运行时启停与热拔插',
    engines: { meowStarMap: '^3.0.0' },
    slots: ['page', 'sidebar.entry']
  }),
  validateManifest({
    name: 'meow-star-map.custom-update-source',
    version: '3.0.0',
    kind: 'extension',
    type: 'renderer',
    description: '自定义更新源：在「关于」中填写 https 更新元数据地址',
    engines: { meowStarMap: '^3.0.0' },
    slots: [],
    updateProviders: [{ id: 'custom', label: '自定义地址', configurable: true }]
  })
]
