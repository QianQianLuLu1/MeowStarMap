import { describe, expect, it } from 'vitest'
import { DEFAULT_THEME_ID, getTheme, listThemes, resolveThemeId } from './registry'

describe('主题注册表', () => {
  it('内置默认主题与柔粉主题', () => {
    expect(getTheme(DEFAULT_THEME_ID)?.label).toBeTruthy()
    expect(getTheme('soft-pink-luxury')?.label).toBe('柔粉轻奢')
    expect(listThemes().length).toBeGreaterThanOrEqual(2)
  })

  it('未知主题回退默认', () => {
    expect(resolveThemeId('nope')).toBe(DEFAULT_THEME_ID)
    expect(resolveThemeId(null)).toBe(DEFAULT_THEME_ID)
    expect(resolveThemeId('soft-pink-luxury')).toBe('soft-pink-luxury')
  })
})
