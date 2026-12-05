import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from 'react'
import {
  isSidebarGroup,
  invoke,
  type GalleryViewContribution,
  type PageContribution,
  type RendererPlugin,
  type RendererPluginContext,
  type SidebarEntryContribution
} from '@shared/plugin-sdk'
import {
  GalleryViewsProvider,
  ShellChromeProvider,
  ShellStatusProvider,
  useShellStatusOverride,
  type RegisteredGalleryView
} from '@shared/plugin-ui/contexts'
import {
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconGallery,
  IconHome,
  IconInfo,
  IconList,
  IconMaximize,
  IconMinimize,
  IconPalette,
  IconRestore,
  IconSettings,
  IconStar,
  IconTag,
  IconTrash
} from '@shared/plugin-ui/icons'
import type { PluginInfo } from '@shared/contracts/domains/plugins'
import { registerTheme, type ThemeDefinition } from '@shared/theme/registry'
import { adoptPluginTheme } from '@shared/theme/theme-controller'
import { BUILTIN_RENDERER_PLUGINS } from './builtin-registry'
import { evaluatePluginBundle } from './plugin-loader'
import { PluginErrorBoundary } from './shell/PluginErrorBoundary'
import { ScrollIndicator } from './shell/ScrollIndicator'
import { useLiquidGlass } from './theme/LiquidGlass'
import {
  SlotRegistry,
  type RegisteredPage,
  type RegisteredSidebarEntry
} from './shell/slot-registry'

const SIDEBAR_COLLAPSED_KEY = 'msm.ui.sidebar-collapsed'

interface ShellState {
  status: 'loading' | 'ready' | 'failed'
  pages: RegisteredPage[]
  sidebar: RegisteredSidebarEntry[]
  views: RegisteredGalleryView[]
  activePageId: string | null
  error: string | null
}

const INITIAL_STATE: ShellState = {
  status: 'loading',
  pages: [],
  sidebar: [],
  views: [],
  activePageId: null,
  error: null
}

/** 默认打开侧边栏第一项（分组取其第一个子页面） */
function firstPageId(sidebar: RegisteredSidebarEntry[]): string | null {
  for (const entry of sidebar) {
    if (isSidebarGroup(entry)) {
      if (entry.children[0]) return entry.children[0].pageId
    } else {
      return entry.pageId
    }
  }
  return null
}

/** 内置插件走静态装配表；第三方插件按注册表读取入口源码后求值 */
async function loadRendererPlugin(info: PluginInfo): Promise<RendererPlugin> {
  const builtin = BUILTIN_RENDERER_PLUGINS[info.name]
  if (builtin) return builtin()
  if (info.builtin) throw new Error('未找到内置加载器（静态装配表缺失）')
  const { source, manifest } = await invoke('plugins:read-entry', { name: info.name })
  return { manifest, ...evaluatePluginBundle(source) }
}

type ActivatedShell = Pick<ShellState, 'pages' | 'sidebar' | 'views' | 'activePageId'>

/** 逐个激活已启用插件：贡献暂存 → commit → 上报 ui-ready；失败即时上报异常 */
async function activatePlugins(): Promise<ActivatedShell> {
  const registry = new SlotRegistry()
  const plugins = await invoke('plugins:list', undefined)

  for (const info of plugins) {
    if (!info.enabled || info.type !== 'renderer') continue
    try {
      const plugin = await loadRendererPlugin(info)
      const stagedPages: PageContribution[] = []
      const stagedEntries: SidebarEntryContribution[] = []
      const stagedViews: GalleryViewContribution[] = []
      const stagedThemes: ThemeDefinition[] = []
      const ctx: RendererPluginContext = {
        manifest: plugin.manifest,
        registerPage: (page) => stagedPages.push(page),
        registerSidebarEntry: (entry) => stagedEntries.push(entry),
        registerGalleryView: (view) => stagedViews.push(view),
        registerTheme: (theme) => stagedThemes.push(theme),
        invoke,
        net: {
          request: (request) =>
            invoke('net:request', { ...request, plugin: plugin.manifest.name })
        },
        secrets: {
          set: async (secretId, value) => {
            await invoke('plugins:secret-set', {
              plugin: plugin.manifest.name,
              secretId,
              value
            })
          },
          remove: async (secretId) => {
            await invoke('plugins:secret-remove', {
              plugin: plugin.manifest.name,
              secretId
            })
          },
          has: async (secretId) =>
            (
              await invoke('plugins:secret-has', {
                plugin: plugin.manifest.name,
                secretId
              })
            ).exists
        }
      }
      await plugin.activate(ctx)
      registry.commit(info, stagedPages, stagedEntries, stagedViews)
      for (const theme of stagedThemes) registerTheme(theme)
      await invoke('health:ui-ready', { plugin: info.name })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error(`[shell] 插件激活失败 ${info.name}:`, err)
      try {
        await invoke('health:plugin-error', { plugin: info.name, message })
      } catch (reportErr) {
        console.error(`[shell] 异常上报失败 ${info.name}:`, reportErr)
      }
    }
  }

  const sidebar = registry.getSidebar()
  const pages = registry.getPages()
  return {
    pages,
    sidebar,
    views: registry.getGalleryViews(),
    activePageId: firstPageId(sidebar) ?? pages[0]?.id ?? null
  }
}

