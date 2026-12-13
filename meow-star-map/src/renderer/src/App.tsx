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
  invoke,
  type GalleryViewContribution,
  type MediaActionContribution,
  type MenuNode,
  type PageContribution,
  type PageWidgetContribution,
  type RegisteredMediaAction,
  type RegisteredPageWidget,
  type RegisteredSettingsSection,
  type RendererPlugin,
  type RendererPluginContext,
  type SettingsSectionContribution,
  type SidebarEntryContribution,
  warnDeprecated
} from '@shared/plugin-sdk'
import {
  GalleryViewsProvider,
  ShellChromeProvider,
  ShellStatusProvider,
  useShellStatusOverride,
  type RegisteredGalleryView
} from '@shared/plugin-ui/contexts'
import {
  IconChart,
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconFolder,
  IconGallery,
  IconHome,
  IconImport,
  IconInfo,
  IconList,
  IconMapPin,
  IconMaximize,
  IconMinimize,
  IconMoon,
  IconPalette,
  IconPulse,
  IconRefresh,
  IconShield,
  IconStore,
  IconSun,
  IconRestore,
  IconSettings,
  IconSidebar,
  IconStar,
  IconTag,
  IconTrash,
  IconUndo
} from '@shared/plugin-ui/icons'
import type { PluginInfo } from '@shared/contracts/domains/plugins'
import { registerTheme, type ThemeDefinition } from '@shared/theme/registry'
import brandIcon from './assets/brand-icon.png'
import { adoptPluginTheme, useTheme } from '@shared/theme/theme-controller'
import { BUILTIN_RENDERER_PLUGINS } from './builtin-registry'
import { evaluatePluginBundle } from './plugin-loader'
import { PluginErrorBoundary } from './shell/PluginErrorBoundary'
import { onPluginEvent } from './shell/plugin-events'
import { ScrollIndicator } from './shell/ScrollIndicator'
import { TaskOverlay } from './shell/TaskOverlay'
import { useLiquidGlass } from '@shared/plugin-ui/liquid-glass'
import { buildMenu, firstPageId } from './shell/menu'
import { closeOverlay, openOverlay, OverlayHost } from './shell/overlay-host'
import { MediaDetailHost, openMediaDetail } from './shell/media-detail-host'
import { createP2PApi } from './plugin-host/p2p'
import { SlotRegistry, type RegisteredPage } from './shell/slot-registry'


interface ShellState {
  status: 'loading' | 'ready' | 'failed'
  pages: RegisteredPage[]
  menu: MenuNode[]
  views: RegisteredGalleryView[]
  settingsSections: RegisteredSettingsSection[]
  mediaActions: RegisteredMediaAction[]
  pageWidgets: RegisteredPageWidget[]
  activePageId: string | null
  error: string | null
}

const INITIAL_STATE: ShellState = {
  status: 'loading',
  pages: [],
  menu: [],
  views: [],
  settingsSections: [],
  mediaActions: [],
  pageWidgets: [],
  activePageId: null,
  error: null
}

/** 内置插件走静态装配表；第三方插件按注册表读取入口源码后求值 */
async function loadRendererPlugin(info: PluginInfo): Promise<RendererPlugin> {
  const builtin = BUILTIN_RENDERER_PLUGINS[info.name]
  if (builtin) return builtin()
  if (info.builtin) throw new Error('未找到内置加载器（静态装配表缺失）')
  const { source, manifest } = await invoke('plugins:read-entry', { name: info.name })
  return { manifest, ...evaluatePluginBundle(source) }
}

type ActivatedShell = Pick<
  ShellState,
  'pages' | 'menu' | 'views' | 'settingsSections' | 'mediaActions' | 'pageWidgets' | 'activePageId'
>

