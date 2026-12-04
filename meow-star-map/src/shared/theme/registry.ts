/**
 * 界面主题注册表。
 *
 * 内置「日间 · 暖暖」（default）与「夜间 · 暖暖」（night）两套；
 * 主题插件通过 registerTheme 注入，用户未显式选择时默认继承插件主题。
 */

export interface ThemeDefinition {
  id: string
  label: string
  description?: string
  /** 暗色主题（影响 color-scheme 与默认文字色） */
  isDark?: boolean
}

export const DEFAULT_THEME_ID = 'default'

const themes = new Map<string, ThemeDefinition>()
const pluginThemeIds = new Set<string>()

function register(theme: ThemeDefinition): void {
  if (themes.has(theme.id)) throw new Error(`主题 id 冲突: ${theme.id}`)
  themes.set(theme.id, theme)
}

register({
  id: DEFAULT_THEME_ID,
  label: '日间 · 暖暖',
  description: '无限暖暖柔紫底 + 系统蓝强调色（默认）'
})

register({
  id: 'night',
  label: '夜间 · 暖暖',
  description: '深紫夜色玻璃 + 柔光紫强调色',
  isDark: true
})

export function registerTheme(theme: ThemeDefinition): void {
  register(theme)
  pluginThemeIds.add(theme.id)
}

/** 插件注册的第一套主题：用户没选过主题时作为默认（安装插件即继承） */
export function firstPluginThemeId(): string | null {
  for (const id of pluginThemeIds) {
    if (themes.has(id)) return id
  }
  return null
}

export function getTheme(themeId: string): ThemeDefinition | undefined {
  return themes.get(themeId)
}

export function listThemes(): ThemeDefinition[] {
  return [...themes.values()]
}

export function resolveThemeId(themeId: string | null | undefined): string {
  return themeId && themes.has(themeId) ? themeId : DEFAULT_THEME_ID
}
