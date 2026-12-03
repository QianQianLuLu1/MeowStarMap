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
