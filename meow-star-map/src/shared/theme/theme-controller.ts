import { useSyncExternalStore } from 'react'
import { DEFAULT_THEME_ID, getTheme, listThemes, resolveThemeId } from './registry'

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
