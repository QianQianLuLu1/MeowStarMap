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
  IconSparkles,
  IconStar,
  IconTag,
  IconTask,
  IconTrash,
  IconUndo
} from '@shared/plugin-ui/icons'
import type { PluginInfo } from '@shared/contracts/domains/plugins'
import { registerTheme, type ThemeDefinition } from '@shared/theme/registry'
import brandIcon from '@brand/app-64.png'
import { adoptPluginTheme, useTheme } from '@shared/theme/theme-controller'
import { BUILTIN_RENDERER_PLUGINS } from './builtin-registry'
import { evaluatePluginBundle } from './plugin-loader'
import { PluginErrorBoundary } from './shell/PluginErrorBoundary'
import { onPluginEvent } from './shell/plugin-events'
import { motionMs, planNavIndicator, sampleMotion, useMotionSettings, type NavIndicatorRect } from '@plugins/core-ui/motion'
import { ScrollIndicator } from './shell/ScrollIndicator'
import { NoticeOverlay } from './shell/NoticeOverlay'
import { UpdateNotice } from './shell/UpdateNotice'
import { useLiquidGlass } from '@shared/plugin-ui/liquid-glass'
import { buildMenu } from './shell/menu'
import { resolveStartupPageId, shouldRevealChrome } from './shell/start-page'
import { closeOverlay, openOverlay, OverlayHost } from './shell/overlay-host'
import { MediaDetailHost, openMediaDetail } from './shell/media-detail-host'
import { createP2PApi } from './plugin-host/p2p'
import { createMotionApi } from './plugin-host/motion'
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
        registerSettingsSection: (section) => {
          warnDeprecated(
            plugin.manifest.name,
            'ctx.registerSettingsSection',
            '请在 manifest.json 的 settings 中声明设置项；自绘设置界面已被宿主接管覆盖'
          )
          stagedSettings.push(section)
        },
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
          openMediaDetail,
          motion: createMotionApi()
        },
        install: {
          requestPackage: (packageBase64) =>
            invoke('plugins:install-package', { package: packageBase64 })
        },
        ai: {
          run: (task, input) =>
            invoke('ai:run', { plugin: plugin.manifest.name, task, ...input })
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
    // 启动直接落在画廊；沉浸首页由用户从侧栏手动切回
    activePageId: resolveStartupPageId(pages, menu)
  }
}

