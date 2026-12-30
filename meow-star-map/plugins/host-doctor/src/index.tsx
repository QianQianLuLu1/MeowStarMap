import { useCallback, useEffect, useMemo, useState, type ComponentType } from 'react'

/**
 * 宿主检查插件：通过 page.widget 嵌入「设置 → 诊断」，只读诊断，不修改宿主配置。
 * 覆盖系统与宿主完整性、UI 异常、插件状态与官方网络连通性。
 */

const STYLE_ID = 'msm-host-doctor-style'
const NETWORK_URL = 'https://api.qianqianlulu.cn/api/plugins/stats'

const STYLES = `
.hd-root{display:flex;flex-direction:column;gap:14px;color:var(--text-primary)}
.hd-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 12px}
.hd-subtitle{margin:0;max-width:62ch;font-size:12px;line-height:1.65;color:var(--text-secondary)}
.hd-actions{display:flex;flex-wrap:wrap;gap:8px}
.hd-btn{height:32px;padding:0 14px;border:1px solid var(--border-strong,var(--divider));border-radius:var(--radius-sm);background:var(--bg-secondary);font:inherit;font-size:12px;font-weight:500;color:var(--text-primary);cursor:pointer;transition:background-color 150ms,border-color 150ms,opacity 150ms,box-shadow 150ms}
.hd-btn:hover:not(:disabled){background:var(--hover-bg)}
.hd-btn:focus-visible{outline:none;box-shadow:var(--focus-ring)}
.hd-btn:disabled{cursor:default;opacity:.5}
.hd-btn-primary{border-color:transparent;background:var(--accent);color:var(--text-on-accent,#fff);box-shadow:0 6px 16px color-mix(in srgb,var(--accent) 26%,transparent)}
.hd-btn-primary:hover:not(:disabled){background:color-mix(in srgb,var(--accent) 88%,#000)}
.hd-progress{height:2px;border-radius:999px;background:var(--hover-bg);overflow:hidden}
.hd-progress-bar{height:100%;border-radius:999px;background:var(--accent);transition:width 180ms ease-out}
.hd-notice{display:flex;align-items:center;gap:8px;padding:9px 12px;border:1px solid var(--border-subtle);border-radius:var(--radius-sm);background:var(--bg-secondary);font-size:11px;line-height:1.55;color:var(--text-secondary)}
.hd-notice-ok{border-color:color-mix(in srgb,var(--success) 32%,transparent);background:var(--success-bg);color:var(--success-deep)}
.hd-notice-error{border-color:color-mix(in srgb,var(--danger) 32%,transparent);background:var(--danger-bg);color:var(--danger)}
.hd-summary{position:relative;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 20px;overflow:hidden;padding:14px 16px;border:1px solid var(--border-subtle);border-radius:var(--radius-lg);background:linear-gradient(120deg,color-mix(in srgb,var(--hd-tone,var(--accent)) 9%,transparent),transparent 42%),var(--bg-secondary);box-shadow:var(--shadow-sm)}
.hd-summary::before{position:absolute;inset:0 auto 0 0;width:3px;background:var(--hd-tone,var(--accent));content:''}
.hd-tone-pass{--hd-tone:var(--success)}
.hd-tone-warn{--hd-tone:var(--warning)}
.hd-tone-fail{--hd-tone:var(--danger)}
.hd-tone-info{--hd-tone:var(--accent)}
.hd-summary-main{display:flex;align-items:center;gap:11px;min-width:0}
.hd-summary-icon{display:inline-flex;width:34px;height:34px;flex:none;align-items:center;justify-content:center;border-radius:50%;background:color-mix(in srgb,var(--hd-tone,var(--accent)) 14%,transparent);color:var(--hd-tone,var(--accent))}
.hd-summary-copy{display:flex;flex-direction:column;gap:2px;min-width:0}
.hd-summary-label{font-size:10px;font-weight:600;letter-spacing:.08em;color:var(--text-tertiary)}
.hd-summary-value{font-size:15px;font-weight:650;line-height:1.3;color:var(--text-primary)}
.hd-summary-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;font-size:11px;line-height:1.5;color:var(--text-tertiary)}
.hd-summary-meta b{font-weight:650}
.hd-num-pass{color:var(--success-deep)}
.hd-num-warn{color:var(--warning-text)}
.hd-num-fail{color:var(--danger)}
.hd-num-info{color:var(--accent)}
.hd-meta-sep{width:1px;height:10px;background:var(--divider)}
.hd-empty{padding:38px 16px;border:1px dashed var(--border-strong,var(--divider));border-radius:var(--radius-lg);text-align:center;font-size:12px;line-height:1.6;color:var(--text-tertiary)}
.hd-results{display:flex;flex-direction:column;gap:14px}
.hd-results-bar{display:flex;align-items:center;justify-content:space-between;gap:10px}
.hd-results-title{font-size:12px;font-weight:600;color:var(--text-secondary)}
.hd-filter{height:26px;padding:0 10px;border:1px solid var(--border-subtle);border-radius:var(--radius-pill);background:transparent;font:inherit;font-size:11px;color:var(--text-secondary);cursor:pointer;transition:background-color 150ms,color 150ms,border-color 150ms}
.hd-filter:hover{background:var(--hover-bg);color:var(--text-primary)}
.hd-filter:focus-visible{outline:none;box-shadow:var(--focus-ring)}
.hd-filter.is-active{border-color:color-mix(in srgb,var(--accent) 32%,transparent);background:var(--accent-soft);color:var(--accent-deep)}
.hd-group{display:flex;flex-direction:column;gap:8px}
.hd-group-head{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 8px;padding:0 2px}
.hd-group-title{margin:0;font-size:12px;font-weight:600;color:var(--text-primary)}
.hd-group-desc{font-size:11px;color:var(--text-tertiary)}
.hd-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;align-items:start}
@media (max-width:760px){.hd-grid{grid-template-columns:minmax(0,1fr)}}
.hd-card{display:flex;min-width:0;flex-direction:column;gap:7px;padding:12px 14px;border:1px solid var(--border-subtle);border-radius:var(--radius-md);background:var(--bg-secondary)}
.hd-card-warn{border-color:color-mix(in srgb,var(--warning) 32%,var(--border-subtle));background:linear-gradient(140deg,color-mix(in srgb,var(--warning) 6%,transparent),transparent 58%),var(--bg-secondary)}
.hd-card-fail{border-color:color-mix(in srgb,var(--danger) 32%,var(--border-subtle));background:linear-gradient(140deg,color-mix(in srgb,var(--danger) 6%,transparent),transparent 58%),var(--bg-secondary)}
.hd-card-info{border-color:color-mix(in srgb,var(--accent) 20%,var(--border-subtle))}
.hd-card-head{display:flex;align-items:center;gap:7px;min-width:0}
.hd-card-icon{display:inline-flex;flex:none;color:var(--text-tertiary)}
.hd-card-pass .hd-card-icon{color:var(--success)}
.hd-card-warn .hd-card-icon{color:var(--warning)}
.hd-card-fail .hd-card-icon{color:var(--danger)}
.hd-card-info .hd-card-icon{color:var(--accent)}
.hd-card-title{min-width:0;overflow:hidden;font-size:12.5px;font-weight:600;color:var(--text-primary);text-overflow:ellipsis;white-space:nowrap}
.hd-badge{display:inline-flex;flex:none;align-items:center;margin-left:auto;padding:1px 7px;border-radius:var(--radius-pill);background:var(--hover-bg);font-size:10px;font-weight:600;line-height:1.5;color:var(--text-secondary);white-space:nowrap}
.hd-badge-pass{background:var(--success-bg);color:var(--success-deep)}
.hd-badge-warn{background:var(--warning-bg);color:var(--warning-text)}
.hd-badge-fail{background:var(--danger-bg);color:var(--danger)}
.hd-badge-info{background:var(--accent-soft);color:var(--accent-deep)}
.hd-detail{margin:0;font-size:11.5px;line-height:1.65;color:var(--text-secondary);white-space:pre-wrap;word-break:break-word}
.hd-card-warn .hd-detail,.hd-card-fail .hd-detail{color:var(--text-primary)}
.hd-solution{margin:1px 0 0;padding:8px 10px;border-radius:8px;background:var(--hover-bg);font-size:11px;line-height:1.6;color:var(--text-secondary);white-space:pre-wrap;word-break:break-word}
.hd-solution-label{display:block;margin-bottom:2px;font-size:10px;font-weight:600;letter-spacing:.04em;color:var(--text-tertiary)}
.hd-footnote{margin:0;font-size:10.5px;line-height:1.65;color:var(--text-tertiary)}
`

