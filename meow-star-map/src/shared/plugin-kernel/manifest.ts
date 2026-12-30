import { z } from 'zod'

/** 插件可用插槽白名单 */
export const SLOT_IDS = [
  'page',
  'sidebar.entry',
  'settings.section',
  'page.widget',
  'media.actions',
  'gallery.view',
  'main.handlers'
] as const
export type SlotId = (typeof SLOT_IDS)[number]

/** 插件图标文件大小上限（图标随 plugins:list 以 data URL 返回） */
export const MAX_PLUGIN_ICON_BYTES = 512 * 1024

export const PLUGIN_KINDS = ['core-ui', 'extension'] as const
export type PluginKind = (typeof PLUGIN_KINDS)[number]

export const PLUGIN_TYPES = ['renderer', 'main-process', 'hybrid'] as const
export type PluginType = (typeof PLUGIN_TYPES)[number]

export const PLUGIN_BACKGROUND_MODES = ['job', 'scheduled', 'service', 'on-demand'] as const
export const PLUGIN_AI_TASKS = ['segment', 'inpaint', 'upscale'] as const
export type PluginAiTask = (typeof PLUGIN_AI_TASKS)[number]

export const pluginAiDeclarationSchema = z
  .object({
    tasks: z.array(z.enum(PLUGIN_AI_TASKS)).min(1).max(PLUGIN_AI_TASKS.length)
  })
  .strict()
  .superRefine((value, ctx) => {
    if (new Set(value.tasks).size !== value.tasks.length) {
      ctx.addIssue({ code: 'custom', path: ['tasks'], message: 'AI 任务不能重复声明' })
    }
  })
export type PluginAiDeclaration = z.infer<typeof pluginAiDeclarationSchema>

export type PluginBackgroundMode = (typeof PLUGIN_BACKGROUND_MODES)[number]

const pluginBackgroundSchema = z
  .object({
    /** 后台入口（相对包根），与 renderer 的 entry 分开 */
    entry: z
      .string()
      .max(200)
      .refine(isSafeRelativePath, '后台入口必须是包内相对路径')
      .default('background.js'),
    /** job=一次性任务；scheduled=短周期；service=常驻；on-demand=首次 handler 调用时拉起、空闲回收 */
    mode: z.enum(PLUGIN_BACKGROUND_MODES).default('service'),
    /** 对端互通协议标识（如 NikkiSync v1），用于同步页展示与配对提示 */
    protocol: z.string().min(1).max(40).optional(),
    /** scheduled 模式下由宿主按间隔停用/重启插件；单位分钟 */
    schedule: z
      .object({
        intervalMinutes: z.number().int().min(1).max(1440)
      })
      .strict()
      .optional(),
    /** 扫描完成后宿主自动调用的 handler；可在任务页上报进度 */
    afterScan: z
      .string()
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/, 'afterScan 必须是合法 handler 名')
      .optional()
  })
  .strict()

/** 插件网络请求允许的方法（WebDAV 需要 PROPFIND/MKCOL） */
export const NETWORK_METHODS = [
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
  'PROPFIND',
  'MKCOL'
] as const
export type NetworkMethod = (typeof NETWORK_METHODS)[number]

const listenerOriginSchema = z
  .string()
  .max(200)
  .refine((value) => {
    try {
      const url = new URL(value)
      return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value
    } catch {
      return false
    }
  }, 'Listener Origin 必须是 http(s)://host[:port]，不带路径或尾斜杠')

/** 插件声明的入站监听器；运行时 ctx.net.serve({ id }) 绑定 handler */
export const pluginListenerSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9._-]{1,32}$/, 'Listener id 只允许字母/数字/._-'),
    transport: z.literal('https').default('https'),
    bind: z.enum(['lan', 'loopback']).optional(),
    port: z.number().int().min(1).max(65535).optional(),
    strictPort: z.boolean().default(false),
    tls: z.enum(['sync', 'browser']).default('sync'),
    origins: z.array(listenerOriginSchema).max(20).default([]),
    discoverable: z.boolean().default(true)
  })
  .strict()

