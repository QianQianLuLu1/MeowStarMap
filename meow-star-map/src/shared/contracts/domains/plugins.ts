import { z } from 'zod'
import {
  NETWORK_METHODS,
  PLUGIN_BACKGROUND_MODES,
  pluginManifestSchema,
  pluginSettingsDeclarationSchema
} from '../../plugin-kernel/manifest'

export const PLUGIN_KINDS = ['core-ui', 'extension'] as const
export const PLUGIN_TYPES = ['renderer', 'main-process', 'hybrid'] as const

export const pluginKindSchema = z.enum(PLUGIN_KINDS)
export const pluginTypeSchema = z.enum(PLUGIN_TYPES)

export const pluginSignatureInfoSchema = z.object({
  author: z.enum(['valid', 'missing']),
  marketplace: z.enum(['valid', 'missing'])
})

export type PluginSignatureInfo = z.infer<typeof pluginSignatureInfoSchema>

export const pluginInfoSchema = z.object({
  name: z.string(),
  version: z.string(),
  kind: pluginKindSchema,
  type: pluginTypeSchema,
  enabled: z.boolean(),
  builtin: z.boolean(),
  slots: z.array(z.string()),
  description: z.string().optional(),
  author: z.string().optional(),
  /** 插件图标 data URL；未携带图标时界面显示默认图标 */
  icon: z.string().optional(),
  /** 清单声明的设置项（已过滤违规项）；渲染层据此生成宿主设置界面 */
  settings: pluginSettingsDeclarationSchema.optional(),
  disabledReason: z.string().optional(),
  /** 安装时的签名校验结果（内置插件无此项） */
  signature: pluginSignatureInfoSchema.optional()
})

export type PluginInfo = z.infer<typeof pluginInfoSchema>

export const pluginListenPermissionSchema = z.enum(['approved', 'denied', 'unknown'])
export type PluginListenPermission = z.infer<typeof pluginListenPermissionSchema>

export const pluginListenerStateSchema = z.object({
  listenerId: z.string(),
  transport: z.literal('https'),
  tls: z.enum(['sync', 'browser']),
  port: z.number().int().positive(),
  addresses: z.array(z.string()),
  fingerprintSha256: z.string()
})

export const pluginBackgroundStateSchema = z.object({
  mode: z.enum(PLUGIN_BACKGROUND_MODES).optional(),
  protocol: z.string().optional(),
  running: z.boolean(),
  listenDeclared: z.boolean(),
  listenPermission: pluginListenPermissionSchema,
  /** 兼容旧单监听调用方；新调用方请使用 listeners */
  listening: z
    .object({
      port: z.number().int().positive(),
      addresses: z.array(z.string()),
      fingerprintSha256: z.string()
    })
    .nullable(),
  listeners: z.array(pluginListenerStateSchema).default([])
})

export type PluginBackgroundState = z.infer<typeof pluginBackgroundStateSchema>

const setEnabledInput = z.object({
  name: z.string().min(1).max(128),
  enabled: z.boolean()
})

const pluginNameInput = z.object({
  name: z.string().min(1).max(128)
})

const installResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('cancelled') }),
  z.object({ status: z.literal('installed'), plugin: pluginInfoSchema })
])

export type PluginInstallResult = z.infer<typeof installResultSchema>

// @core-change: 将安装包限额与普通网络响应限额分开，支持 200 MB 插件包
/** 插件安装包上限（base64 字符串另按 4/3 放大） */
export const MAX_INSTALL_PACKAGE_BYTES = 200 * 1024 * 1024

const installPackageInput = z.object({
  /** 插件下载的 zip，base64；必须由主进程重新解析与验签 */
  package: z.string().min(1).max(Math.ceil((MAX_INSTALL_PACKAGE_BYTES * 4) / 3) + 16)
})

const installPackageResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('cancelled') }),
  z.object({ status: z.literal('installed'), plugin: pluginInfoSchema }),
  z.object({ status: z.literal('updated'), plugin: pluginInfoSchema })
])

export type PluginInstallPackageResult = z.infer<typeof installPackageResultSchema>