type CheckStatus = 'pass' | 'warn' | 'fail' | 'info'

interface CheckResult {
  id: string
  title: string
  status: CheckStatus
  detail: string
  meta?: string
  /** 针对该问题的最终处理方案；pass 项不填 */
  solution?: string
}

interface AppInfo {
  version: string
  platform: string
  arch: string
}

interface PluginInfo {
  name: string
  version: string
  type: string
  enabled: boolean
  builtin: boolean
  disabledReason?: string
  signature?: { author: string; marketplace: string }
}

interface AppDiagnostics {
  version: string
  platform: string
  arch: string
  packaged: boolean
  electronVersion: string
  os: {
    type: string
    release: string
    version: string
    windowsBuild: number | null
    windowsName: string | null
  }
  windowsActivation: {
    status: 'activated' | 'not-activated' | 'unknown'
    code: number | null
    detail: string
  }
  hostIntegrity: {
    status: 'official' | 'dev' | 'untrusted' | 'unsigned' | 'unknown'
    signatureStatus: string | null
    signer: string | null
    asarSha256: string | null
    detail: string
  }
}

interface NetResponse {
  status: number
  headers: Record<string, string>
  body: string
  truncated: boolean
}

interface DoctorSettings {
  autoRun: boolean
  checkNetwork: boolean
  networkTimeout: number
  slowThreshold: number
}

