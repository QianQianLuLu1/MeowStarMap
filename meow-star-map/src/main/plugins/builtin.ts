import { validateManifest, type PluginManifest } from '../../shared/plugin-kernel/manifest'
import decoderManifest from '../../../plugins/nikki-decoder-plugin/manifest.json'

/**
 * 内置插件清单（静态装配，随应用发行）。
 * - core-ui：默认 UI 插件，包办全部核心界面；
 * - nikki.decoder：游戏照片参数解码器，主进程后台插件，清单直接取插件工程源文件。
 * 内置插件不可卸载、不可禁用。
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
  validateManifest(decoderManifest)
]

/** 内置后台插件的源工程（相对应用根目录）；打包副本由 scripts/build-builtin.mjs 生成 */
export const BUILTIN_BACKGROUND_SOURCES: Record<string, string> = {
  'nikki.decoder': 'plugins/nikki-decoder-plugin'
}
