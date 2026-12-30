import type { ComponentType } from 'react'
import { isKnownChannel, type ChannelInput, type ChannelName, type ChannelOutput } from '../contracts/index'
import type { AiTask } from '../contracts/domains/ai'
import type { MediaFileDto } from '../contracts/domains/media'
import type {
  NetRequestInput,
  NetResponse,
  PluginInstallPackageResult
} from '../contracts/domains/plugins'
import type { PluginManifest } from '../plugin-kernel/manifest'
import type { ThemeDefinition } from '../theme/registry'

/** 外部插件经 MSM_HOST.sdk 使用：图库缩略图 / 原图的 media:// 地址 */
export { photoUrl, thumbnailUrl, type ThumbnailQuality } from '../media/media-url'

export interface PageMenuMeta {
  /** 挂到宿主已有的分组（如 settings）；不填为一级菜单 */
  parent?: string
  /** 菜单文案；缺省用页面 title */
  label?: string
  /** 菜单图标名：宿主内置 chart / map / store / shield 等，缺省按页面规则回落 */
  icon?: string
  order?: number
  hidden?: boolean
}

export interface PageContribution {
  id: string
  title: string
  component: ComponentType
  /** 页面自行铺满窗口（沉浸首屏类页面），壳层不再注入顶栏/侧边栏内边距 */
  edgeToEdge?: boolean
  /** 导航元数据：宿主解析成菜单树，UI 插件只负责渲染 */
  menu?: PageMenuMeta
}

/** 宿主解析后的菜单节点；默认 UI 插件只消费，不再自己拼树 */
export interface MenuNode {
  id: string
  label: string
  pageId?: string
  icon?: string
  order: number
  /** 叶子页面由哪个插件贡献（宿主派生，只读） */
  plugin?: string
  children?: MenuNode[]
}

/** 设置分区：宿主聚合到「设置 → 插件设置」，不进入主菜单 */
export interface SettingsSectionContribution {
  id: string
  title: string
  /**
   * @deprecated 插件设置改为在 manifest.json 的 settings 中声明设置项，由宿主内置 UI 渲染；
   * 自绘设置界面已被宿主接管覆盖，此字段仅保留兼容。
   */
  component?: ComponentType<Record<string, unknown>>
  order?: number
  description?: string
}

export type RegisteredSettingsSection = SettingsSectionContribution & { plugin: string }

export interface MediaActionWhen {
  fileTypes?: Array<'image' | 'video'>
  /** 需要选中的最少文件数；默认 1 */
  minFiles?: number
  /** 允许选中的最多文件数；默认 1（不声明时不会出现在多选栏） */
  maxFiles?: number
}

/** 媒体上下文动作：详情浮层与图库多选栏触发，不进入菜单 */
export interface MediaActionContribution {
  id: string
  label: string
  order?: number
  when?: MediaActionWhen
  run(files: MediaFileDto[]): void | Promise<void>
}

export type RegisteredMediaAction = MediaActionContribution & { plugin: string }

export type PageWidgetSize = 'auto' | 'full'

/** 页面内小组件：挂到宿主公开页面（如 core:sync），由该页面决定渲染位置 */
export interface PageWidgetContribution {
  id: string
  /** 目标页面 id；可指向内置页面 */
  pageId: string
  component: ComponentType<Record<string, unknown>>
  order?: number
  /** 卡片占用尺寸：默认 auto 按内容适配，full 横向占满整行（当前由 core:sync 卡片流消费） */
  size?: PageWidgetSize
}

export type RegisteredPageWidget = PageWidgetContribution & { plugin: string }

/** 宿主浮层：插件只提供组件，层级/关闭/焦点由宿主管理 */
export interface OverlayDescriptor {
  id?: string
  title: string
  component: ComponentType<Record<string, unknown>>
  props?: Record<string, unknown>
  size?: 'sm' | 'md' | 'lg'
}

/** 侧边栏叶子入口：点击打开对应页面 */
export interface SidebarPageEntry {
  pageId: string
  label: string
  order?: number
}

/** 侧边栏分组入口：展开显示子页面，如「设置 → 插件管理」 */
export interface SidebarGroupEntry {
  label: string
  order?: number
  children: SidebarPageEntry[]
}

export type SidebarEntryContribution = SidebarPageEntry | SidebarGroupEntry

export function isSidebarGroup(entry: SidebarEntryContribution): entry is SidebarGroupEntry {
  return 'children' in entry
}