export type PluginListenerDeclaration = z.infer<typeof pluginListenerSchema>

const networkHostSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(253)
  .regex(
    /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
    '网络域名必须是纯主机名（不含协议、路径、端口或 IP）'
  )

const networkMethodSchema = z.enum(NETWORK_METHODS)

export const pluginNetworkSchema = z
  .object({
    /** 随插件声明、安装时由用户授权的固定服务域名 */
    hosts: z.array(networkHostSchema).max(20).default([]),
    /** 固定域名允许的方法 */
    methods: z.array(networkMethodSchema).min(1).max(NETWORK_METHODS.length).default(['GET']),
    /** 允许经宿主 net.ws 连接这些域名的 WSS（权限仍须 net.ws） */
    ws: z.boolean().default(false),
    /** 用户自行配置的端点（如 WebDAV），保存前由宿主探测 */
    userEndpoint: z
      .object({
        label: z.string().min(1).max(40),
        methods: z.array(networkMethodSchema).min(1).max(NETWORK_METHODS.length)
      })
      .strict()
      .optional(),
    /** 可选的只读探测路径，用于“测试连接” */
    probe: z
      .object({
        path: z.string().startsWith('/').max(200),
        method: z.enum(['GET', 'HEAD', 'OPTIONS']).default('HEAD')
      })
      .strict()
      .optional()
  })
  .strict()
  .refine(
    (network) => network.hosts.length > 0 || network.userEndpoint !== undefined,
    '插件网络声明必须包含 hosts 或 userEndpoint'
  )

export type PluginNetwork = z.infer<typeof pluginNetworkSchema>

/** 内置更新源 id，插件不得占用 */
export const BUILTIN_UPDATE_SOURCE_ID = 'atomgit'

/**
 * 插件声明的更新源：只提供 feed 描述符，元数据拉取/版本比较/安装包校验由主进程完成。
 * 插件无法指定任意安装包地址——`feedUrl` 必须是 https 的更新元数据地址。
 * `configurable=true` 表示地址可留空，由用户在「关于」页填写（持久化覆盖声明值）。
 */
export const updateProviderSchema = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9][a-z0-9.-]{1,31}$/, '更新源 id 须为小写字母/数字/./-，长度 2-32'),
    label: z.string().min(1).max(32),
    feedUrl: z
      .string()
      .url()
      .refine((value) => value.startsWith('https://'), '更新源地址必须使用 https')
      .optional(),
    /** 允许用户自定义地址（manifest 里的 feedUrl 仅作为初始值） */
    configurable: z.boolean().default(false)
  })
  .strict()
  .refine(
    (provider) => provider.feedUrl !== undefined || provider.configurable,
    '更新源必须声明 feedUrl，或设置 configurable 允许用户填写地址'
  )

export type UpdateProviderDeclaration = z.infer<typeof updateProviderSchema>

/** 插件设置值在插件命名空间 storage 中的存储 key（值为 { [settingKey]: value }） */
export const PLUGIN_SETTINGS_STORAGE_KEY = 'settings'

/** 插件设置允许声明的控件类型：只声明参数，界面统一由宿主内置 UI 渲染 */
export const PLUGIN_SETTING_TYPES = ['switch', 'select', 'text', 'number'] as const
export type PluginSettingType = (typeof PLUGIN_SETTING_TYPES)[number]

/** 禁止在插件设置中出现的类别：浮窗、自实现更新检查、主题材质等只能跟随宿主内置 UI */
export const FORBIDDEN_SETTING_TYPES: ReadonlySet<string> = new Set([
  'overlay',
  'float',
  'floating',
  'floating-window',
  'window',
  'update',
  'update-check',
  'updater',
  'check-update',
  'theme',
  'material',
  'appearance',
  'motion',
  'style'
])

const settingKeySchema = z
  .string()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/, '设置项 key 只允许字母/数字/._-，长度 1-64')

export const pluginSettingOptionSchema = z
  .object({
    value: z.string().min(1).max(64),
    label: z.string().min(1).max(40)
  })
  .strict()