const DEFAULT_SETTINGS: DoctorSettings = {
  autoRun: true,
  checkNetwork: true,
  networkTimeout: 8,
  slowThreshold: 4
}

function normalizeSettings(raw: unknown): DoctorSettings {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return DEFAULT_SETTINGS
  const record = raw as Record<string, unknown>
  const numberIn = (value: unknown, fallback: number, min: number, max: number): number =>
    typeof value === 'number' && Number.isFinite(value)
      ? Math.min(max, Math.max(min, value))
      : fallback
  return {
    autoRun: typeof record.autoRun === 'boolean' ? record.autoRun : DEFAULT_SETTINGS.autoRun,
    checkNetwork:
      typeof record.checkNetwork === 'boolean'
        ? record.checkNetwork
        : DEFAULT_SETTINGS.checkNetwork,
    networkTimeout: numberIn(record.networkTimeout, DEFAULT_SETTINGS.networkTimeout, 2, 30),
    slowThreshold: numberIn(record.slowThreshold, DEFAULT_SETTINGS.slowThreshold, 1, 30)
  }
}

interface DoctorContext {
  manifest: { name: string; version: string }
  registerPageWidget(widget: {
    id: string
    pageId: string
    component: ComponentType<Record<string, unknown>>
    order?: number
  }): void
  invoke<T = unknown>(channel: string, input?: unknown): Promise<T>
  storage: {
    get<T = unknown>(key: string): Promise<T | null>
  }
  net: {
    request(input: {
      url: string
      method?: string
      responseType?: 'json' | 'text' | 'base64'
      timeoutMs?: number
    }): Promise<NetResponse>
  }
}

async function loadSettings(ctx: DoctorContext): Promise<DoctorSettings> {
  try {
    return normalizeSettings(await ctx.storage.get('settings'))
  } catch {
    return DEFAULT_SETTINGS
  }
}

function injectStyles(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLES
  document.head.append(style)
}

function rgb(value: string): { r: number; g: number; b: number; a: number } | null {
  const match = value.match(/rgba?\(([^)]+)\)/i)
  if (!match) return null
  const parts = match[1].split(',').map((item) => Number(item.trim()))
  if (parts.length < 3 || parts.some((part) => !Number.isFinite(part))) return null
  return { r: parts[0]!, g: parts[1]!, b: parts[2]!, a: parts[3] ?? 1 }
}

function nearWhite(value: string, min = 245): boolean {
  const color = rgb(value)
  return Boolean(color && color.r >= min && color.g >= min && color.b >= min)
}

function nearWhiteText(value: string): boolean {
  const color = rgb(value)
  return Boolean(color && color.r >= 235 && color.g >= 235 && color.b >= 235)
}

function checkRoot(): CheckResult {
  const root = document.getElementById('root') ?? document.getElementById('app')
  if (!root) {
    return {
      id: 'root',
      title: '渲染根节点',
      status: 'fail',
      detail: '未找到 #root/#app，React 可能没有挂载。',
      solution: '关闭并重启喵星图；仍出现请用官方安装包覆盖安装，并附带本报告反馈。'
    }
  }
  return {
    id: 'root',
    title: '渲染根节点',
    status: 'pass',
    detail: `已找到 #${root.id}，子节点 ${root.childElementCount} 个。`
  }
}

function checkTokens(): CheckResult {
  const style = getComputedStyle(document.documentElement)
  const names = ['--bg-primary', '--bg-secondary', '--text-primary', '--accent', '--divider']
  const missing = names.filter((name) => !style.getPropertyValue(name).trim())
  if (missing.length > 0) {
    return {
      id: 'tokens',
      title: '语义令牌',
      status: 'fail',
      detail: `缺少 CSS 变量：${missing.join('、')}。主题样式可能没有加载。`,
      solution: '确认使用的是官方完整安装包；重启应用后重新检查，仍缺令牌请覆盖安装并附带本报告反馈。'
    }
  }
  return {
    id: 'tokens',
    title: '语义令牌',
    status: 'pass',
    detail: '核心颜色令牌均已定义。'
  }
}

function checkViewport(): CheckResult {
  const width = document.documentElement.clientWidth
  const height = document.documentElement.clientHeight
  if (width <= 0 || height <= 0) {
    return {
      id: 'viewport',
      title: '视口尺寸',
      status: 'fail',
      detail: `视口异常：${width} × ${height}。`,
      solution: '恢复默认窗口大小后重新检查；窗口无法显示时重启应用。'
    }
  }
  const small = width < 1000 || height < 700
  return {
    id: 'viewport',
    title: '视口尺寸',
    status: small ? 'warn' : 'pass',
    detail: `${width} × ${height}，devicePixelRatio ${window.devicePixelRatio}。${small ? '窗口偏小，部分布局可能折叠。' : ''}`,
    solution: small
      ? '把窗口拉大到至少 1000×700 后重新检查；窗口过小时部分布局会折叠，不一定是故障。'
      : undefined
  }
}