/** 图库卡片密度：视图可按需响应（不支持则忽略） */
export type GalleryDensity = 'sm' | 'md' | 'lg'

/** 图库视图拿到的数据由宿主提供，视图只负责呈现与交互回调 */
export interface GalleryViewProps {
  files: MediaFileDto[]
  onOpen(file: MediaFileDto): void
  onToggleFavorite(file: MediaFileDto): void
  /** 滚动接近底部时请求下一页 */
  onLoadMore(): void
  loadingMore: boolean
  /** 卡片密度（用户可调） */
  density?: GalleryDensity
  /** 宿主批量选择模式；内置视图与插件注册的布局都会收到，不支持的视图忽略即可 */
  selection?: {
    enabled: boolean
    selectedIds: number[]
    onToggle(id: number): void
  }
}

/** 图库布局策略贡献：grid 为内置默认，后续时间轴/瀑布流等可经插件注册 */
export interface GalleryViewContribution {
  id: string
  label: string
  component: ComponentType<GalleryViewProps>
  order?: number
}

const deprecatedWarnings = new Set<string>()

/** 宿主/插件兼容层统一告警：同一插件同一 API 只提示一次 */
export function warnDeprecated(plugin: string, api: string, hint: string): void {
  const key = `${plugin}\u0000${api}`
  if (deprecatedWarnings.has(key)) return
  deprecatedWarnings.add(key)
  console.warn(`[MeowStarMap][deprecated] ${plugin} · ${api}：${hint}`)
}

/** 契约调用的渲染层入口（窗口桥由 preload 注入） */
export async function invoke<K extends ChannelName>(
  channel: K,
  input: ChannelInput<K>
): Promise<ChannelOutput<K>> {
  const bridge = window.msm
  if (!bridge) throw new Error('主进程桥接不可用（preload 未注入）')
  if (!isKnownChannel(channel)) throw new Error(`未知通道: ${String(channel)}`)
  return (await bridge.call(channel, input)) as ChannelOutput<K>
}

export interface PluginAiInput {
  /** PNG/JPEG/WebP data URL */
  image: string
  /** 需要编辑的区域蒙版（白色为编辑区，PNG data URL） */
  mask?: string
  /** 超分倍率（仅 upscale） */
  scale?: 2 | 4
}

/** 宿主统一端侧 AI 入口：插件只声明任务，不接触模型、下载或推理运行时 */
export interface PluginAiApi {
  run(task: AiTask, input: PluginAiInput): Promise<{ dataUrl: string }>
}

export type PluginNetRequest = Omit<NetRequestInput, 'plugin'>

/** 宿主注入的 P2P 封装：只暴露 DataChannel；限速与预算由宿主执行 */
export interface PluginP2PSession {
  readonly id: string
  readonly role: 'sender' | 'receiver'
  send(data: Uint8Array | string): Promise<void>
  onMessage(listener: (data: Uint8Array | string) => void): () => void
  onIceCandidate(listener: (candidate: RTCIceCandidateInit) => void): () => void
  onStateChange(listener: (state: RTCPeerConnectionState) => void): () => void
  onOpen(listener: () => void): () => void
  onClose(listener: () => void): () => void
  createOffer(): Promise<RTCSessionDescriptionInit>
  createAnswer(): Promise<RTCSessionDescriptionInit>
  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void>
  addIceCandidate(candidate: RTCIceCandidateInit): Promise<void>
  /** DTLS 证书指纹（用于 SAS 人工核对；不可用时为空） */
  dtlsFingerprints(): Promise<{ local?: string; remote?: string }>
  close(): void
}

export const pluginMotionModes = ['auto', 'full', 'reduced', 'off'] as const
export type PluginMotionMode = (typeof pluginMotionModes)[number]
export type PluginMotionLevel = Exclude<PluginMotionMode, 'auto'>
export const pluginMotionGroups = ['controls', 'navigation', 'overlays', 'feedback', 'gallery'] as const
export type PluginMotionGroup = (typeof pluginMotionGroups)[number]

/** 宿主动效偏好快照（只读）：自带 UI 与 Shell 共用同一份设置 */
export interface PluginMotionState {
  /** 用户选择的档位；auto 跟随系统减少动态 */
  mode: PluginMotionMode
  /** 当前生效档位（auto 已按系统偏好解析） */
  effective: PluginMotionLevel
  /** 各分组开关（用户偏好） */
  groups: Record<PluginMotionGroup, boolean>
  /** 当前档位的说明（如系统减少动态），无则为空串 */
  reason: string
  /** 某分组实际生效档位：分组关闭时为 off */
  level(group: PluginMotionGroup): PluginMotionLevel
}