/** 第三方插件入口源码上限（IPC 单条消息带源码） */
export const MAX_PLUGIN_ENTRY_BYTES = 10 * 1024 * 1024
/** 普通网络请求体与响应体上限 */
export const MAX_NETWORK_BODY_BYTES = 5 * 1024 * 1024
export const MAX_NETWORK_RESPONSE_BYTES = 20 * 1024 * 1024
/** handler 调用入参/出参 JSON 上限（大结果走 storage/files） */
export const MAX_HANDLER_PAYLOAD_BYTES = 1024 * 1024

const networkMethodSchema = z.enum(NETWORK_METHODS)

export const networkEndpointSchema = z.object({
  origin: z.string().url(),
  label: z.string(),
  methods: z.array(networkMethodSchema),
  lastProbeAt: z.string(),
  lastStatus: z.number().int().optional()
})

export type NetworkEndpointInfo = z.infer<typeof networkEndpointSchema>

export const networkStateSchema = z.object({
  name: z.string(),
  hosts: z.array(z.string()),
  methods: z.array(networkMethodSchema),
  userEndpoint: z
    .object({ label: z.string(), methods: z.array(networkMethodSchema) })
    .optional(),
  approvedHosts: z.array(z.string()),
  endpoints: z.array(networkEndpointSchema)
})

export type NetworkState = z.infer<typeof networkStateSchema>

export const networkProbeResultSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
  status: z.number().int().optional(),
  latencyMs: z.number().int().nonnegative().optional()
})

export type NetworkProbeResult = z.infer<typeof networkProbeResultSchema>

const networkUrlInput = z.object({
  name: z.string().min(1).max(128),
  url: z.string().min(1).max(2048)
})

const pluginInput = z.object({
  plugin: z.string().min(1).max(128)
})

const secretInput = pluginInput.extend({
  secretId: z.string().min(1).max(64)
})

export const netRequestInputSchema = z.object({
  plugin: z.string().min(1).max(128),
  url: z.string().min(1).max(2048),
  method: networkMethodSchema.default('GET'),
  headers: z.record(z.string(), z.string()).optional(),
  body: z
    .string()
    .max(
      MAX_NETWORK_BODY_BYTES,
      '请求体超过 5MB 上限：请减少分页大小或批量条数后重试'
    )
    .optional(),
  bodyEncoding: z.enum(['utf8', 'base64']).default('utf8'),
  responseType: z.enum(['json', 'text', 'base64']).default('text'),
  timeoutMs: z.number().int().min(1000).max(60000).optional(),
  auth: z
    .object({
      type: z.enum(['bearer', 'basic']),
      secretId: z.string().min(1).max(64)
    })
    .optional()
})

export type NetRequestInput = z.infer<typeof netRequestInputSchema>

export const netResponseSchema = z.object({
  status: z.number().int(),
  headers: z.record(z.string(), z.string()),
  body: z.string(),
  truncated: z.boolean()
})

export type NetResponse = z.infer<typeof netResponseSchema>

const p2pBudgetSchema = z.object({
  uploadedTodayBytes: z.number().int().nonnegative(),
  uploadedMonthBytes: z.number().int().nonnegative(),
  capMbps: z.number().positive(),
  throttled: z.boolean()
})

const p2pIceServerSchema = z.object({
  urls: z.union([z.string(), z.array(z.string())]),
  username: z.string().optional(),
  credential: z.string().optional()
})

const p2pConfigSchema = z.object({
  approved: z.boolean(),
  iceServers: z.array(p2pIceServerSchema),
  ...p2pBudgetSchema.shape
})

const p2pAuthorizeInput = pluginInput.extend({
  bytes: z.number().int().nonnegative()
})

const p2pAuthorizeResultSchema = p2pConfigSchema.extend({
  needsConfirm: z.boolean(),
  softLimit: z.boolean(),
  message: z.string().optional()
})

const p2pReportInput = pluginInput.extend({
  bytes: z.number().int().nonnegative().max(256 * 1024 * 1024)
})

const p2pReportResultSchema = p2pBudgetSchema.extend({
  paused: z.boolean(),
  message: z.string().optional()
})