function BootScreen({ text }: { text: string }) {
  return (
    <div className="flex h-full items-center justify-center bg-canvas text-sm text-ink-2">
      {text}
    </div>
  )
}

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

function entryIcon(pageId: string): ReactNode {
  if (pageId === 'core:home') return <IconHome size={18} />
  if (pageId === 'core:gallery') return <IconGallery size={18} />
  if (pageId === 'core:categories') return <IconTag size={18} />
  if (pageId === 'core:trash') return <IconTrash size={18} />
  if (pageId === 'core:about') return <IconInfo size={18} />
  if (pageId === 'core:settings.plugins') return <IconList size={18} />
  if (pageId === 'core:settings.appearance') return <IconPalette size={18} />
  if (pageId.startsWith('extension:')) return <IconStar size={18} />
  return <IconList size={18} />
}

function TitleBar({
  maximized,
  onMinimize,
  onToggleMaximize,
  onClose
}: {
  maximized: boolean
  onMinimize(): void
  onToggleMaximize(): void
  onClose(): void
}) {
  const { glassRef, glassFilter } = useLiquidGlass('msm-glass-titlebar', 14, 10)
  return (
    <header
      ref={glassRef}
      className="app-drag msm-titlebar absolute inset-x-0 top-0 z-40 flex h-12 items-center justify-between pl-5 pr-2"
    >
      {glassFilter}
      <div className="flex items-center gap-2.5">
        <span className="msm-brand-chip flex h-6 w-6 items-center justify-center rounded-lg">
          <IconGallery size={13} />
        </span>
        <span className="text-[13px] font-medium tracking-wide text-ink">喵星图</span>
      </div>
      <div className="app-no-drag flex h-full items-center">
        <button
          type="button"
          title="最小化"
          onClick={onMinimize}
          className="flex h-full w-[46px] items-center justify-center text-ink-2 transition-colors hover:bg-hover hover:text-ink"
        >
          <IconMinimize size={14} />
        </button>
        <button
          type="button"
          title={maximized ? '还原' : '最大化'}
          onClick={onToggleMaximize}
          className="flex h-full w-[46px] items-center justify-center text-ink-2 transition-colors hover:bg-hover hover:text-ink"
        >
          {maximized ? <IconRestore size={13} /> : <IconMaximize size={12} />}
        </button>
        <button
          type="button"
          title="关闭"
          onClick={onClose}
          className="flex h-full w-[46px] items-center justify-center text-ink-2 transition-colors hover:bg-[var(--hover-bg-strong)] hover:text-ink"
        >
          <IconClose size={14} />
        </button>
      </div>
    </header>
  )
}

/** 沉浸态（菜单未展开）只保留关闭：颜色随底图亮度自适应，压在浅/深图片上都能看清 */
function FloatingClose({ onClose }: { onClose(): void }) {
  return (
    <button
      type="button"
      title="关闭"
      onClick={onClose}
      className="msm-immersive-close app-no-drag fixed right-0 top-0 z-50 flex h-12 w-[46px] items-center justify-center transition-colors"
    >
      <IconClose size={14} />
    </button>
  )
}

