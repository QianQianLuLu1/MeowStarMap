import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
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
  ShellStatusProvider,
  useShellStatusOverride,
  type RegisteredGalleryView
} from '@shared/plugin-ui/contexts'
import {
  IconChevronLeft,
  IconChevronRight,
  IconGallery,
  IconInfo,
  IconList,
  IconPalette,
  IconSettings,
  IconStar,
  IconTag,
  IconTrash
} from '@shared/plugin-ui/icons'
import type { PluginInfo } from '@shared/contracts/domains/plugins'
import { BUILTIN_RENDERER_PLUGINS } from './builtin-registry'
import { evaluatePluginBundle } from './plugin-loader'
import { PluginErrorBoundary } from './shell/PluginErrorBoundary'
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
      const ctx: RendererPluginContext = {
        manifest: plugin.manifest,
        registerPage: (page) => stagedPages.push(page),
        registerSidebarEntry: (entry) => stagedEntries.push(entry),
        registerGalleryView: (view) => stagedViews.push(view),
        invoke
      }
      await plugin.activate(ctx)
      registry.commit(info, stagedPages, stagedEntries, stagedViews)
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
  if (pageId === 'core:gallery') return <IconGallery size={20} />
  if (pageId === 'core:categories') return <IconTag size={20} />
  if (pageId === 'core:trash') return <IconTrash size={20} />
  if (pageId === 'core:about') return <IconInfo size={20} />
  if (pageId === 'core:settings.plugins') return <IconSettings size={20} />
  if (pageId === 'core:settings.appearance') return <IconPalette size={20} />
  if (pageId.startsWith('extension:')) return <IconStar size={20} />
  return <IconList size={20} />
}

function TitleBar() {
  return (
    <header className="app-drag msm-titlebar flex h-10 shrink-0 items-center justify-between px-4">
      <div className="flex items-center gap-2 text-sm font-medium text-ink">
        <IconGallery size={18} />
        喵星图
      </div>
      <div className="text-xs text-ink-3">框架骨架 v0.1</div>
    </header>
  )
}

function StatusBar({ left, right }: { left: string; right: string }) {
  return (
    <footer className="msm-statusbar flex h-8 shrink-0 items-center justify-between px-4 text-xs text-ink-2">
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

  const leafClass = (active: boolean, nested = false): string =>
    'flex items-center rounded transition-colors duration-fast ' +
    (collapsed ? 'h-10 w-10 justify-center ' : nested ? 'ml-3 gap-2 px-3 py-2 ' : 'gap-2 px-3 py-2 ') +
    (active ? 'bg-accent-soft text-accent-deep' : 'text-ink-2 hover:bg-hover hover:text-ink')

  return (
    <aside
      className={`msm-sidebar flex shrink-0 flex-col overflow-hidden transition-[width] duration-normal ${
        collapsed ? 'w-16' : 'w-[220px]'
      }`}
    >
      {collapsed ? (
        <nav className="flex flex-1 flex-col items-center gap-1 py-3">
          {sidebar.flatMap((entry) =>
            isSidebarGroup(entry)
              ? entry.children.map((child) => (
                  <button
                    key={`${entry.label}:${child.pageId}`}
                    type="button"
                    title={child.label}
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
          <div className="px-4 pb-2 pt-4 text-lg font-semibold tracking-wide text-ink">喵星图</div>
          <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-2 pb-2">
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
                        'flex items-center justify-between rounded px-3 py-2 text-left text-sm transition-colors duration-fast hover:bg-hover ' +
                        (hasActive ? 'text-ink' : 'text-ink-2')
                      }
                    >
                      <span>{entry.label}</span>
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
                          onClick={() => onOpenPage(child.pageId)}
                          className={leafClass(child.pageId === activePageId, true)}
                        >
                          {entryIcon(child.pageId)}
                          <span className="text-sm">{child.label}</span>
                        </button>
                      ))}
                  </div>
                )
              }
              return (
                <button
                  key={`${entry.plugin}:${entry.pageId}`}
                  type="button"
                  onClick={() => onOpenPage(entry.pageId)}
                  className={leafClass(entry.pageId === activePageId)}
                >
                  {entryIcon(entry.pageId)}
                  <span className="text-sm">{entry.label}</span>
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
        className={`m-2 flex h-8 items-center justify-center rounded text-ink-3 transition-colors hover:bg-hover hover:text-ink ${
          collapsed ? 'w-10 self-center' : 'gap-1'
        }`}
      >
        {collapsed ? <IconChevronRight size={16} /> : <IconChevronLeft size={16} />}
      </button>
    </aside>
  )
}

export default function App() {
  const [state, setState] = useState<ShellState>(INITIAL_STATE)
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed)
  const booted = useRef(false)

  useEffect(() => {
    if (booted.current) return
    booted.current = true
    activatePlugins()
      .then((result) => setState({ status: 'ready', error: null, ...result }))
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

  return (
    <ShellStatusProvider>
      <div className="flex h-full flex-col overflow-hidden bg-canvas text-ink">
        <TitleBar />
        <div className="flex min-h-0 flex-1">
          <Sidebar
            sidebar={state.sidebar}
            activePageId={state.activePageId}
            collapsed={collapsed}
            onToggleCollapsed={toggleCollapsed}
            onOpenPage={openPage}
          />
          <main className="flex min-w-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-hidden p-5">
              <GalleryViewsProvider views={state.views}>
                {ActiveComponent && activePage ? (
                  <PluginErrorBoundary
                    key={activePage.plugin}
                    plugin={activePage.plugin}
                    onError={handlePluginError}
                  >
                    <ActiveComponent />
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
            <StatusBarContent fallbackTitle={activePage?.title ?? '喵星图'} />
          </main>
        </div>
      </div>
    </ShellStatusProvider>
  )
}

/** 状态栏文案：页面可经 useShellStatus 覆盖，否则显示当前页面标题 */
function StatusBarContent({ fallbackTitle }: { fallbackTitle: string }) {
  const { override } = useShellStatusOverride()
  return (
    <StatusBar left={override?.left ?? fallbackTitle} right={override?.right ?? '就绪'} />
  )
}