function checkGlass(): CheckResult {
  const glass = document.documentElement.dataset.glass ?? 'unknown'
  const detail =
    glass === 'full'
      ? '完整玻璃效果可用。'
      : glass === 'blur'
        ? 'GPU/SVG 折射不可用，已降级为普通模糊。'
        : glass === 'opaque'
          ? '透明效果不可用，已降级为实底模式。'
          : '未检测到玻璃模式。'
  const solution =
    glass === 'opaque'
      ? '打开 Windows 设置 → 辅助功能 → 视觉效果 → 透明效果（Win10：个性化 → 颜色），然后重新检查；硬件不支持时实底模式属于预期降级。'
      : glass === 'blur'
        ? '更新显卡驱动，并在 Windows 设置 → 系统 → 显示 → 图形中为喵星图选择“高性能”；仍无法启用折射时普通模糊属于预期降级。'
        : glass === 'unknown'
          ? '重启应用后重新检查；持续无法识别请覆盖安装官方包并反馈。'
          : undefined
  return {
    id: 'glass',
    title: '玻璃/透明效果',
    status: glass === 'opaque' ? 'warn' : glass === 'unknown' ? 'warn' : 'pass',
    detail: `${detail}（data-glass=${glass}）`,
    solution
  }
}

function checkSidebar(): CheckResult {
  const sidebar = document.querySelector<HTMLElement>('.msm-sidebar')
  if (!sidebar) {
    return {
      id: 'sidebar',
      title: '侧栏/菜单',
      status: 'info',
      detail: '当前没有 .msm-sidebar 节点；可能是首页沉浸态、菜单未展开，或本次构建的菜单实现不同。',
      solution: '展开左侧菜单后重新检查；首页沉浸态下没有侧栏节点属于正常。'
    }
  }
  const buttons = sidebar.querySelectorAll('button').length
  if (buttons === 0) {
    return {
      id: 'sidebar',
      title: '侧栏/菜单',
      status: 'warn',
      detail: '侧栏节点存在，但内部没有按钮；可能是菜单尚未注册或渲染失败。',
      solution: '在插件管理中确认 core-ui 已启用，重启应用后重新检查；按钮仍为 0 请附带本报告反馈。'
    }
  }
  const computed = getComputedStyle(sidebar)
  if (nearWhite(computed.backgroundColor) && nearWhiteText(computed.color)) {
    return {
      id: 'sidebar',
      title: '侧栏/菜单',
      status: 'fail',
      detail: `侧栏疑似白底白字：background=${computed.backgroundColor}，color=${computed.color}；图标可能不可见。`,
      solution: '升级到包含 opaque 颜色修复的最新版本；若已是最新仍出现，请附带截图和本报告反馈。'
    }
  }
  return {
    id: 'sidebar',
    title: '侧栏/菜单',
    status: 'pass',
    detail: `侧栏已渲染，按钮 ${buttons} 个；background=${computed.backgroundColor}，color=${computed.color}。`
  }
}

function checkBlankOverlays(): CheckResult {
  const suspicious: string[] = []
  const elements = document.querySelectorAll<HTMLElement>('div,section,aside')
  for (const element of elements) {
    if (suspicious.length >= 3) break
    const rect = element.getBoundingClientRect()
    if (rect.width < 60 || rect.height < 80 || rect.width * rect.height < 8000) continue
    const style = getComputedStyle(element)
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) < 0.5) continue
    if (!nearWhite(style.backgroundColor)) continue
    if ((element.textContent ?? '').trim().length > 0) continue
    if (element.querySelector('img,video,svg,canvas,button,input,textarea')) continue
    if (style.borderRadius === '0px' && style.position === 'static') continue
    suspicious.push(
      `${element.tagName.toLowerCase()}.${String(element.className).replace(/\s+/g, '.').slice(0, 80)} @ ${Math.round(rect.x)},${Math.round(rect.y)} ${Math.round(rect.width)}×${Math.round(rect.height)}`
    )
  }
  if (suspicious.length > 0) {
    return {
      id: 'blank-overlays',
      title: '空白浮层',
      status: 'warn',
      detail: `发现 ${suspicious.length} 个可疑的白色空白层，请结合元素选择器确认：\n${suspicious.join('\n')}`,
      solution: '用 DevTools（Ctrl+Shift+I）元素选择器确认白色层的来源；若来自某个插件浮层，先在插件管理中禁用该插件再复查。'
    }
  }
  return {
    id: 'blank-overlays',
    title: '空白浮层',
    status: 'pass',
    detail: '未发现大面积、无内容、接近纯白的浮层。'
  }
}

function checkBrokenImages(): CheckResult {
  const broken = [...document.querySelectorAll<HTMLImageElement>('img')].filter((image) => {
    if (!image.complete || image.naturalWidth > 0) return false
    const rect = image.getBoundingClientRect()
    return rect.width > 4 && rect.height > 4
  })
  if (broken.length > 0) {
    return {
      id: 'images',
      title: '图片解码',
      status: 'warn',
      detail: `可见区域有 ${broken.length} 张图片加载/解码失败：\n${broken
        .slice(0, 5)
        .map((image) => image.currentSrc || image.src)
        .join('\n')}`,
      solution: '确认原图仍在原目录、未被移动或删除，然后在图库中刷新或重新扫描；文件正常仍失败请附带图片格式与本报告反馈。'
    }
  }
  return {
    id: 'images',
    title: '图片解码',
    status: 'pass',
    detail: '可见图片没有发现加载/解码失败。'
  }
}

