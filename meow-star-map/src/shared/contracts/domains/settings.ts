import { z } from 'zod'

export const WORKSPACE_SHORTCUT_IDS = [
  'core:gallery',
  'core:categories',
  'core:settings.profiles',
  'core:tasks',
  'core:sync',
  'core:trash',
  'core:settings.history',
  'core:settings.diagnostics',
  'core:settings.ai'
] as const

export const workspaceShortcutIdSchema = z.string().trim().min(1).max(128)
export type WorkspaceShortcutId = z.infer<typeof workspaceShortcutIdSchema>

export const DEFAULT_WORKSPACE_SHORTCUTS: WorkspaceShortcutId[] = [
  'core:gallery',
  'core:categories',
  'core:settings.profiles',
  'core:tasks'
]

/** 3.0 通用设置（存 app_settings；渲染层只认这一份结构） */
export const appSettingsSchema = z.object({
  autoScanOnLaunch: z.boolean(),
  /** 开机自启（仅打包态生效） */
  launchAtLogin: z.boolean(),
  /** 扫描弹层默认增量 */
  incrementalScan: z.boolean(),
  /** 导出默认目录；空串表示每次询问 */
  exportDir: z.string().max(4096),
  exportNamingPattern: z.string().max(120),
  fontSize: z.enum(['small', 'normal', 'large', 'xlarge']),
  /** 首页样式：大屏沉浸轮播 / 工作台（账号与大地图数据） */
  homeMode: z.enum(['bigscreen', 'workspace']),
  /** 大屏模式轮播图来源 */
  heroSource: z.enum(['default', 'random', 'custom']),
  /** 自定义轮播图媒体 id（最多 8 张） */
  heroCustomIds: z.array(z.number().int().positive()).max(8),
  /** 工作台快捷入口（最多 8 个，按数组顺序显示） */
  workspaceShortcuts: z.array(workspaceShortcutIdSchema).max(8)
})

export type AppSettings = z.infer<typeof appSettingsSchema>

export const DEFAULT_APP_SETTINGS: AppSettings = {
  autoScanOnLaunch: true,
  launchAtLogin: false,
  incrementalScan: true,
  exportDir: '',
  exportNamingPattern: '{name}{ext}',
  fontSize: 'normal',
  homeMode: 'bigscreen',
  heroSource: 'default',
  heroCustomIds: [],
  workspaceShortcuts: DEFAULT_WORKSPACE_SHORTCUTS
}

const SETTINGS_KEYS: Record<keyof AppSettings, string> = {
  autoScanOnLaunch: 'startup.autoScan',
  launchAtLogin: 'startup.launchAtLogin',
  incrementalScan: 'scan.incremental',
  exportDir: 'export.defaultDir',
  exportNamingPattern: 'export.namingPattern',
  fontSize: 'appearance.fontSize',
  homeMode: 'home.mode',
  heroSource: 'home.heroSource',
  heroCustomIds: 'home.heroCustomIds',
  workspaceShortcuts: 'home.workspaceShortcuts'
}

export function settingsKey(key: keyof AppSettings): string {
  return SETTINGS_KEYS[key]
}

export const settingsChannels = {
  'settings:get': {
    input: z.void(),
    output: appSettingsSchema
  },
  'settings:update': {
    input: appSettingsSchema.partial(),
    output: appSettingsSchema
  }
}