export interface PluginMotionDurations {
  press: number
  quick: number
  release: number
  switch: number
  nav: number
  panel: number
  exit: number
  load: number
}

export interface PluginMotionApi {
  /** 读取当前快照（每次返回新对象，修改不影响宿主） */
  get(): PluginMotionState
  /** 偏好或系统减少动态变化时回调，返回取消订阅函数 */
  subscribe(listener: () => void): () => void
  /** 项目预设时长（毫秒），与根节点 CSS 变量 --msm-* 同源 */
  durations: Readonly<PluginMotionDurations>
}

export interface RendererPluginContext {
  manifest: PluginManifest
  registerPage(page: PageContribution): void
  /**
   * @deprecated 旧侧边栏入口兼容路径；新插件请在 registerPage 上使用 menu 元数据。
   */
  registerSidebarEntry(entry: SidebarEntryContribution): void
  registerGalleryView(view: GalleryViewContribution): void
  /**
   * @deprecated 设置项请在 manifest.json 的 settings 字段声明，由宿主内置 UI 渲染；
   * 自绘设置界面将被宿主接管覆盖并记录弃用警告。
   */
  registerSettingsSection(section: SettingsSectionContribution): void
  /** 媒体上下文动作：由宿主注入详情/批量操作区 */
  registerMediaAction(action: MediaActionContribution): void
  /** 页面内小组件：挂到指定宿主页面（需声明 page.widget 插槽） */
  registerPageWidget(widget: PageWidgetContribution): void
  /** 注册主题：UI 插件必须同时适配日间与夜间；插件首次安装且用户未选过主题时默认继承 */
  registerTheme(theme: ThemeDefinition): void
  invoke: typeof invoke
  /** 插件命名空间存储（宿主持久化，卸载清理） */
  storage: {
    get<T = unknown>(key: string): Promise<T | null>
    set(key: string, value: unknown): Promise<void>
    remove(key: string): Promise<void>
  }
  /** 宿主浮层：用于解码器这类没有菜单入口的工具 UI */
  ui: {
    openOverlay(descriptor: OverlayDescriptor): string
    closeOverlay(id?: string): void
    /** 打开宿主媒体详情预览（全屏详情浮层，含照片工坊等媒体动作） */
    openMediaDetail(mediaId: number): void
    /** 宿主动效偏好：只读快照与变化订阅；自绘内容据此决定是否播放自身动效 */
    motion: PluginMotionApi
  }
  /** 宿主内置端侧 AI：任务级接口，模型由用户在宿主入口选择/授权下载 */
  ai: PluginAiApi
  /** 宿主代理网络：只允许 manifest 声明且用户批准的域名/端点 */
  net: {
    request(input: PluginNetRequest): Promise<NetResponse>
    /** 点对点 DataChannel（需 net.p2p 权限，首次使用弹窗授权） */
    p2p: {
      connect(options: {
        role: 'sender' | 'receiver'
        transferBytes?: number
      }): Promise<PluginP2PSession>
    }
  }
  /** 宿主托管密钥：只写不读，供 net.request 的 auth 引用 */
  secrets: {
    set(secretId: string, value: string): Promise<void>
    remove(secretId: string): Promise<void>
    has(secretId: string): Promise<boolean>
  }
  /** 调用后台 handler（本插件后台注册；无需轮询 storage） */
  handlers: {
    call(name: string, payload?: unknown): Promise<unknown>
    /** 跨插件调用：调用方清单须声明 handlers.call 权限 */
    callOther(plugin: string, name: string, payload?: unknown): Promise<unknown>
  }
  /** 订阅本插件后台经 ctx.events.emit 推送的事件 */
  events: {
    on(name: string, listener: (payload: unknown) => void): () => void
  }
  /** 请求宿主安装/更新插件包：宿主校验签名并弹窗确认，插件自身不落盘 */
  install: {
    requestPackage(packageBase64: string): Promise<PluginInstallPackageResult>
  }
}

export interface RendererPlugin {
  manifest: PluginManifest
  activate(ctx: RendererPluginContext): void | Promise<void>
  deactivate?(): void
}