const switchSettingSchema = z
  .object({
    type: z.literal('switch'),
    key: settingKeySchema,
    label: z.string().min(1).max(40),
    description: z.string().max(200).optional(),
    default: z.boolean().default(false)
  })
  .strict()

const selectSettingSchema = z
  .object({
    type: z.literal('select'),
    key: settingKeySchema,
    label: z.string().min(1).max(40),
    description: z.string().max(200).optional(),
    options: z.array(pluginSettingOptionSchema).min(2).max(20),
    default: z.string().min(1).max(64).optional()
  })
  .strict()
  .superRefine((item, ctx) => {
    if (new Set(item.options.map((option) => option.value)).size !== item.options.length) {
      ctx.addIssue({ code: 'custom', path: ['options'], message: 'select 选项 value 不能重复' })
    }
    if (item.default !== undefined && !item.options.some((option) => option.value === item.default)) {
      ctx.addIssue({ code: 'custom', path: ['default'], message: 'select 默认值必须是选项之一' })
    }
  })

const textSettingSchema = z
  .object({
    type: z.literal('text'),
    key: settingKeySchema,
    label: z.string().min(1).max(40),
    description: z.string().max(200).optional(),
    default: z.string().max(2000).default(''),
    placeholder: z.string().max(80).optional(),
    maxLength: z.number().int().min(1).max(2000).optional()
  })
  .strict()

const numberSettingSchema = z
  .object({
    type: z.literal('number'),
    key: settingKeySchema,
    label: z.string().min(1).max(40),
    description: z.string().max(200).optional(),
    default: z.number().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().positive().optional(),
    unit: z.string().max(8).optional()
  })
  .strict()
  .superRefine((item, ctx) => {
    if (item.min !== undefined && item.max !== undefined && item.min > item.max) {
      ctx.addIssue({ code: 'custom', path: ['min'], message: 'number 的 min 不能大于 max' })
    }
    if (
      item.default !== undefined &&
      ((item.min !== undefined && item.default < item.min) ||
        (item.max !== undefined && item.default > item.max))
    ) {
      ctx.addIssue({ code: 'custom', path: ['default'], message: 'number 默认值超出 min/max 范围' })
    }
  })

export const pluginSettingItemSchema = z.discriminatedUnion('type', [
  switchSettingSchema,
  selectSettingSchema,
  textSettingSchema,
  numberSettingSchema
])
export type PluginSettingItem = z.infer<typeof pluginSettingItemSchema>

export const pluginSettingsDeclarationSchema = z
  .object({
    title: z.string().min(1).max(40).optional(),
    description: z.string().max(200).optional(),
    order: z.number().int().min(-1000).max(1000).optional(),
    items: z.array(pluginSettingItemSchema).min(1).max(64)
  })
  .strict()
export type PluginSettingsDeclaration = z.infer<typeof pluginSettingsDeclarationSchema>

/** 清单原始 settings 只校验外壳结构，逐项违规在解析时丢弃并记录问题 */
const pluginSettingsManifestSchema = z
  .object({
    title: z.string().min(1).max(40).optional(),
    description: z.string().max(200).optional(),
    order: z.number().int().min(-1000).max(1000).optional(),
    items: z.array(z.unknown()).max(64).default([])
  })
  .strict()

export interface PluginSettingsIssue {
  index?: number
  key?: string
  type?: string
  message: string
}

