import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import type {
  GalleryViewContribution,
  MenuNode,
  RegisteredMediaAction,
  RegisteredPageWidget,
  RegisteredSettingsSection
} from '../plugin-sdk'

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

export interface ShellPageEntry {
  id: string
  title: string
  plugin: string
  icon?: string
}

interface ShellChromeValue {
  /** 菜单/顶栏/状态栏是否已展开（启动后由页面首次触发，本会话常驻） */
  revealed: boolean
  revealChrome(): void
  /** 切换活动页面（侧边栏高亮随之更新）；fromScroll 表示由滚动跨界触发，不重置首页沉浸态 */
  openPage(pageId: string, options?: { fromScroll?: boolean }): void
  /** 当前活动页面 id：首页/画廊共用同一滚动面时，据此同步滚动位置 */
  activePageId: string | null
  /** 宿主解析后的菜单树；UI 插件只渲染，不再自行拼树 */
  menu: MenuNode[]
  /** 全部已注册页面（含未进侧栏/隐藏入口），用于快捷入口等自选配置 */
  pages: ShellPageEntry[]
  /** 插件设置分区：由宿主聚合到设置页 */
  settingsSections: RegisteredSettingsSection[]
  /** 插件媒体动作：由宿主注入详情/批量操作区 */
  mediaActions: RegisteredMediaAction[]
  /** 插件页面小组件：页面按自己的 pageId 过滤渲染 */
  pageWidgets: RegisteredPageWidget[]
}

const ShellChromeContext = createContext<ShellChromeValue | null>(null)

export function ShellChromeProvider({
  revealed,
  onReveal,
  onOpenPage,
  activePageId,
  menu,
  pages,
  settingsSections,
  mediaActions,
  pageWidgets,
  children
}: {
  revealed: boolean
  onReveal(): void
  onOpenPage(pageId: string, options?: { fromScroll?: boolean }): void
  activePageId: string | null
  menu: MenuNode[]
  pages: ShellPageEntry[]
  settingsSections: RegisteredSettingsSection[]
  mediaActions: RegisteredMediaAction[]
  pageWidgets: RegisteredPageWidget[]
  children: ReactNode
}) {
  const value = useMemo<ShellChromeValue>(
    () => ({
      revealed,
      revealChrome: onReveal,
      openPage: onOpenPage,
      activePageId,
      menu,
      pages,
      settingsSections,
      mediaActions,
      pageWidgets
    }),
    [
      revealed,
      onReveal,
      onOpenPage,
      activePageId,
      menu,
      pages,
      settingsSections,
      mediaActions,
      pageWidgets
    ]
  )
  return <ShellChromeContext.Provider value={value}>{children}</ShellChromeContext.Provider>
}

export function useShellChrome(): ShellChromeValue {
  const value = useContext(ShellChromeContext)
  if (!value) throw new Error('useShellChrome 必须在 ShellChromeProvider 内使用')
  return value
}