export const pluginsChannels = {
  'plugins:list': {
    input: z.void(),
    output: z.array(pluginInfoSchema)
  },
  'plugins:set-enabled': {
    input: setEnabledInput,
    output: pluginInfoSchema
  },
  /** 客户端内安装：主进程弹文件选择框，仅接受 zip 插件包 */
  'plugins:install': {
    input: z.void(),
    output: installResultSchema
  },
  /** 插件下载完成后请求宿主安装/更新；主进程重新解析、验签并弹确认框 */
  'plugins:install-package': {
    input: installPackageInput,
    output: installPackageResultSchema
  },
  'plugins:uninstall': {
    input: pluginNameInput,
    output: z.object({ ok: z.literal(true) })
  },
  /** 读取已注册插件的入口源码与清单（渲染层据此动态求值加载） */
  'plugins:read-entry': {
    input: pluginNameInput,
    output: z.object({
      source: z.string().max(MAX_PLUGIN_ENTRY_BYTES),
      manifest: pluginManifestSchema
    })
  },
  'plugins:network-state': {
    input: pluginNameInput,
    output: networkStateSchema
  },
  /** 安装时拒绝后，由用户在插件管理页补授权 */
  'plugins:network-approve': {
    input: pluginNameInput,
    output: networkStateSchema
  },
  /** 通用探测 + 用户端点保存（保存前必须探测通过） */
  'plugins:network-probe': {
    input: networkUrlInput,
    output: networkProbeResultSchema
  },
  'plugins:network-save-endpoint': {
    input: networkUrlInput,
    output: networkStateSchema
  },
  /** hybrid 后台进程与局域网监听状态 */
  'plugins:background-state': {
    input: pluginNameInput,
    output: pluginBackgroundStateSchema
  },
  /** 清除监听授权并重启后台插件，使下次监听重新征求用户同意 */
  'plugins:listen-reset': {
    input: pluginNameInput,
    output: z.object({ ok: z.literal(true) })
  },
  /** 插件命名空间存储（JSON 值，按插件限额，卸载清理） */
  'plugins:storage-get': {
    input: pluginInput.extend({ key: z.string().min(1).max(128) }),
    output: z.object({ value: z.unknown().nullable() })
  },
  'plugins:storage-set': {
    input: pluginInput.extend({
      key: z.string().min(1).max(128),
      value: z.unknown()
    }),
    output: z.object({ ok: z.literal(true) })
  },
  'plugins:storage-remove': {
    input: pluginInput.extend({ key: z.string().min(1).max(128) }),
    output: z.object({ ok: z.literal(true) })
  },
  /** 宿主托管密钥：插件只写不读 */
  'plugins:secret-set': {
    input: secretInput.extend({ value: z.string().max(8192) }),
    output: z.object({ ok: z.literal(true) })
  },
  'plugins:secret-remove': {
    input: secretInput,
    output: z.object({ ok: z.literal(true) })
  },
  'plugins:secret-has': {
    input: secretInput,
    output: z.object({ exists: z.boolean() })
  },
  /** 调用插件后台注册的 handler（渲染层 ↔ 后台 RPC） */
  'plugins:handler-call': {
    input: z.object({
      plugin: z.string().min(1).max(128),
      /** 调用方插件名；跨插件调用时宿主校验 handlers.call 权限 */
      caller: z.string().min(1).max(128).optional(),
      name: z
        .string()
        .min(1)
        .max(64)
        .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/, 'handler 名只能包含字母/数字/._-'),
      payload: z.unknown().optional()
    }),
    output: z.object({ value: z.unknown() })
  },
  /** 取消插件后台任务（宿主转发给运行时） */
  'plugins:task-cancel': {
    input: pluginNameInput,
    output: z.object({ ok: z.literal(true) })
  },
  'net:request': {
    input: netRequestInputSchema,
    output: netResponseSchema
  },
  /** 建立 P2P 前取 STUN 配置与预算；首次使用弹窗授权（按插件版本持久化） */
  'net:p2p-config': {
    input: pluginInput,
    output: p2pConfigSchema
  },
  /** 传输前预算检查；越确认线时由宿主弹窗确认 */
  'net:p2p-authorize': {
    input: p2pAuthorizeInput,
    output: p2pAuthorizeResultSchema
  },
  /** 发送中途记账；越过确认线返回 paused，封装应暂停传输 */
  'net:p2p-report': {
    input: p2pReportInput,
    output: p2pReportResultSchema
  }
}