export interface ParsedPluginSettings {
  declaration: PluginSettingsDeclaration | null
  issues: PluginSettingsIssue[]
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 解析清单 settings：违规项（浮窗/更新检查/主题材质等禁止类型、结构错误、重复 key）丢弃并收集问题。
 * 运行时据 issues 记录弃用警告；打包门禁使用 validatePluginSettingsDeclaration 让问题直接失败。
 */
export function parsePluginSettings(raw: unknown): ParsedPluginSettings {
  if (raw === undefined || raw === null) return { declaration: null, issues: [] }
  const meta = pluginSettingsManifestSchema.safeParse(raw)
  if (!meta.success) {
    return {
      declaration: null,
      issues: [{ message: `settings 声明结构不合法：${meta.error.issues.map((issue) => issue.message).join('；')}` }]
    }
  }
  const items: PluginSettingItem[] = []
  const issues: PluginSettingsIssue[] = []
  const seen = new Set<string>()
  meta.data.items.forEach((rawItem, index) => {
    const record = isPlainRecord(rawItem) ? rawItem : null
    const type = record && typeof record.type === 'string' ? record.type : undefined
    const key = record && typeof record.key === 'string' ? record.key : undefined
    if (type && FORBIDDEN_SETTING_TYPES.has(type.toLowerCase())) {
      issues.push({
        index,
        key,
        type,
        message: `设置项 ${key ?? `${index + 1}`} 不允许声明「${type}」：浮窗、更新检查与主题材质设置只能跟随宿主内置 UI`
      })
      return
    }
    if (type && !(PLUGIN_SETTING_TYPES as readonly string[]).includes(type)) {
      issues.push({
        index,
        key,
        type,
        message: `设置项 ${key ?? `${index + 1}`} 类型不受支持「${type}」：仅允许 ${PLUGIN_SETTING_TYPES.join(' / ')}`
      })
      return
    }
    const parsed = pluginSettingItemSchema.safeParse(rawItem)
    if (!parsed.success) {
      issues.push({
        index,
        key,
        type,
        message: `设置项 ${key ?? `${index + 1}`} 不合法：${parsed.error.issues.map((issue) => issue.message).join('；')}`
      })
      return
    }
    if (seen.has(parsed.data.key)) {
      issues.push({
        index,
        key: parsed.data.key,
        type,
        message: `设置项 key 重复：${parsed.data.key}`
      })
      return
    }
    seen.add(parsed.data.key)
    items.push(parsed.data)
  })
  if (items.length === 0) return { declaration: null, issues }
  return {
    declaration: pluginSettingsDeclarationSchema.parse({
      ...(meta.data.title ? { title: meta.data.title } : {}),
      ...(meta.data.description ? { description: meta.data.description } : {}),
      ...(meta.data.order !== undefined ? { order: meta.data.order } : {}),
      items
    }),
    issues
  }
}

/** 打包/发布前严格校验：任何被丢弃项都视为错误 */
export function validatePluginSettingsDeclaration(raw: unknown): PluginSettingsDeclaration | null {
  const { declaration, issues } = parsePluginSettings(raw)
  if (issues.length > 0) {
    throw new Error(`settings 声明校验失败：${issues.map((issue) => issue.message).join('；')}`)
  }
  return declaration
}

export const pluginManifestSchema = z
  .object({
    name: z
      .string()
      .regex(/^[a-z0-9][a-z0-9.-]{2,63}$/, '插件名须为小写字母/数字/./-，长度 3-64'),
    version: z.string().regex(/^\d+\.\d+\.\d+$/, '版本须为 x.y.z'),
    kind: z.enum(PLUGIN_KINDS),
    type: z.enum(PLUGIN_TYPES),
    description: z.string().max(200).optional(),
    author: z.string().max(100).optional(),
    homepage: z.string().url().optional(),
    /** 原作者代码仓库地址（可选）；不参与签名校验 */
    repository: z.string().url().optional(),
    /**
     * 预留：插件包签名。
     * author 为作者对包内容的签名；marketplace 为插件市场校验后签发的白名单签名，
     * 客户端用内置公钥离线验证（不联网）。v0.1 仅保留字段，不校验。
     */
    signatures: z
      .object({
        author: z.string().max(8192).optional(),
        marketplace: z.string().max(8192).optional()
      })
      .strict()
      .optional(),
    engines: z.object({
      meowStarMap: z.string().regex(/^\^?\d+\.\d+\.\d+$/, '仅支持 ^x.y.z 或 x.y.z 形式')
    }),
    /** 插件包内入口文件（相对包根路径），仅第三方插件使用 */
    entry: z
      .string()
      .max(200)
      .refine(isSafeRelativePath, '入口必须是包内相对路径')
      .default('index.js'),
    /** 插件图标（相对包根路径，可选）；未声明时界面显示默认图标 */
    icon: z
      .string()
      .max(200)
      .refine(isSafeRelativePath, '图标必须是包内相对路径')
      .refine(
        (value) => /\.(png|jpe?g|webp|gif|svg)$/i.test(value),
        '图标仅支持 png/jpg/webp/gif/svg'
      )
      .optional(),
    slots: z.array(z.enum(SLOT_IDS)).default([]),
    permissions: z.array(z.string()).default([]),
    /** 网络能力声明；实际请求由宿主经 permissions: ["net.request"] 校验 */
    network: pluginNetworkSchema.optional(),
    /** 入站 Listener 声明；运行时用 ctx.net.serve({ id }) 绑定 handler */
    listeners: z.array(pluginListenerSchema).max(8).default([]),
    /** hybrid 插件的后台入口与进程类别 */
    background: pluginBackgroundSchema.optional(),
    /** 声明式设置项：宿主内置 UI 统一渲染；不允许自绘设置界面（旧注册路径仅保留兼容并告警） */
    settings: pluginSettingsManifestSchema.optional(),
    /** 本机 AI 任务声明（可选）：需同时声明 ai.infer 权限，首次使用由用户授权 */
    ai: pluginAiDeclarationSchema.optional(),
    /** 更新源插件声明（可选）：核心只内置 AtomGit，其余源由插件接入 */
    updateProviders: z
      .array(updateProviderSchema)
      .max(5)
      .refine(
        (list) => list.every((provider) => provider.id !== BUILTIN_UPDATE_SOURCE_ID),
        `更新源 id「${BUILTIN_UPDATE_SOURCE_ID}」为内置保留`
      )
      .refine(
        (list) => new Set(list.map((provider) => provider.id)).size === list.length,
        '同一插件的更新源 id 不能重复'
      )
      .optional()
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const hasHttp = manifest.permissions.includes('net.request')
    const hasWs = manifest.permissions.includes('net.ws')
    const hasAi = manifest.permissions.includes('ai.infer')
    if (manifest.ai && !hasAi) {
      ctx.addIssue({
        code: 'custom',
        path: ['permissions'],
        message: '声明 ai 时必须包含 ai.infer 权限'
      })
    }
    if (hasAi && !manifest.ai) {
      ctx.addIssue({
        code: 'custom',
        path: ['ai'],
        message: '声明 ai.infer 权限时必须提供 ai.tasks 声明'
      })
    }
    if (manifest.network && !hasHttp && !hasWs) {
      ctx.addIssue({
        code: 'custom',
        path: ['permissions'],
        message: '声明 network 时必须包含 net.request 或 net.ws 权限'
      })
    }
    if (hasHttp && !manifest.network) {
      ctx.addIssue({
        code: 'custom',
        path: ['network'],
        message: '声明 net.request 权限时必须提供 network 配置'
      })
    }
    if (hasWs && (!manifest.network || manifest.network.ws !== true)) {
      ctx.addIssue({
        code: 'custom',
        path: ['network', 'ws'],
        message: '声明 net.ws 权限时必须在 network 中设置 ws: true'
      })
    }
    if (manifest.network?.ws === true && !hasWs) {
      ctx.addIssue({
        code: 'custom',
        path: ['permissions'],
        message: 'network.ws 为 true 时必须包含 net.ws 权限'
      })
    }
    if (manifest.type === 'hybrid' && !manifest.background) {
      ctx.addIssue({
        code: 'custom',
        path: ['background'],
        message: 'hybrid 插件必须声明 background 后台入口'
      })
    }
    if (manifest.type === 'main-process' && !manifest.background) {
      ctx.addIssue({
        code: 'custom',
        path: ['background'],
        message: 'main-process 插件必须声明 background 后台入口'
      })
    }
    if (manifest.type === 'renderer' && manifest.background) {
      ctx.addIssue({
        code: 'custom',
        path: ['background'],
        message: '只有 hybrid / main-process 插件可以声明 background'
      })
    }
    if (manifest.slots.includes('main.handlers') && manifest.type === 'renderer') {
      ctx.addIssue({
        code: 'custom',
        path: ['slots'],
        message: 'main.handlers 需要后台入口：请使用 hybrid 或 main-process 类型'
      })
    }
    if (manifest.background?.schedule && manifest.background.mode !== 'scheduled') {
      ctx.addIssue({
        code: 'custom',
        path: ['background', 'schedule'],
        message: '只有 scheduled 模式可以声明 schedule'
      })
    }
    if (manifest.background?.afterScan && !manifest.slots.includes('main.handlers')) {
      ctx.addIssue({
        code: 'custom',
        path: ['background', 'afterScan'],
        message: 'afterScan 需要声明 main.handlers 插槽'
      })
    }
    if (manifest.background?.mode === 'on-demand') {
      if (!manifest.slots.includes('main.handlers')) {
        ctx.addIssue({
          code: 'custom',
          path: ['slots'],
          message: 'on-demand 后台仅服务于 handler 调用，必须在 slots 中声明 main.handlers'
        })
      }
      if (manifest.listeners.length > 0 || manifest.permissions.includes('net.listen')) {
        ctx.addIssue({
          code: 'custom',
          path: ['background', 'mode'],
          message: 'on-demand 后台不支持入站监听，需要常驻监听请使用 service 模式'
        })
      }
      if (manifest.background.protocol) {
        ctx.addIssue({
          code: 'custom',
          path: ['background', 'protocol'],
          message: 'on-demand 后台不能声明 protocol，同步/协议服务请使用 service 模式'
        })
      }
    }

    if (manifest.listeners.length > 0) {
      if (!manifest.permissions.includes('net.listen')) {
        ctx.addIssue({
          code: 'custom',
          path: ['permissions'],
          message: '声明 listeners 时必须包含 net.listen 权限'
        })
      }
      if (new Set(manifest.listeners.map((listener) => listener.id)).size !== manifest.listeners.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['listeners'],
          message: 'Listener id 不能重复'
        })
      }
      const ports = manifest.listeners
        .map((listener) => listener.port)
        .filter((port): port is number => port !== undefined)
      if (new Set(ports).size !== ports.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['listeners'],
          message: 'Listener 端口不能重复'
        })
      }
    }
  })

