import { z } from 'zod'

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
  fontSize: z.enum(['small', 'normal', 'large', 'xlarge'])
})

export type AppSettings = z.infer<typeof appSettingsSchema>

export const DEFAULT_APP_SETTINGS: AppSettings = {
  autoScanOnLaunch: false,
  launchAtLogin: false,
  incrementalScan: true,
  exportDir: '',
  exportNamingPattern: '{name}{ext}',
  fontSize: 'normal'
}

const SETTINGS_KEYS: Record<keyof AppSettings, string> = {
  autoScanOnLaunch: 'startup.autoScan',
  launchAtLogin: 'startup.launchAtLogin',
  incrementalScan: 'scan.incremental',
  exportDir: 'export.defaultDir',
  exportNamingPattern: 'export.namingPattern',
  fontSize: 'appearance.fontSize'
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
