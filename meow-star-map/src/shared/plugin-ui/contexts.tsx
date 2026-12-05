import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import type { GalleryViewContribution } from '../plugin-sdk'

export type RegisteredGalleryView = GalleryViewContribution & { plugin: string }

interface GalleryViewsValue {
  views: RegisteredGalleryView[]
  activeViewId: string | null
  setActiveViewId(viewId: string): void
}

const GalleryViewsContext = createContext<GalleryViewsValue | null>(null)

export function GalleryViewsProvider({
  views,
  children
}: {
  views: RegisteredGalleryView[]
  children: ReactNode
}) {
  const [activeViewId, setActiveViewId] = useState<string | null>(views[0]?.id ?? null)

  useEffect(() => {
    if (activeViewId && views.some((view) => view.id === activeViewId)) return
    setActiveViewId(views[0]?.id ?? null)
  }, [views, activeViewId])

  const value = useMemo<GalleryViewsValue>(
    () => ({ views, activeViewId, setActiveViewId }),
    [views, activeViewId]
  )

  return <GalleryViewsContext.Provider value={value}>{children}</GalleryViewsContext.Provider>
}

export function useGalleryViews(): GalleryViewsValue {
  const value = useContext(GalleryViewsContext)
  if (!value) throw new Error('useGalleryViews 必须在 GalleryViewsProvider 内使用')
  return value
}

export interface ShellStatusUpdate {
  left: string
  right: string
}

interface ShellStatusValue {
  override: ShellStatusUpdate | null
  publish(status: ShellStatusUpdate | null): void
}

const ShellStatusContext = createContext<ShellStatusValue | null>(null)

export function ShellStatusProvider({ children }: { children: ReactNode }) {
  const [override, setOverride] = useState<ShellStatusUpdate | null>(null)
  const publish = useCallback((status: ShellStatusUpdate | null) => setOverride(status), [])
  const value = useMemo<ShellStatusValue>(() => ({ override, publish }), [override, publish])
  return <ShellStatusContext.Provider value={value}>{children}</ShellStatusContext.Provider>
}

export function useShellStatusOverride(): ShellStatusValue {
  const value = useContext(ShellStatusContext)
  if (!value) throw new Error('useShellStatus 必须在 ShellStatusProvider 内使用')
  return value
}

/** 页面声明状态栏文案；卸载或文案变化时自动撤销 */
export function useShellStatus(status: ShellStatusUpdate): void {
  const { publish } = useShellStatusOverride()
  const left = status.left
  const right = status.right
  useEffect(() => {
    publish({ left, right })
    return () => publish(null)
  }, [left, right, publish])
}

interface ShellChromeValue {
  /** 菜单/顶栏/状态栏是否已展开（启动后由页面首次触发，本会话常驻） */
  revealed: boolean
  revealChrome(): void
  /** 切换活动页面（侧边栏高亮随之更新） */
  openPage(pageId: string): void
  /** 当前活动页面 id：首页/画廊共用同一滚动面时，据此同步滚动位置 */
  activePageId: string | null
}

const ShellChromeContext = createContext<ShellChromeValue | null>(null)

export function ShellChromeProvider({
  revealed,
  onReveal,
  onOpenPage,
  activePageId,
  children
}: {
  revealed: boolean
  onReveal(): void
  onOpenPage(pageId: string): void
  activePageId: string | null
  children: ReactNode
}) {
  const value = useMemo<ShellChromeValue>(
    () => ({ revealed, revealChrome: onReveal, openPage: onOpenPage, activePageId }),
    [revealed, onReveal, onOpenPage, activePageId]
  )
  return <ShellChromeContext.Provider value={value}>{children}</ShellChromeContext.Provider>
}

export function useShellChrome(): ShellChromeValue {
  const value = useContext(ShellChromeContext)
  if (!value) throw new Error('useShellChrome 必须在 ShellChromeProvider 内使用')
  return value
}