function checkOverflow(): CheckResult {
  const root = document.documentElement
  const overflow = root.scrollWidth - root.clientWidth
  if (overflow > 2) {
    return {
      id: 'overflow',
      title: '页面横向溢出',
      status: 'warn',
      detail: `documentElement 横向溢出 ${overflow}px，可能存在过宽控件或负边距。`,
      solution: '记录出现溢出的页面和窗口宽度；缩小窗口复现后附带本报告反馈，便于定位过宽控件。'
    }
  }
  return {
    id: 'overflow',
    title: '页面横向溢出',
    status: 'pass',
    detail: '未检测到页面级横向溢出。'
  }
}

function checkOs(diagnostics: AppDiagnostics | null): CheckResult {
  if (!diagnostics) {
    return {
      id: 'os',
      title: '系统版本',
      status: 'fail',
      detail: '未能读取宿主系统诊断信息。',
      solution: '重启应用后重新检查；仍无法读取系统信息请附带本报告反馈。'
    }
  }
  const osInfo = diagnostics.os
  const name = osInfo.windowsName ?? osInfo.type
  return {
    id: 'os',
    title: '系统版本',
    status: 'pass',
    detail: `${name} ${osInfo.version}（${osInfo.release}${osInfo.windowsBuild ? `，Build ${osInfo.windowsBuild}` : ''}）`
  }
}

function checkActivation(diagnostics: AppDiagnostics | null): CheckResult {
  if (!diagnostics) {
    return {
      id: 'activation',
      title: 'Windows 激活',
      status: 'warn',
      detail: '未能读取 Windows 激活状态。'
    }
  }
  const activation = diagnostics.windowsActivation
  return {
    id: 'activation',
    title: 'Windows 激活',
    status:
      activation.status === 'activated'
        ? 'pass'
        : activation.status === 'not-activated'
          ? 'fail'
          : 'warn',
    detail: activation.detail,
    solution:
      activation.status === 'activated'
        ? undefined
        : activation.status === 'not-activated'
          ? '打开 Windows 设置 → 系统 → 激活，完成激活后重启应用并重新检查。'
          : '确认 Windows 激活服务正常后，重启应用重新检查。'
  }
}

function checkIntegrity(diagnostics: AppDiagnostics | null): CheckResult {
  if (!diagnostics) {
    return {
      id: 'integrity',
      title: '宿主完整性',
      status: 'warn',
      detail: '未能读取宿主签名/完整性信息。'
    }
  }
  const integrity = diagnostics.hostIntegrity
  return {
    id: 'integrity',
    title: '宿主完整性',
    status:
      integrity.status === 'official'
        ? 'pass'
        : integrity.status === 'untrusted'
          ? 'fail'
          : 'warn',
    detail: [
      integrity.detail,
      `packaged=${diagnostics.packaged}，Electron ${diagnostics.electronVersion}`,
      `签名状态：${integrity.signatureStatus ?? '未知'}`,
      `签名者：${integrity.signer ?? '无'}`,
      `app.asar SHA-256：${integrity.asarSha256 ?? '未读取'}`
    ].join('\n'),
    solution:
      integrity.status === 'official'
        ? undefined
        : integrity.status === 'untrusted'
          ? '立即停止使用当前安装包；从官方渠道重新下载并覆盖安装，然后重新检查。'
          : integrity.status === 'dev'
            ? '开发构建没有正式签名属于正常；日常使用请安装官方签名包。'
            : integrity.status === 'unsigned'
              ? '当前宿主未签名（可能是自编译版本）；请改用官方签名安装包。'
              : '重新检查；仍无法读取签名信息请覆盖安装官方包并反馈。'
  }
}