function PageContent({
  page,
  edgeToEdge = page.edgeToEdge,
  children
}: {
  page: RegisteredPage
  edgeToEdge?: boolean
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const previous = useRef<string | null>(null)
  const animation = useRef<Animation | null>(null)
  const level = useMotionSettings().level('navigation')
  const builtin = page.plugin === 'meow-star-map.core-ui'
  const id = page.id === 'core:home' ? 'core:gallery' : page.id
  const move = builtin && !edgeToEdge && level === 'full'

  useLayoutEffect(() => {
    const node = ref.current
    const changed = previous.current !== id
    previous.current = id
    if (!node || level === 'off' || !changed) {
      animation.current?.cancel()
      return
    }
    if (level === 'full') sampleMotion()
    const running = animation.current?.playState === 'running'
    const visual = running ? getComputedStyle(node) : null
    const start = move ? 0.55 : 0.65
    const opacity = visual ? Number(visual.opacity) : start
    const translate = visual ? visual.translate : '0 6px'
    animation.current?.cancel()
    // @core-change: 内置页面快速切换时直接接续可见帧，避免每次重新变暗和下沉。
    const entering = { opacity: builtin ? opacity : start, ...(move ? { translate: translate === 'none' ? '0 0' : translate } : {}) }
    const end = { opacity: 1, ...(move ? { translate: '0 0' } : {}) }
    const replay = running && !builtin
    const frames = replay
      ? [
          { opacity, easing: 'ease-out' },
          { ...entering, offset: 0.24, easing: 'cubic-bezier(0.2,0,0,1)' },
          end
        ]
      : [entering, end]
    animation.current = node.animate(frames, {
      duration: level === 'full' ? motionMs.switch : 100,
      easing: replay ? 'linear' : 'cubic-bezier(0.2,0,0,1)'
    })
  }, [id, level, move, builtin, edgeToEdge])
  useLayoutEffect(() => () => animation.current?.cancel(), [])

  return (
    <div ref={ref} className="h-full min-h-0" data-msm-page={id}
      data-msm-extension={builtin ? undefined : ''}>
      {children}
    </div>
  )
}

function BootScreen({ text, error = false }: { text: string; error?: boolean }) {
  return (
    <div data-msm-scope="shell" className="flex h-full items-center justify-center bg-canvas text-sm text-ink-2">
      <span role={error ? 'alert' : 'status'} data-msm-motion="feedback"
        className={error ? 'msm-feedback text-danger' : 'msm-loading'}>{text}</span>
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
  if (pageId === 'core:tasks') return <IconTask size={20} />
  if (pageId === 'core:settings.general') return <IconSettings size={20} />
  if (pageId === 'core:settings.import') return <IconImport size={20} />
  if (pageId === 'core:settings.history') return <IconUndo size={20} />
  if (pageId === 'core:settings.diagnostics') return <IconPulse size={20} />
  if (pageId === 'core:about') return <IconInfo size={20} />
  if (pageId === 'core:settings.plugins') return <IconList size={20} />
  if (pageId === 'core:settings.appearance') return <IconPalette size={20} />
  if (pageId === 'core:settings.ai') return <IconSparkles size={20} />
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

function useShellGlass(id: string, radius: number, strength: number) {
  const { glassRef, glassFilter } = useLiquidGlass(id, radius, strength)
  const [fullGlass, setFullGlass] = useState(() => document.documentElement.dataset.glass === 'full')
  useLayoutEffect(() => {
    const root = document.documentElement
    const observer = new MutationObserver(() => setFullGlass(root.dataset.glass === 'full'))
    observer.observe(root, { attributes: true, attributeFilter: ['data-glass'] })
    return () => observer.disconnect()
  }, [])
  return fullGlass ? { glassRef, glassFilter } : { glassRef: undefined, glassFilter: null }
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
  const { glassRef, glassFilter } = useShellGlass('msm-glass-titlebar', 14, 10)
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
        <img src={brandIcon} alt="" className="h-6 w-6 rounded-[7px] object-contain" />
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
    <footer data-msm-inset="" data-msm-motion="navigation" className="msm-statusbar absolute inset-x-0 bottom-0 z-30 flex h-8 items-center justify-between pl-[calc(var(--msm-local-inset,0px)+1.5rem)] pr-6 text-[11px] text-ink-2 drop-shadow-[0_1px_2px_rgba(255,255,255,0.7)]">
      <span className="truncate">{left}</span>
      <span key={right} role="status" data-msm-motion="feedback" className="msm-feedback truncate">{right}</span>
    </footer>
  )
}

interface SidebarProps {
  menu: MenuNode[]
  activePageId: string | null
  /** 大屏首页使用悬浮球形态；工作台模式按普通页面显示完整/图标栏 */
  homeImmersive: boolean
  expanded: boolean
  onToggleExpanded(): void
  onOpenPage(pageId: string): void
}

function Sidebar({
  menu,
  activePageId,
  homeImmersive,
  expanded,
  onToggleExpanded,
  onOpenPage
}: SidebarProps) {
  const [collapsedGroups, setCollapsedGroups] = useState<string[]>([])
  const asideRef = useRef<HTMLElement | null>(null)
  const home = homeImmersive && activePageId === 'core:home'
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

  const navRef = useRef<HTMLElement | null>(null)
  const pillRef = useRef<HTMLSpanElement | null>(null)
  const selected = useRef<string | null>(null)
  const indicatorAnimations = useRef<Animation[]>([])
  const animateNavigation = useMotionSettings().level('navigation') === 'full'

  const cancelIndicatorAnimations = useCallback(() => {
    for (const animation of indicatorAnimations.current) animation.cancel()
    indicatorAnimations.current = []
  }, [])
  useLayoutEffect(() => () => cancelIndicatorAnimations(), [cancelIndicatorAnimations])

  useLayoutEffect(() => {
    const nav = navRef.current
    const pill = pillRef.current
    const changed = selected.current !== activePageId
    selected.current = activePageId
    if (!nav || !pill) return
    pill.style.transformOrigin = 'center'
    const target = nav.querySelector<HTMLElement>('[data-nav-active="true"]')
    let disposed = false
    let resizePending = false

    const readVisual = (): NavIndicatorRect | null => {
      const box = pill.getBoundingClientRect()
      if (box.width <= 0 || box.height <= 0) return null
      const host = nav.getBoundingClientRect()
      return {
        left: box.left - host.left + nav.scrollLeft,
        top: box.top - host.top + nav.scrollTop,
        width: box.width,
        height: box.height
      }
    }

    const measure = (move: boolean): void => {
      if (!target || target.offsetWidth <= 0 || target.offsetHeight <= 0) {
        cancelIndicatorAnimations()
        pill.hidden = true
        return
      }
      const to = {
        left: target.offsetLeft,
        top: target.offsetTop,
        width: target.offsetWidth,
        height: target.offsetHeight
      }
      // 只有换选项才测量当前视觉矩形；展开、缩放和首次定位直接对齐目标。
      const from = move && !pill.hidden && pill.style.width ? readVisual() : null
      const plan = planNavIndicator({
        from,
        to,
        container: { width: nav.clientWidth, height: nav.clientHeight },
        animate: move && animateNavigation
      })
      cancelIndicatorAnimations()
      if (plan.kind === 'hide' || !plan.style) {
        pill.hidden = true
        return
      }
      pill.hidden = false
      pill.style.width = plan.style.width
      pill.style.height = plan.style.height
      pill.style.translate = plan.style.translate
      pill.style.scale = plan.style.scale
      if (plan.kind !== 'animate' || !plan.animation) return
      const options: KeyframeAnimationOptions = { duration: plan.animation.duration, fill: 'none' }
      const running = [
        pill.animate(plan.animation.translateKeyframes as unknown as Keyframe[], options),
        pill.animate(plan.animation.scaleKeyframes as unknown as Keyframe[], options)
      ]
      indicatorAnimations.current = running
      void Promise.all(running.map(animation => animation.finished)).then(() => {
        if (disposed) return
        indicatorAnimations.current = indicatorAnimations.current.filter(animation => !running.includes(animation))
        if (resizePending) {
          resizePending = false
          measure(false)
        }
      }).catch(() => {})
    }

    measure(changed && animateNavigation)
    const observer = new ResizeObserver(() => {
      if (indicatorAnimations.current.some(animation => animation.playState === 'running')) {
        resizePending = true
        return
      }
      measure(false)
    })
    observer.observe(nav)
    if (target) observer.observe(target)
    return () => {
      disposed = true
      observer.disconnect()
    }
  }, [activePageId, expanded, menu, collapsedGroups, animateNavigation, cancelIndicatorAnimations])

  // 切换悬浮球、图标和展开菜单时，先测新内容的自然高度，再从上帧的实际高度过渡。
  // 宽度和左内距仍由同一 CSS 时间线驱动，避免测量图标时更改内容区宽度。
  const previousHeight = useRef(0)
  useLayoutEffect(() => {
    const aside = asideRef.current
    if (!aside) return
    const start = previousHeight.current
    const end = aside.offsetHeight
    const size = (height: number) => ({ height: height + 'px', minHeight: height + 'px', maxHeight: height + 'px' })
    const animation = animateNavigation && start && start !== end
      ? aside.animate([size(start), size(end)], { duration: motionMs.nav, easing: 'cubic-bezier(0.2,0,0,1)' })
      : null
    previousHeight.current = start || end
    const observer = new ResizeObserver(([entry]) => {
      previousHeight.current = entry?.borderBoxSize[0]?.blockSize ?? aside.offsetHeight
    })
    observer.observe(aside, { box: 'border-box' })
    return () => {
      observer.disconnect()
      animation?.cancel()
    }
  }, [showBall, iconOnly, animateNavigation])

  const activeAttr = (pageId: string): string | undefined =>
    pageId === activePageId ? 'true' : undefined

  const { glassRef, glassFilter } = useShellGlass('msm-glass-sidebar', 22, 16)

  const connectAside = useCallback((node: HTMLElement | null) => {
    asideRef.current = node
    glassRef?.(node)
  }, [glassRef])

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
      data-msm-motion="navigation"
      data-msm-sample=""
      data-msm-inset=""
      ref={connectAside}
      className={`msm-sidebar absolute left-3 top-1/2 z-30 flex -translate-y-1/2 flex-col overflow-hidden whitespace-nowrap ${
        showBall
          ? 'h-[50px] rounded-[25px]'
          : `min-h-[60vh] max-h-[calc(100vh-7rem)] ${iconOnly ? 'rounded-[25px]' : 'rounded-[24px]'}`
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
        <nav ref={navRef} className="msm-sidebar-content relative flex min-h-0 w-[48px] flex-1 flex-col items-center gap-1.5 overflow-y-auto py-2">
          <span ref={pillRef} aria-hidden className="msm-nav-indicator" />
          {menu.flatMap((entry) => {
            if (entry.children) {
              return entry.children.flatMap((child) =>
                child.pageId
                  ? [
                      <button
                        key={child.id}
                        type="button"
                        title={child.label}
                        aria-current={child.pageId === activePageId ? 'page' : undefined}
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
                    aria-current={entry.pageId === activePageId ? 'page' : undefined}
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
            className="msm-sidebar-content relative flex min-h-0 min-w-[222px] flex-1 flex-col gap-1 overflow-y-auto px-[5px] pb-2 pt-2"
          >
            <span ref={pillRef} aria-hidden className="msm-nav-indicator" />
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
                        className={isCollapsed ? 'msm-nav-chevron' : 'msm-nav-chevron rotate-90'}
                      />
                    </button>
                    {!isCollapsed &&
                      entry.children.map((child) =>
                        child.pageId ? (
                          <button
                            key={child.id}
                            type="button"
                            aria-current={child.pageId === activePageId ? 'page' : undefined}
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
                  aria-current={entry.pageId === activePageId ? 'page' : undefined}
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
  const [homeMode, setHomeMode] = useState<'bigscreen' | 'workspace'>('bigscreen')
  const homeModeRef = useRef(homeMode)
  homeModeRef.current = homeMode
  const [sidebarExpanded, setSidebarExpanded] = useState(false)
  // 只有进入大屏沉浸首页才重置层级：首页展示悬浮球；工作台按普通页面保留侧栏状态
  useEffect(() => {
    if (state.activePageId === 'core:home' && homeMode === 'bigscreen') setSidebarExpanded(false)
  }, [state.activePageId, homeMode])
  const [chromeRevealed, setChromeRevealed] = useState(false)
  // 非首页与工作台首页直接展开壳层；大屏首页的沉浸隐藏由 openPage 复位，下滑后由 GalleryPage 展开
  useEffect(() => {
    if (!state.activePageId) return
    if (shouldRevealChrome(state.activePageId, homeMode)) setChromeRevealed(true)
  }, [state.activePageId, homeMode])
  const [maximized, setMaximized] = useState(false)
  const booted = useRef(false)

  // 窗口最大化状态：挂载时读一次，之后跟随主进程事件（拖拽区双击最大化也能同步图标）
  useEffect(() => {
    let cancelled = false
    const applySettings = (value: { fontSize?: string; homeMode?: string }): void => {
      if (value.fontSize) document.documentElement.dataset.fontSize = value.fontSize
      if (value.homeMode === 'bigscreen' || value.homeMode === 'workspace') setHomeMode(value.homeMode)
    }
    invoke('settings:get', undefined)
      .then((value) => {
        if (!cancelled) applySettings(value)
      })
      .catch(() => {})
    // 开发态热更新可能短暂出现旧 preload 不认识新事件，订阅失败不应影响界面
    let off: (() => void) | undefined
    try {
      off = window.msm?.on('settings:changed', (payload) => {
        if (payload && typeof payload === 'object') applySettings(payload as { fontSize?: string; homeMode?: string })
      })
    } catch {
      off = undefined
    }
    return () => {
      cancelled = true
      off?.()
    }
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

  const openPage = useCallback((pageId: string, options?: { fromScroll?: boolean }) => {
    if (pageId === 'core:home' && !options?.fromScroll && homeModeRef.current !== 'workspace') {
      setChromeRevealed(false)
    }
    setState(prev => prev.activePageId === pageId ? prev : { ...prev, activePageId: pageId })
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
    return <BootScreen error text={`界面启动失败：${state.error ?? '未知错误'}`} />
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
      pages={state.pages.map((page) => ({
        id: page.id,
        title: page.title,
        plugin: page.plugin,
        ...(page.menu?.icon ? { icon: page.menu.icon } : {})
      }))}
      settingsSections={state.settingsSections}
      mediaActions={state.mediaActions}
      pageWidgets={state.pageWidgets}
    >
      <ShellStatusProvider>
        <div
          data-msm-scope="shell"
          data-msm-motion="navigation"
          className="msm-canvas-texture relative h-full overflow-hidden bg-canvas text-ink"
          style={
            {
              '--shell-inset-left': chromeRevealed ? (sidebarExpanded ? '244px' : '74px') : '0px',
              transition: 'background-color var(--msm-release) var(--msm-ease), color var(--msm-release) var(--msm-ease)'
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
                    {activePage.edgeToEdge && !(homeMode === 'workspace' && activePage.id === 'core:home') ? (
                      <PageContent page={activePage}><ActiveComponent /></PageContent>
                    ) : (
                      <div data-msm-inset="" className="flex h-full flex-col gap-2 pb-11 pl-[calc(var(--msm-local-inset,0px)+12px)] pr-3 pt-[60px]">
                        {activeGroup && (
                          <nav className="app-no-drag flex h-8 shrink-0 items-center gap-1 overflow-x-auto">
                            {activeGroup.children
                              ?.filter((child) => child.pageId)
                              .map((child) => (
                                <button
                                  key={child.id}
                                  aria-current={child.pageId === state.activePageId ? 'page' : undefined}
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
                          <PageContent
                            page={activePage}
                            edgeToEdge={activePage.edgeToEdge && !(homeMode === 'workspace' && activePage.id === 'core:home')}
                          >
                            <ActiveComponent />
                          </PageContent>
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
              homeImmersive={homeMode !== 'workspace'}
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
          <NoticeOverlay />
          <UpdateNotice />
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