function StatusBar({ left, right }: { left: string; right: string }) {
  return (
    <footer className="msm-statusbar absolute inset-x-0 bottom-0 z-30 flex h-8 items-center justify-between pl-[calc(var(--shell-inset-left,0px)+1.5rem)] pr-6 text-[11px] text-ink-2 drop-shadow-[0_1px_2px_rgba(255,255,255,0.7)]">
      <span className="truncate">{left}</span>
      <span className="truncate">{right}</span>
    </footer>
  )
}

interface SidebarProps {
  sidebar: RegisteredSidebarEntry[]
  activePageId: string | null
  collapsed: boolean
  onToggleCollapsed(): void
  onOpenPage(pageId: string): void
}

function Sidebar({
  sidebar,
  activePageId,
  collapsed,
  onToggleCollapsed,
  onOpenPage
}: SidebarProps) {
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([])
  const toggleGroup = (key: string): void => {
    setCollapsedGroups((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    )
  }

  const leafClass = (active: boolean): string =>
    'relative z-10 flex items-center rounded-xl text-[13px] transition-colors duration-normal ' +
    (collapsed ? 'h-9 w-9 justify-center ' : 'gap-2.5 px-3 py-2.5 ') +
    (active ? 'text-ink' : 'text-ink-2 hover:bg-hover hover:text-ink')

  // 选中指示器是菜单项之间滑动的一块共享底色（鸿蒙规范里的“共享元素”思路），
  // 240ms + 强调减速曲线，避免原地淡入淡出的生硬感
  const navRef = useRef<HTMLElement | null>(null)
  const [pill, setPill] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const measurePill = useCallback((): void => {
    const nav = navRef.current
    const target = nav?.querySelector<HTMLElement>('[data-nav-active="true"]')
    if (!nav || !target) {
      setPill(null)
      return
    }
    const navRect = nav.getBoundingClientRect()
    const rect = target.getBoundingClientRect()
    const next = {
      x: rect.left - navRect.left + nav.scrollLeft,
      y: rect.top - navRect.top + nav.scrollTop,
      w: rect.width,
      h: rect.height
    }
    setPill((prev) =>
      prev &&
      prev.x === next.x &&
      prev.y === next.y &&
      prev.w === next.w &&
      prev.h === next.h
        ? prev
        : next
    )
  }, [])

  useLayoutEffect(() => {
    measurePill()
    const nav = navRef.current
    if (!nav) return
    // aside 宽度有过渡、分组可展开：尺寸一变就重新量，否则选中块会停在旧位置
    const observer = new ResizeObserver(measurePill)
    observer.observe(nav)
    return () => observer.disconnect()
  }, [measurePill, activePageId, collapsed, sidebar, collapsedGroups])

  const activeAttr = (pageId: string): string | undefined =>
    pageId === activePageId ? 'true' : undefined

  const { glassRef, glassFilter } = useLiquidGlass('msm-glass-sidebar', 22, 16)

  return (
    <aside
      ref={glassRef}
      className={`msm-sidebar absolute bottom-11 left-3 top-[52px] z-30 flex flex-col overflow-hidden rounded-[22px] transition-[width] duration-normal ${
        collapsed ? 'w-[68px]' : 'w-[224px]'
      }`}
    >
      {glassFilter}
      {collapsed ? (
        <nav ref={navRef} className="relative flex flex-1 flex-col items-center gap-1 py-3">
          {pill && (
            <span
              aria-hidden
              className="msm-nav-indicator"
              style={{
                transform: `translate(${pill.x}px, ${pill.y}px)`,
                width: pill.w,
                height: pill.h
              }}
            />
          )}
          {sidebar.flatMap((entry) =>
            isSidebarGroup(entry)
              ? entry.children.map((child) => (
                  <button
                    key={`${entry.label}:${child.pageId}`}
                    type="button"
                    title={child.label}
                    data-nav-active={activeAttr(child.pageId)}
                    onClick={() => onOpenPage(child.pageId)}
                    className={leafClass(child.pageId === activePageId)}
                  >
                    {entryIcon(child.pageId)}
                  </button>
                ))
              : [
                  <button
                    key={entry.pageId}
                    type="button"
                    title={entry.label}
                    data-nav-active={activeAttr(entry.pageId)}
                    onClick={() => onOpenPage(entry.pageId)}
                    className={leafClass(entry.pageId === activePageId)}
                  >
                    {entryIcon(entry.pageId)}
                  </button>
                ]
          )}
        </nav>
      ) : (
        <>
          <nav
            ref={navRef}
            className="relative flex flex-1 flex-col gap-0.5 overflow-y-auto px-2.5 pb-2 pt-2"
          >
            {pill && (
              <span
                aria-hidden
                className="msm-nav-indicator"
                style={{
                  transform: `translate(${pill.x}px, ${pill.y}px)`,
                  width: pill.w,
                  height: pill.h
                }}
              />
            )}
            {sidebar.map((entry) => {
              if (isSidebarGroup(entry)) {
                const key = `${entry.plugin}:group:${entry.label}`
                const isCollapsed = collapsedGroups.includes(key)
                const hasActive = entry.children.some((child) => child.pageId === activePageId)
                return (
                  <div key={key} className="flex flex-col gap-1">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleGroup(key)}
                      className={
                        'flex items-center justify-between rounded-xl px-3 py-2.5 text-left text-[13px] transition-colors duration-fast hover:bg-hover hover:text-ink ' +
                        (hasActive ? 'text-ink' : 'text-ink-2')
                      }
                    >
                      <span className="flex items-center gap-2.5">
                        {entry.label === '设置' ? <IconSettings size={18} /> : <IconList size={18} />}
                        <span>{entry.label}</span>
                      </span>
                      <IconChevronRight
                        size={14}
                        className={isCollapsed ? '' : 'rotate-90 transition-transform'}
                      />
                    </button>
                    {!isCollapsed &&
                      entry.children.map((child) => (
                        <button
                          key={`${key}:${child.pageId}`}
                          type="button"
                          data-nav-active={activeAttr(child.pageId)}
                          onClick={() => onOpenPage(child.pageId)}
                          className={leafClass(child.pageId === activePageId)}
                        >
                          {entryIcon(child.pageId)}
                          <span>{child.label}</span>
                        </button>
                      ))}
                  </div>
                )
              }
              return (
                <button
                  key={`${entry.plugin}:${entry.pageId}`}
                  type="button"
                  data-nav-active={activeAttr(entry.pageId)}
                  onClick={() => onOpenPage(entry.pageId)}
                  className={leafClass(entry.pageId === activePageId)}
                >
                  {entryIcon(entry.pageId)}
                  <span>{entry.label}</span>
                </button>
              )
            })}
          </nav>
        </>
      )}
      <button
        type="button"
        onClick={onToggleCollapsed}
        title={collapsed ? '展开侧边栏' : '收起侧边栏'}
        className="mx-auto mb-3 mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-hover hover:text-ink"
      >
        {collapsed ? <IconChevronRight size={16} /> : <IconChevronLeft size={16} />}
      </button>
    </aside>
  )
}