async function checkPlugins(ctx: DoctorContext): Promise<CheckResult> {
  try {
    const plugins = await ctx.invoke<PluginInfo[]>('plugins:list')
    const abnormal = plugins.filter((plugin) => plugin.disabledReason)
    const disabled = plugins.filter((plugin) => !plugin.enabled)
    const unsigned = plugins.filter(
      (plugin) =>
        !plugin.builtin &&
        plugin.signature?.author !== 'valid' &&
        plugin.signature?.marketplace !== 'valid'
    )
    if (abnormal.length > 0) {
      return {
        id: 'plugins',
        title: '插件状态',
        status: abnormal.some((plugin) => /健康|异常|不兼容/.test(plugin.disabledReason ?? ''))
          ? 'fail'
          : 'warn',
        detail: `已装配 ${plugins.length} 个插件；以下插件带禁用原因：\n${abnormal
          .map((plugin) => `${plugin.name} v${plugin.version}：${plugin.disabledReason}`)
          .join('\n')}`,
        solution: '在插件管理中禁用或卸载最近新增/更新的插件，重启应用后重新检查；仍异常请附带插件列表和本报告反馈。'
      }
    }
    return {
      id: 'plugins',
      title: '插件状态',
      status: unsigned.length > 0 ? 'warn' : 'pass',
      detail: [
        `已装配 ${plugins.length} 个插件，启用 ${plugins.length - disabled.length} 个；未发现异常禁用原因。`,
        unsigned.length > 0
          ? `以下第三方插件没有有效作者/市场签名：${unsigned
              .map((plugin) => `${plugin.name} v${plugin.version}`)
              .join('、')}`
          : ''
      ]
        .filter(Boolean)
        .join('\n'),
      solution:
        unsigned.length > 0
          ? '仅保留可信来源的插件；在插件管理里卸载无签名的第三方插件，或联系作者提供带签名的版本。'
          : undefined
    }
  } catch (error) {
    return {
      id: 'plugins',
      title: '插件状态',
      status: 'fail',
      detail: `读取插件列表失败：${error instanceof Error ? error.message : String(error)}`,
      solution: '重启应用后重新检查；持续失败请附带本报告反馈。'
    }
  }
}

async function checkNetwork(
  ctx: DoctorContext,
  settings: DoctorSettings
): Promise<CheckResult> {
  const started = performance.now()
  const slowMs = settings.slowThreshold * 1000
  try {
    const response = await ctx.net.request({
      url: NETWORK_URL,
      method: 'GET',
      responseType: 'json',
      timeoutMs: settings.networkTimeout * 1000
    })
    const elapsed = Math.round(performance.now() - started)
    if (response.status !== 200) {
      return {
        id: 'network',
        title: '官方网络',
        status: 'fail',
        detail: `请求 ${NETWORK_URL} 返回 HTTP ${response.status}，耗时 ${elapsed}ms。`,
        solution: '稍后重试；持续失败请检查代理/VPN，或等待官方服务恢复。'
      }
    }
    try {
      JSON.parse(response.body)
    } catch {
      return {
        id: 'network',
        title: '官方网络',
        status: 'warn',
        detail: `HTTP 200，但响应不是合法 JSON，耗时 ${elapsed}ms。`,
        solution: '检查代理或公司网络是否改写了响应；关闭代理后重新检查。'
      }
    }
    return {
      id: 'network',
      title: '官方网络',
      status: elapsed > slowMs ? 'warn' : 'pass',
      detail: `官方 API 可达，HTTP 200，耗时 ${elapsed}ms。${elapsed > slowMs ? '响应偏慢。' : ''}`,
      solution: elapsed > slowMs ? '检查网络或代理延迟；官方服务较慢不影响本地图库功能，可稍后重试。' : undefined
    }
  } catch (error) {
    return {
      id: 'network',
      title: '官方网络',
      status: 'fail',
      detail: `请求失败：${error instanceof Error ? error.message : String(error)}。若刚安装本插件，请先在插件管理中授权 api.qianqianlulu.cn。`,
      solution: '在插件管理中给“宿主检查”授权 api.qianqianlulu.cn 后重新检查；已授权仍失败请关闭代理/VPN 或检查 DNS 后重试。'
    }
  }
}

function finalStatus(results: CheckResult[]): CheckStatus {
  if (results.some((result) => result.status === 'fail')) return 'fail'
  if (results.some((result) => result.status === 'warn')) return 'warn'
  return 'pass'
}

function statusText(status: CheckStatus): string {
  if (status === 'pass') return '正常'
  if (status === 'warn') return '警告'
  if (status === 'fail') return '异常'
  return '提示'
}

