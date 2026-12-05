import { useSyncExternalStore } from 'react'
import {
  DEFAULT_THEME_ID,
  firstPluginThemeId,
  getTheme,
  listThemes,
  resolveThemeId
} from './registry'

const STORAGE_KEY = 'msm.ui.theme'

const listeners = new Set<() => void>()
let currentId = resolveThemeId(readStoredTheme())

function readStoredTheme(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

function applyToDocument(themeId: string): void {
  const theme = getTheme(themeId)
  const root = document.documentElement
  root.dataset.theme = themeId
  root.style.colorScheme = theme?.isDark ? 'dark' : 'light'
}

export function initTheme(): void {
  applyToDocument(currentId)
}

export function setTheme(themeId: string): void {
  if (!getTheme(themeId)) throw new Error(`未知主题: ${themeId}`)
  if (themeId === currentId) return
  currentId = themeId
  applyToDocument(themeId)
  try {
    window.localStorage.setItem(STORAGE_KEY, themeId)
  } catch {
    // 存储不可用时仅当前会话生效
  }
  for (const listener of listeners) listener()
}

/** 用户没显式选过主题时，已安装的主题插件自动生效（卸载后回落内置日间） */
export function adoptPluginTheme(): void {
  if (readStoredTheme()) return
  const pluginId = firstPluginThemeId()
  if (!pluginId || pluginId === currentId) return
  currentId = pluginId
  applyToDocument(pluginId)
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): string {
  return currentId
}

export function useTheme(): {
  themeId: string
  themes: ReturnType<typeof listThemes>
  setTheme: typeof setTheme
} {
  const themeId = useSyncExternalStore(subscribe, getSnapshot, () => DEFAULT_THEME_ID)
  return { themeId, themes: listThemes(), setTheme }
}