export default function App() {
  const [state, setState] = useState<ShellState>(INITIAL_STATE)
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed)
  const [chromeRevealed, setChromeRevealed] = useState(false)
  const [maximized, setMaximized] = useState(false)
  const booted = useRef(false)

  // 窗口最大化状态：挂载时读一次，之后跟随主进程事件（拖拽区双击最大化也能同步图标）
  useEffect(() => {
    invoke('settings:get', undefined)
      .then((value) => {
        document.documentElement.dataset.fontSize = value.fontSize
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    let cancelled = false
    invoke('window:get-state', undefined)
      .then((result) => {
        if (!cancelled) setMaximized(result.maximized)
      })
      .catch(() => {})
    const off = window.msm?.on('window:state', (payload) => {
      if (payload && typeof payload === 'object' && 'maximized' in payload) {
        setMaximized(Boolean((payload as { maximized: unknown }).maximized))
      }
    })
    return () => {
      cancelled = true
      off?.()
    }
  }, [])

  const revealChrome = useCallback(() => setChromeRevealed(true), [])
  useEffect(() => {
    if (booted.current) return
    booted.current = true
    activatePlugins()
      .then((result) => {
        setState({ status: 'ready', error: null, ...result })
        // 插件注册完主题后：用户没显式选过主题时默认继承插件主题
        adoptPluginTheme()
      })
      .catch((err: unknown) => {
        console.error('[shell] 启动失败:', err)
        setState({
          ...INITIAL_STATE,
          status: 'failed',
          error: err instanceof Error ? err.message : String(err)
        })
      })
  }, [])

  const handlePluginError = useCallback((plugin: string, error: Error) => {
    void invoke('health:plugin-error', {
      plugin,
      message: error.message.slice(0, 2000)
    }).catch((reportErr: unknown) => {
      console.error(`[shell] 异常上报失败 ${plugin}:`, reportErr)
    })
  }, [])

  if (state.status === 'loading') return <BootScreen text="界面插件加载中…" />
  if (state.status === 'failed') {
    return <BootScreen text={`界面启动失败：${state.error ?? '未知错误'}`} />
  }

  const ActiveComponent = state.activePageId
    ? state.pages.find((page) => page.id === state.activePageId)?.component
    : undefined
  const activePage = state.activePageId
    ? state.pages.find((page) => page.id === state.activePageId)
    : undefined

  const toggleCollapsed = (): void => {
    setCollapsed((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0')
      } catch {
        // 存储不可用时仅当前会话生效
      }
      return next
    })
  }

  const openPage = (pageId: string): void => {
    setState((prev) => ({ ...prev, activePageId: pageId }))
  }

  const minimizeWindow = (): void => {
    void invoke('window:minimize', undefined)
  }
  const toggleMaximizeWindow = (): void => {
    void invoke('window:toggle-maximize', undefined)
      .then((result) => setMaximized(result.maximized))
      .catch(() => {})
  }
  const closeWindow = (): void => {
    void invoke('window:close', undefined)
  }

  return (
    <ShellChromeProvider
      revealed={chromeRevealed}
      onReveal={revealChrome}
      onOpenPage={openPage}
      activePageId={state.activePageId}
    >
      <ShellStatusProvider>
        <div
          className="msm-canvas-texture relative h-full overflow-hidden bg-canvas text-ink"
          style={
            {
              '--shell-inset-left': chromeRevealed ? (collapsed ? '92px' : '244px') : '0px'
            } as CSSProperties
          }
        >
          <main className="absolute inset-0 flex min-h-0 flex-col">
            <div className="min-h-0 flex-1 overflow-hidden">
              <GalleryViewsProvider views={state.views}>
                {ActiveComponent && activePage ? (
                  <PluginErrorBoundary
                    key={activePage.plugin}
                    plugin={activePage.plugin}
                    onError={handlePluginError}
                  >
                    {activePage.edgeToEdge ? (
                      <ActiveComponent />
                    ) : (
                      <div className="h-full pb-11 pl-[calc(var(--shell-inset-left,0px)+12px)] pr-3 pt-[60px]">
                        <div className="msm-surface-glass h-full overflow-hidden rounded-[22px]">
                          <ActiveComponent />
                        </div>
                      </div>
                    )}
                  </PluginErrorBoundary>
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-4 text-ink-2">
                    <p>没有可用的界面页面：核心 UI 插件未提供页面</p>
                    <button
                      type="button"
                      className="rounded bg-accent px-4 py-2 text-sm text-white hover:opacity-90"
                      onClick={() => window.location.reload()}
                    >
                      重新加载
                    </button>
                  </div>
                )}
              </GalleryViewsProvider>
            </div>
          </main>
          {chromeRevealed && (
            <TitleBar
              maximized={maximized}
              onMinimize={minimizeWindow}
              onToggleMaximize={toggleMaximizeWindow}
              onClose={closeWindow}
            />
          )}
          {chromeRevealed && (
            <Sidebar
              sidebar={state.sidebar}
              activePageId={state.activePageId}
              collapsed={collapsed}
              onToggleCollapsed={toggleCollapsed}
              onOpenPage={openPage}
            />
          )}
          {chromeRevealed && <StatusBarContent fallbackTitle={activePage?.title ?? '喵星图'} />}
          {/* 菜单未展开时没有标题栏，补一条与标题栏同高的拖拽带，窗口仍可拖动/双击最大化 */}
          {!chromeRevealed && <div className="app-drag fixed inset-x-0 top-0 z-40 h-12" />}
          {!chromeRevealed && <FloatingClose onClose={closeWindow} />}
          <ScrollIndicator />
        </div>
      </ShellStatusProvider>
    </ShellChromeProvider>
  )
}

/** 状态栏文案：页面可经 useShellStatus 覆盖，否则显示当前页面标题 */
function StatusBarContent({ fallbackTitle }: { fallbackTitle: string }) {
  const { override } = useShellStatusOverride()
  return (
    <StatusBar left={override?.left ?? fallbackTitle} right={override?.right ?? '就绪'} />
  )
}