export type PluginManifest = z.infer<typeof pluginManifestSchema>

/** 包内相对路径：拒绝绝对路径、盘符、反斜杠、空段、`.`、`..` */
export function isSafeRelativePath(value: string): boolean {
  if (!value || value.startsWith('/') || value.includes('\\') || /^[A-Za-z]:/.test(value)) {
    return false
  }
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

export function validateManifest(raw: unknown): PluginManifest {
  return pluginManifestSchema.parse(raw)
}

/** 极简引擎约束检查：支持 ^x.y.z（caret 语义，0.x 锁次版本）与 x.y.z（完全相等） */
export function satisfiesEngine(range: string, appVersion: string): boolean {
  // 预发布/构建元数据（3.0.0-beta2）不参与引擎比较，否则 patch 会被解析成 NaN
  const parse = (v: string) =>
    v
      .replace(/^\^/, '')
      .split(/[-+]/)[0]!
      .split('.')
      .map((n) => Number(n)) as [number, number, number]
  const [rMajor, rMinor, rPatch] = parse(range)
  const [aMajor, aMinor, aPatch] = parse(appVersion)
  if (!range.startsWith('^')) {
    return aMajor === rMajor && aMinor === rMinor && aPatch === rPatch
  }
  if (rMajor > 0) {
    return aMajor === rMajor && (aMinor > rMinor || (aMinor === rMinor && aPatch >= rPatch))
  }
  if (rMinor > 0) {
    return aMajor === 0 && aMinor === rMinor && aPatch >= rPatch
  }
  return aMajor === 0 && aMinor === 0 && aPatch === rPatch
}

/** 内置保留的页面 id 前缀：仅 core-ui 类插件可用 */
export const CORE_SLOT_PREFIX = 'core:'

export function isCoreSlotId(id: string): boolean {
  return id.startsWith(CORE_SLOT_PREFIX)
}
