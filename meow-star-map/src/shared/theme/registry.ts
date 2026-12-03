/**
 * 界面主题注册表。
 *
 * 当前内置 default（浅色简约）与 soft-pink-luxury（柔粉轻奢）；
 * 后续主题插件化时通过 registerTheme 注入，无需改动应用外壳。
 */

export interface ThemeDefinition {
  id: string
  label: string
  description?: string
  /** 暗色主题（供未来 dark 主题使用；影响 color-scheme 与默认文字色） */
  isDark?: boolean
}

export const DEFAULT_THEME_ID = 'default'

const themes = new Map<string, ThemeDefinition>()

function register(theme: ThemeDefinition): void {
  if (themes.has(theme.id)) throw new Error(`主题 id 冲突: ${theme.id}`)
  themes.set(theme.id, theme)
}

register({
  id: DEFAULT_THEME_ID,
  label: '简约浅色',
  description: '默认主题：中性浅灰底 + 系统蓝强调色'
})

register({
  id: 'soft-pink-luxury',
  label: '柔粉轻奢',
  description: '奶白基底 + 低饱和柔粉点缀'
})

export function registerTheme(theme: ThemeDefinition): void {
  register(theme)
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