function buildReport(ctx: DoctorContext, appInfo: AppInfo | null, results: CheckResult[]): string {
  const status = finalStatus(results)
  const lines = [
    '喵星图宿主检查报告',
    `时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
    `结论：${statusText(status)}`,
    `应用：${appInfo ? `v${appInfo.version} · ${appInfo.platform} ${appInfo.arch}` : '未知'}`,
    `检查插件：${ctx.manifest.name} v${ctx.manifest.version}`,
    `UA：${navigator.userAgent}`,
    ''
  ]
  for (const result of results) {
    lines.push(`[${statusText(result.status)}] ${result.title}`)
    lines.push(result.detail)
    if (result.meta) lines.push(result.meta)
    if (result.solution) lines.push(`解决方案：${result.solution}`)
    lines.push('')
  }
  return lines.join('\n')
}

function StatusGlyph({ status, size = 16 }: { status: CheckStatus; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true
  }
  if (status === 'pass') {
    return (
      <svg {...common}>
        <path d="M20 6 9 17l-5-5" />
      </svg>
    )
  }
  if (status === 'warn') {
    return (
      <svg {...common}>
        <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4" />
        <path d="M12 17h.01" />
      </svg>
    )
  }
  if (status === 'fail') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <path d="m15 9-6 6" />
        <path d="m9 9 6 6" />
      </svg>
    )
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5" />
      <path d="M12 8h.01" />
    </svg>
  )
}

type CheckGroupId = 'system' | 'ui' | 'runtime'

const CHECK_GROUPS: Array<{ id: CheckGroupId; title: string; description: string }> = [
  { id: 'system', title: '系统与宿主', description: '系统版本、激活状态与安装包完整性' },
  { id: 'ui', title: '界面与渲染', description: '根节点、语义令牌、视口、玻璃效果与可见 UI 异常' },
  { id: 'runtime', title: '插件与网络', description: '插件装配与签名、官方 API 连通性' }
]

const GROUP_BY_CHECK: Record<string, CheckGroupId> = {
  os: 'system',
  activation: 'system',
  integrity: 'system',
  root: 'ui',
  tokens: 'ui',
  viewport: 'ui',
  glass: 'ui',
  sidebar: 'ui',
  'blank-overlays': 'ui',
  images: 'ui',
  overflow: 'ui',
  plugins: 'runtime',
  network: 'runtime'
}

function DoctorSection({ ctx }: { ctx: DoctorContext }) {
  const [results, setResults] = useState<CheckResult[]>([])
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [issuesOnly, setIssuesOnly] = useState(false)

  const hasResults = results.length > 0
  const summaryStatus = useMemo<CheckStatus>(() => {
    if (running || !hasResults) return 'info'
    return finalStatus(results)
  }, [hasResults, results, running])
  const summaryLabel = running
    ? '正在检查…'
    : !hasResults
      ? '等待检查'
      : summaryStatus === 'pass'
        ? '全部正常'
        : summaryStatus === 'warn'
          ? '发现需要关注的项'
          : '发现异常项'
  const counts = useMemo(
    () => ({
      pass: results.filter((result) => result.status === 'pass').length,
      warn: results.filter((result) => result.status === 'warn').length,
      fail: results.filter((result) => result.status === 'fail').length,
      info: results.filter((result) => result.status === 'info').length
    }),
    [results]
  )
  const actionable = useMemo(
    () => results.filter((result) => result.status === 'fail' || result.status === 'warn'),
    [results]
  )
  const showingIssuesOnly = issuesOnly && actionable.length > 0

  const run = useCallback(async () => {
    if (running) return
    setRunning(true)
    setError('')
    setNotice('')
    setIssuesOnly(false)
    setResults([])
    setProgress(0)
    try {
      const [info, settings] = await Promise.all([
        ctx.invoke<AppInfo>('app:get-info'),
        loadSettings(ctx)
      ])
      setAppInfo(info)
      let diagnostics: AppDiagnostics | null = null
      try {
        diagnostics = await ctx.invoke<AppDiagnostics>('app:diagnostics')
      } catch {
        // 系统诊断读取失败时，对应检查项会给出明确警告
      }
      const checks = [
        { title: '系统版本', run: async () => checkOs(diagnostics) },
        { title: 'Windows 激活', run: async () => checkActivation(diagnostics) },
        { title: '宿主完整性', run: async () => checkIntegrity(diagnostics) },
        { title: '渲染根节点', run: async () => checkRoot() },
        { title: '语义令牌', run: async () => checkTokens() },
        { title: '视口尺寸', run: async () => checkViewport() },
        { title: '玻璃/透明效果', run: async () => checkGlass() },
        { title: '侧栏/菜单', run: async () => checkSidebar() },
        { title: '空白浮层', run: async () => checkBlankOverlays() },
        { title: '图片解码', run: async () => checkBrokenImages() },
        { title: '页面横向溢出', run: async () => checkOverflow() },
        { title: '插件状态', run: () => checkPlugins(ctx) },
        ...(settings.checkNetwork
          ? [{ title: '官方网络', run: () => checkNetwork(ctx, settings) }]
          : [])
      ]
      for (const [index, check] of checks.entries()) {
        setProgress(Math.round((index / checks.length) * 100))
        try {
          const result = await check.run()
          setResults((prev) => [...prev, result])
        } catch (checkError) {
          setResults((prev) => [
            ...prev,
            {
              id: `check-${index}`,
              title: check.title,
              status: 'fail',
              detail: `检查执行失败：${checkError instanceof Error ? checkError.message : String(checkError)}`,
              solution: '重启应用后重新检查；若同一项持续失败，请附带本报告反馈。'
            }
          ])
        }
      }
      setProgress(100)
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : String(runError))
    } finally {
      setRunning(false)
    }
  }, [ctx, running])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const settings = await loadSettings(ctx)
      if (cancelled || !settings.autoRun) return
      void run()
    })()
    return () => {
      cancelled = true
    }
    // 只在首次挂载按设置自动检查一次，重新检查由按钮触发
  }, [])

  async function copyReport(): Promise<void> {
    const text = buildReport(ctx, appInfo, results)
    try {
      await navigator.clipboard.writeText(text)
      setNotice('报告已复制到剪贴板')
    } catch {
      try {
        const textarea = document.createElement('textarea')
        textarea.value = text
        textarea.style.position = 'fixed'
        textarea.style.opacity = '0'
        document.body.append(textarea)
        textarea.select()
        document.execCommand('copy')
        textarea.remove()
        setNotice('报告已复制到剪贴板')
      } catch (copyError) {
        setNotice(`复制失败：${copyError instanceof Error ? copyError.message : String(copyError)}`)
      }
    }
  }

  return (
    <section className="hd-root">
      <header className="hd-head">
        <p className="hd-subtitle">
          检查系统、宿主完整性、界面渲染、插件状态与官方网络；只读诊断，不会修改任何配置。
        </p>
        <div className="hd-actions">
          <button
            type="button"
            className="hd-btn"
            onClick={() => void copyReport()}
            disabled={results.length === 0}
          >
            复制报告
          </button>
          <button
            type="button"
            className="hd-btn hd-btn-primary"
            onClick={() => void run()}
            disabled={running}
          >
            {running ? '检查中…' : '重新检查'}
          </button>
        </div>
      </header>

      {running && (
        <div className="hd-progress" aria-hidden="true">
          <div className="hd-progress-bar" style={{ width: `${Math.max(4, progress)}%` }} />
        </div>
      )}
      {notice && (
        <div
          className={`hd-notice ${notice.startsWith('报告已复制') ? 'hd-notice-ok' : 'hd-notice-error'}`}
          role="status"
        >
          {notice}
        </div>
      )}
      {error && (
        <div className="hd-notice hd-notice-error" role="alert">
          检查启动失败：{error}
        </div>
      )}

      <div className={`hd-summary hd-tone-${summaryStatus}`} aria-live="polite">
        <div className="hd-summary-main">
          <span className="hd-summary-icon">
            <StatusGlyph status={summaryStatus} size={18} />
          </span>
          <div className="hd-summary-copy">
            <span className="hd-summary-label">当前状态</span>
            <span className="hd-summary-value">{summaryLabel}</span>
          </div>
        </div>
        <div className="hd-summary-meta">
          {hasResults && (
            <>
              <span><b className="hd-num-pass">{counts.pass}</b> 正常</span>
              <span><b className="hd-num-warn">{counts.warn}</b> 警告</span>
              <span><b className="hd-num-fail">{counts.fail}</b> 异常</span>
              {counts.info > 0 && <span><b className="hd-num-info">{counts.info}</b> 提示</span>}
              <span className="hd-meta-sep" aria-hidden="true" />
            </>
          )}
          <span>
            {appInfo ? `应用 v${appInfo.version} · ${appInfo.platform} ${appInfo.arch}` : '应用信息读取中…'}
          </span>
        </div>
      </div>

      {!hasResults && !running && !error && (
        <p className="hd-empty">
          尚未执行检查。点击「重新检查」开始；自动检查可在「插件设置 → 宿主检查」中开启。
        </p>
      )}

      {hasResults && (
        <div className="hd-results">
          <div className="hd-results-bar">
            <span className="hd-results-title">检查结果</span>
            {actionable.length > 0 && (
              <button
                type="button"
                className={`hd-filter ${showingIssuesOnly ? 'is-active' : ''}`}
                onClick={() => setIssuesOnly((value) => !value)}
              >
                {showingIssuesOnly ? '查看全部' : `只看待处理（${actionable.length}）`}
              </button>
            )}
          </div>

          {CHECK_GROUPS.map((group) => {
            const groupResults = (showingIssuesOnly ? actionable : results).filter(
              (result) => (GROUP_BY_CHECK[result.id] ?? 'runtime') === group.id
            )
            if (groupResults.length === 0) return null
            return (
              <section key={group.id} className="hd-group">
                <div className="hd-group-head">
                  <h3 className="hd-group-title">{group.title}</h3>
                  <span className="hd-group-desc">{group.description}</span>
                </div>
                <div className="hd-grid">
                  {groupResults.map((result) => (
                    <article key={result.id} className={`hd-card hd-card-${result.status}`}>
                      <div className="hd-card-head">
                        <span className="hd-card-icon">
                          <StatusGlyph status={result.status} size={15} />
                        </span>
                        <span className="hd-card-title">{result.title}</span>
                        <span className={`hd-badge hd-badge-${result.status}`}>
                          {statusText(result.status)}
                        </span>
                      </div>
                      <p className="hd-detail">{result.detail}</p>
                      {result.meta && <p className="hd-detail">{result.meta}</p>}
                      {result.solution && result.status !== 'pass' && (
                        <p className="hd-solution">
                          <span className="hd-solution-label">处理建议</span>
                          {result.solution}
                        </p>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}

      <p className="hd-footnote">
        检查结果只对应当前窗口状态；反馈问题时请附上应用版本与「复制报告」内容。
      </p>
    </section>
  )
}

export function activate(ctx: DoctorContext): void {
  injectStyles()
  const BoundDoctorSection = () => <DoctorSection ctx={ctx} />
  ctx.registerPageWidget({
    id: 'host-doctor:section',
    pageId: 'core:settings.diagnostics',
    component: BoundDoctorSection,
    order: 10
  })
}