/** 逐个激活已启用插件：贡献暂存 → commit → 上报 ui-ready；失败即时上报异常 */
async function activatePlugins(): Promise<ActivatedShell> {
  const registry = new SlotRegistry()
  const plugins = await invoke('plugins:list', undefined)

  for (const info of plugins) {
    if (!info.enabled || (info.type !== 'renderer' && info.type !== 'hybrid')) continue
    try {
      const plugin = await loadRendererPlugin(info)
      if (plugin.manifest.slots.includes('sidebar.entry')) {
        warnDeprecated(
          plugin.manifest.name,
          'manifest.slots:sidebar.entry',
          'sidebar.entry 插槽仅保留兼容；请在 registerPage 的 menu 元数据中声明入口'
        )
      }
      const stagedPages: PageContribution[] = []
      const stagedEntries: SidebarEntryContribution[] = []
      const stagedViews: GalleryViewContribution[] = []
      const stagedThemes: ThemeDefinition[] = []
      const stagedSettings: SettingsSectionContribution[] = []
      const stagedActions: MediaActionContribution[] = []
      const stagedWidgets: PageWidgetContribution[] = []
      const ctx: RendererPluginContext = {
        manifest: plugin.manifest,
        registerPage: (page) => stagedPages.push(page),
        registerSidebarEntry: (entry) => {
          warnDeprecated(
            plugin.manifest.name,
            'ctx.registerSidebarEntry',
            '请在 registerPage 的 menu 元数据中声明入口；sidebar.entry 仅保留兼容'
          )
          stagedEntries.push(entry)
        },
        registerGalleryView: (view) => stagedViews.push(view),
        registerSettingsSection: (section) => stagedSettings.push(section),
        registerMediaAction: (action) => stagedActions.push(action),
        registerPageWidget: (widget) => stagedWidgets.push(widget),
        registerTheme: (theme) => stagedThemes.push(theme),
        invoke,
        storage: {
          get: async <T,>(key: string) =>
            (
              await invoke('plugins:storage-get', {
                plugin: plugin.manifest.name,
                key
              })
            ).value as T | null,
          set: async (key, value) => {
            await invoke('plugins:storage-set', {
              plugin: plugin.manifest.name,
              key,
              value
            })
          },
          remove: async (key) => {
            await invoke('plugins:storage-remove', {
              plugin: plugin.manifest.name,
              key
            })
          }
        },
        ui: {
          openOverlay: (descriptor) => openOverlay(plugin.manifest.name, descriptor),
          closeOverlay,
          openMediaDetail
        },
        install: {
          requestPackage: (packageBase64) =>
            invoke('plugins:install-package', { package: packageBase64 })
        },
        net: {
          request: (request) =>
            invoke('net:request', { ...request, plugin: plugin.manifest.name }),
          p2p: createP2PApi(plugin.manifest.name)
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
        },
        handlers: {
          call: async (name, payload) =>
            (
              await invoke('plugins:handler-call', {
                plugin: plugin.manifest.name,
                name,
                payload
              })
            ).value,
          callOther: async (target, name, payload) =>
            (
              await invoke('plugins:handler-call', {
                plugin: target,
                caller: plugin.manifest.name,
                name,
                payload
              })
            ).value
        },
        events: {
          on: (name, listener) => onPluginEvent(plugin.manifest.name, name, listener)
        }
      }
      await plugin.activate(ctx)
      registry.commit(
        info,
        stagedPages,
        stagedEntries,
        stagedViews,
        stagedSettings,
        stagedActions,
        stagedWidgets
      )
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

  const pages = registry.getPages()
  const menu = buildMenu(pages, registry.getSidebar())
  return {
    pages,
    menu,
    views: registry.getGalleryViews(),
    settingsSections: registry.getSettingsSections(),
    mediaActions: registry.getMediaActions(),
    pageWidgets: registry.getPageWidgets(),
    activePageId: firstPageId(menu) ?? pages[0]?.id ?? null
  }
}

function BootScreen({ text }: { text: string }) {
  return (
    <div className="flex h-full items-center justify-center bg-canvas text-sm text-ink-2">
      {text}
    </div>
  )
}

function entryIcon(pageId: string): ReactNode {
  if (pageId === 'core:home') return <IconHome size={20} />
  if (pageId === 'core:gallery') return <IconGallery size={20} />
  if (pageId === 'core:categories') return <IconTag size={20} />
  if (pageId === 'core:trash') return <IconTrash size={20} />
  if (pageId === 'core:settings.profiles') return <IconFolder size={20} />
  if (pageId === 'core:sync') return <IconRefresh size={20} />
  if (pageId === 'core:settings.general') return <IconSettings size={20} />
  if (pageId === 'core:settings.import') return <IconImport size={20} />
  if (pageId === 'core:settings.history') return <IconUndo size={20} />
  if (pageId === 'core:settings.diagnostics') return <IconPulse size={20} />
  if (pageId === 'core:about') return <IconInfo size={20} />
  if (pageId === 'core:settings.plugins') return <IconList size={20} />
  if (pageId === 'core:settings.appearance') return <IconPalette size={20} />
  if (pageId.startsWith('extension:')) return <IconStar size={20} />
  return <IconList size={20} />
}

/** 菜单图标：优先取插件声明的 icon 名，未声明时按内置页面规则回落 */
function menuIcon(icon: string | undefined, pageId?: string): ReactNode {
  if (icon === 'settings') return <IconSettings size={20} />
  if (icon === 'chart') return <IconChart size={20} />
  if (icon === 'map') return <IconMapPin size={20} />
  if (icon === 'store') return <IconStore size={20} />
  if (icon === 'shield') return <IconShield size={20} />
  return pageId ? entryIcon(pageId) : <IconList size={20} />
}

function TitleBar({
  maximized,
  settingsActive,
  onOpenSettings,
  onMinimize,
  onToggleMaximize,
  onClose
}: {
  maximized: boolean
  settingsActive: boolean
  onOpenSettings(): void
  onMinimize(): void
  onToggleMaximize(): void
  onClose(): void
}) {
  const { glassRef, glassFilter } = useLiquidGlass('msm-glass-titlebar', 14, 10)
  const { themeId, themes, followingSystem, setTheme } = useTheme()
  const currentTheme = themes.find((theme) => theme.id === themeId)
  const targetTheme = themes.find(
    (theme) => theme.id !== themeId && theme.isDark !== currentTheme?.isDark
  )
  return (
    <header
      ref={glassRef}
      className="app-drag msm-titlebar absolute inset-x-0 top-0 z-40 flex h-12 items-center justify-between pl-5 pr-2"
    >
      {glassFilter}
      <div className="flex items-center gap-2.5">
        <img src={brandIcon} alt="" className="h-6 w-6 rounded-[7px] object-cover" />
        <span className="text-[13px] font-medium tracking-wide text-ink">喵星图</span>
      </div>
      <div className="app-no-drag flex h-full items-center">
        {targetTheme && (
          <button
            type="button"
            title={`${targetTheme.isDark ? '切换到夜间外观' : '切换到日间外观'}${followingSystem ? '（当前跟随系统）' : ''}`}
            onClick={() => setTheme(targetTheme.id)}
            className="flex h-full w-[46px] items-center justify-center text-ink-2 transition-colors hover:bg-hover hover:text-ink"
          >
            {targetTheme.isDark ? <IconMoon size={14} /> : <IconSun size={14} />}
          </button>
        )}
        <button
          type="button"
          title="设置"
          onClick={onOpenSettings}
          className={`flex h-full w-[46px] items-center justify-center transition-colors hover:bg-hover ${
            settingsActive ? 'text-accent' : 'text-ink-2 hover:text-ink'
          }`}
        >
          <IconSettings size={14} />
        </button>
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
  menu: MenuNode[]
  activePageId: string | null
  expanded: boolean
  onToggleExpanded(): void
  onOpenPage(pageId: string): void
}

function Sidebar({
  menu,
  activePageId,
  expanded,
  onToggleExpanded,
  onOpenPage
}: SidebarProps) {
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([])
  const asideRef = useRef<HTMLElement | null>(null)
  const home = activePageId === 'core:home'
  const showBall = home && !expanded
  const iconOnly = !home && !expanded
  const toggleGroup = (key: string): void => {
    setCollapsedGroups((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    )
  }

  const leafClass = (active: boolean): string =>
    'relative z-10 flex shrink-0 items-center rounded-full text-sm transition-colors duration-normal ' +
    (iconOnly ? 'h-10 w-10 justify-center ' : 'gap-3 px-3 py-2.5 ') +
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
  }, [measurePill, activePageId, expanded, menu, collapsedGroups])

  const activeAttr = (pageId: string): string | undefined =>
    pageId === activePageId ? 'true' : undefined

  const { glassRef, glassFilter } = useLiquidGlass('msm-glass-sidebar', 22, 16)

  // 首页三级展开时，点击侧栏外部收起为悬浮球
  useEffect(() => {
    if (!home || !expanded) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null
      if (target instanceof Node && asideRef.current?.contains(target)) return
      onToggleExpanded()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [home, expanded, onToggleExpanded])

  return (
    <aside
      ref={(node) => {
        asideRef.current = node
        glassRef(node)
      }}
      className={`msm-sidebar absolute left-3 top-1/2 z-30 flex -translate-y-1/2 flex-col overflow-hidden transition-[width,height,border-radius] duration-normal ${
        showBall
          ? 'h-[50px] w-[50px] rounded-full'
          : `min-h-[60vh] max-h-[calc(100vh-7rem)] ${iconOnly ? 'w-[50px] rounded-[25px]' : 'w-[224px] rounded-[24px]'}`
      }`}
    >
      {glassFilter}
      {showBall ? (
        <button
          type="button"
          title="展开侧边栏"
          onClick={onToggleExpanded}
          className="msm-sidebar-content flex h-full w-full items-center justify-center text-ink-2 transition-colors hover:text-ink"
        >
          <IconSidebar size={20} />
        </button>
      ) : (
        <>
      {iconOnly ? (
        <nav ref={navRef} className="msm-sidebar-content relative flex min-h-0 flex-1 flex-col items-center gap-1.5 overflow-y-auto py-2">
          {pill && (
            <span
              aria-hidden
              className="msm-nav-indicator"
              style={{
                transform: `translate(${pill.x}px, ${pill.y}px)`,
                width: pill.w,
                height: pill.h,
                borderRadius: 9999
              }}
            />
          )}
          {menu.flatMap((entry) => {
            if (entry.children) {
              return entry.children.flatMap((child) =>
                child.pageId
                  ? [
                      <button
                        key={child.id}
                        type="button"
                        title={child.label}
                        data-nav-active={activeAttr(child.pageId)}
                        onClick={() => onOpenPage(child.pageId!)}
                        className={leafClass(child.pageId === activePageId)}
                      >
                        {menuIcon(child.icon, child.pageId)}
                      </button>
                    ]
                  : []
              )
            }
            return entry.pageId
              ? [
                  <button
                    key={entry.id}
                    type="button"
                    title={entry.label}
                    data-nav-active={activeAttr(entry.pageId)}
                    onClick={() => onOpenPage(entry.pageId!)}
                    className={leafClass(entry.pageId === activePageId)}
                  >
                    {menuIcon(entry.icon, entry.pageId)}
                  </button>
                ]
              : []
          })}
        </nav>
      ) : (
        <>
          <nav
            ref={navRef}
            className="msm-sidebar-content relative flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-[5px] pb-2 pt-2"
          >
            {pill && (
              <span
                aria-hidden
                className="msm-nav-indicator"
                style={{
                  transform: `translate(${pill.x}px, ${pill.y}px)`,
                  width: pill.w,
                  height: pill.h,
                  borderRadius: 9999
                }}
              />
            )}
            {menu.map((entry) => {
              if (entry.children) {
                const key = entry.id
                const isCollapsed = collapsedGroups.includes(key)
                const hasActive = entry.children.some((child) => child.pageId === activePageId)
                return (
                  <div key={key} className="flex flex-col gap-1">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleGroup(key)}
                      className={
                        'flex shrink-0 items-center justify-between rounded-full px-3.5 py-3 text-left text-sm transition-colors duration-fast hover:bg-hover hover:text-ink ' +
                        (hasActive ? 'text-ink' : 'text-ink-2')
                      }
                    >
                      <span className="flex items-center gap-2.5">
                        {menuIcon(entry.icon)}
                        <span>{entry.label}</span>
                      </span>
                      <IconChevronRight
                        size={14}
                        className={isCollapsed ? '' : 'rotate-90 transition-transform'}
                      />
                    </button>
                    {!isCollapsed &&
                      entry.children.map((child) =>
                        child.pageId ? (
                          <button
                            key={child.id}
                            type="button"
                            data-nav-active={activeAttr(child.pageId)}
                            onClick={() => onOpenPage(child.pageId!)}
                            className={leafClass(child.pageId === activePageId)}
                          >
                            {menuIcon(child.icon, child.pageId)}
                            <span>{child.label}</span>
                          </button>
                        ) : null
                      )}
                  </div>
                )
              }
              if (!entry.pageId) return null
              return (
                <button
                  key={entry.id}
                  type="button"
                  data-nav-active={activeAttr(entry.pageId)}
                  onClick={() => onOpenPage(entry.pageId!)}
                  className={leafClass(entry.pageId === activePageId)}
                >
                  {menuIcon(entry.icon, entry.pageId)}
                  <span>{entry.label}</span>
                </button>
              )
            })}
          </nav>
        </>
      )}
      <button
        type="button"
        onClick={onToggleExpanded}
        title={expanded ? '收起侧边栏' : '展开侧边栏'}
        className="mx-auto mb-3 mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-hover hover:text-ink"
      >
        {expanded ? <IconChevronLeft size={18} /> : <IconChevronRight size={18} />}
      </button>
        </>
      )}
    </aside>
  )
}

export default function App() {
  const [state, setState] = useState<ShellState>(INITIAL_STATE)
  const [sidebarExpanded, setSidebarExpanded] = useState(false)
  // 只有进入首页才重置层级：首页展示悬浮球；从首页带三级离开则保持三级
  useEffect(() => {
    if (state.activePageId === 'core:home') setSidebarExpanded(false)
  }, [state.activePageId])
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
  const activeGroup = state.activePageId
    ? state.menu.find((entry) =>
        entry.children?.some((child) => child.pageId === state.activePageId)
      )
    : undefined

  const toggleSidebarExpanded = (): void => setSidebarExpanded((prev) => !prev)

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
      menu={state.menu}
      settingsSections={state.settingsSections}
      mediaActions={state.mediaActions}
      pageWidgets={state.pageWidgets}
    >
      <ShellStatusProvider>
        <div
          className="msm-canvas-texture relative h-full overflow-hidden bg-canvas text-ink"
          style={
            {
              '--shell-inset-left': chromeRevealed ? (sidebarExpanded ? '244px' : '74px') : '0px',
              transition: '--shell-inset-left 250ms cubic-bezier(0.2, 0, 0, 1)'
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
                      <div className="flex h-full flex-col gap-2 pb-11 pl-[calc(var(--shell-inset-left,0px)+12px)] pr-3 pt-[60px]">
                        {activeGroup && (
                          <nav className="app-no-drag flex h-8 shrink-0 items-center gap-1 overflow-x-auto">
                            {activeGroup.children
                              ?.filter((child) => child.pageId)
                              .map((child) => (
                                <button
                                  key={child.id}
                                  type="button"
                                  onClick={() => openPage(child.pageId!)}
                                  className={`h-8 shrink-0 rounded-full px-3 text-xs transition-colors ${
                                    child.pageId === state.activePageId
                                      ? 'bg-[var(--bg-tertiary)] text-ink shadow-xs'
                                      : 'text-ink-3 hover:text-ink-2'
                                  }`}
                                >
                                  {child.label}
                                </button>
                              ))}
                          </nav>
                        )}
                        <div className="msm-surface-glass min-h-0 flex-1 overflow-hidden rounded-[22px]">
                          <ActiveComponent />
                        </div>
                      </div>
                    )}
                  </PluginErrorBoundary>
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-4 text-ink-2">
                    <p>没有可用的界面页面：默认 UI 插件未提供页面</p>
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
              settingsActive={activeGroup?.id === 'group:settings'}
              onOpenSettings={() => openPage('core:settings.general')}
              onMinimize={minimizeWindow}
              onToggleMaximize={toggleMaximizeWindow}
              onClose={closeWindow}
            />
          )}
          {chromeRevealed && (
            <Sidebar
              menu={state.menu.filter((entry) => entry.id !== 'group:settings')}
              activePageId={state.activePageId}
              expanded={sidebarExpanded}
              onToggleExpanded={toggleSidebarExpanded}
              onOpenPage={openPage}
            />
          )}
          {chromeRevealed && <StatusBarContent fallbackTitle={activePage?.title ?? '喵星图'} />}
          {/* 菜单未展开时没有标题栏，补一条与标题栏同高的拖拽带，窗口仍可拖动/双击最大化 */}
          {!chromeRevealed && <div className="app-drag fixed inset-x-0 top-0 z-40 h-12" />}
          {!chromeRevealed && <FloatingClose onClose={closeWindow} />}
          <ScrollIndicator />
          <TaskOverlay />
          <OverlayHost />
          <MediaDetailHost />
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
