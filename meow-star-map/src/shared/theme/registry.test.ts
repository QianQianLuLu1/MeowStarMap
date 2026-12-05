import { describe, expect, it } from 'vitest'
import {
  DEFAULT_THEME_ID,
  firstPluginThemeId,
  getTheme,
  listThemes,
  registerTheme,
  resolveThemeId
} from './registry'

describe('主题注册表', () => {
  it('内置日间与夜间主题', () => {
    expect(getTheme(DEFAULT_THEME_ID)?.label).toBeTruthy()
    expect(getTheme('night')?.isDark).toBe(true)
    expect(listThemes().length).toBeGreaterThanOrEqual(2)
  })

  it('未知主题回退默认', () => {
    expect(resolveThemeId('nope')).toBe(DEFAULT_THEME_ID)
    expect(resolveThemeId(null)).toBe(DEFAULT_THEME_ID)
    expect(resolveThemeId('night')).toBe('night')
  })

  it('插件主题可注册并作为继承候选', () => {
    expect(firstPluginThemeId()).toBeNull()
    registerTheme({ id: 'plugin:sakura', label: '樱色', description: '插件主题' })
    expect(firstPluginThemeId()).toBe('plugin:sakura')
    expect(resolveThemeId('plugin:sakura')).toBe('plugin:sakura')
  })
})
