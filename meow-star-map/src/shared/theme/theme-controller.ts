import { useSyncExternalStore } from 'react'
import {
  DEFAULT_THEME_ID,
  firstPluginThemeId,
  getTheme,
  listThemes,
  resolveThemeId
} from './registry'

const STORAGE_KEY = 'msm.ui.theme'
const SYSTEM_PREFERENCE = 'system'

const listeners = new Set<() => void>()
let preference: string | null = readStoredTheme()
let currentId = resolvePreference(preference)

interface ThemeSnapshot {
  /** 'system' 或用户显式选择的主题 id；null 表示尚未选择 */
  preference: string | null
  /** 实际生效的主题 id */
  themeId: string
  followingSystem: boolean
}

function readStoredTheme(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

function prefersDark(): boolean {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
}

function systemThemeId(): string {
  if (prefersDark() && getTheme('night')) return 'night'
  return DEFAULT_THEME_ID
}

function resolvePreference(value: string | null): string {
  return value === SYSTEM_PREFERENCE ? systemThemeId() : resolveThemeId(value)
}

let snapshot: ThemeSnapshot = makeSnapshot()

function makeSnapshot(): ThemeSnapshot {
  return {
    preference,
    themeId: currentId,
    followingSystem: preference === SYSTEM_PREFERENCE
  }
}

function publish(): void {
  snapshot = makeSnapshot()
  for (const listener of listeners) listener()
}

function applyToDocument(themeId: string): void {
  const theme = getTheme(themeId)
  const root = document.documentElement
  root.dataset.theme = themeId
  root.style.colorScheme = theme?.isDark ? 'dark' : 'light'
}

function storePreference(value: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, value)
  } catch {
    // 存储不可用时仅当前会话生效
  }
}

let systemMediaBound = false

export function initTheme(): void {
  applyToDocument(currentId)
  if (systemMediaBound) return
  systemMediaBound = true
  const query = window.matchMedia?.('(prefers-color-scheme: dark)')
  query?.addEventListener?.('change', () => {
    if (preference !== SYSTEM_PREFERENCE) return
    const next = systemThemeId()
    if (next === currentId) return
    currentId = next
    applyToDocument(next)
    publish()
  })
}

export function setTheme(themeId: string): void {
  if (!getTheme(themeId)) throw new Error(`未知主题: ${themeId}`)
  if (preference === themeId && currentId === themeId) return
  preference = themeId
  currentId = themeId
  applyToDocument(themeId)
  storePreference(themeId)
  publish()
}

/** 跟随系统浅色/深色设置，使用内置日间/夜间主题 */
export function setSystemTheme(): void {
  if (preference === SYSTEM_PREFERENCE) return
  preference = SYSTEM_PREFERENCE
  currentId = systemThemeId()
  applyToDocument(currentId)
  storePreference(SYSTEM_PREFERENCE)
  publish()
}

/** 用户没显式选过主题时，已安装的主题插件自动生效（卸载后回落内置日间） */
export function adoptPluginTheme(): void {
  if (readStoredTheme()) return
  const pluginId = firstPluginThemeId()
  if (!pluginId || pluginId === currentId) return
  currentId = pluginId
  applyToDocument(pluginId)
  publish()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): ThemeSnapshot {
  return snapshot
}

export function useTheme(): {
  themeId: string
  preference: string | null
  followingSystem: boolean
  themes: ReturnType<typeof listThemes>
  setTheme: typeof setTheme
  setSystemTheme: typeof setSystemTheme
} {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return { ...state, themes: listThemes(), setTheme, setSystemTheme }
}
