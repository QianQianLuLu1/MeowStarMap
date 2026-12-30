import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react'

/**
 * 插件市场只负责浏览官方源与下载插件包；
 * 安装/更新必须交给宿主：重新解析清单、校验签名、弹窗确认后落盘。
 * 本插件没有写插件目录或改注册表的能力。
 */

const API = 'https://api.qianqianlulu.cn'
const PAGE_SIZE = 30
const STYLE_ID = 'msm-plugin-market-style'

const STYLES = `
.mk-page{display:flex;height:100%;flex-direction:column;overflow:hidden;color:var(--text-primary)}
.mk-header{display:flex;flex-direction:column;gap:12px;padding:16px 20px;border-bottom:1px solid var(--divider)}
.mk-header-row{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px}
.mk-title{margin:0;font-size:18px;font-weight:600}
.mk-subtitle{margin:4px 0 0;font-size:12px;line-height:1.6;color:var(--text-secondary)}
.mk-meta{display:flex;flex-wrap:wrap;align-items:center;gap:12px;font-size:11px;color:var(--text-tertiary)}
.mk-search{display:flex;gap:8px}
.mk-input{height:36px;flex:1;max-width:460px;padding:0 12px;border:1px solid var(--divider);border-radius:var(--radius-sm);background:var(--bg-secondary);font:inherit;font-size:12px;color:var(--text-primary);outline:none}
.mk-input::placeholder{color:var(--text-tertiary)}
.mk-input:focus{border-color:var(--accent)}
.mk-body{flex:1;overflow-y:auto;padding:20px}
.mk-grid{display:grid;gap:12px;grid-template-columns:minmax(0,1fr)}
@media(min-width:1100px){.mk-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(min-width:1600px){.mk-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
.mk-card{display:flex;flex-direction:column;padding:16px;border:1px solid var(--divider);border-radius:var(--radius-md);background:var(--bg-secondary);transition:border-color 150ms}
.mk-card:hover{border-color:var(--border-strong)}
.mk-card-open{border-color:var(--accent)}
.mk-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.mk-card-title-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}
.mk-card-title{margin:0;font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mk-card-name{margin:2px 0 0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;color:var(--text-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mk-version{padding:2px 8px;border:1px solid var(--divider);border-radius:var(--radius-sm);font-size:10px;color:var(--text-secondary);white-space:nowrap}
.mk-summary{margin:8px 0 0;font-size:12px;line-height:1.65;color:var(--text-secondary)}
.mk-clamp{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.mk-card-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-top:auto;padding-top:12px}
.mk-foot-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:10px;color:var(--text-tertiary);min-width:0}
.mk-ok{color:var(--success)}
.mk-bad{color:var(--danger)}
.mk-actions{display:flex;align-items:center;gap:8px}
.mk-btn{height:34px;padding:0 14px;border:1px solid var(--divider);border-radius:var(--radius-sm);background:transparent;font:inherit;font-size:12px;color:var(--text-primary);cursor:pointer;transition:background-color 150ms,opacity 150ms}
.mk-btn:hover:not(:disabled){background:var(--hover-bg)}
.mk-btn:disabled{cursor:default;opacity:.6}
.mk-btn-sm{height:28px;padding:0 10px;font-size:11px}
.mk-btn-link{border-color:transparent;color:var(--text-secondary)}
.mk-btn-primary{border-color:transparent;background:var(--accent);color:#fff;font-size:11px;height:28px;padding:0 12px}
.mk-btn-primary:hover:not(:disabled){background:var(--accent);opacity:.9}
.mk-badge{display:inline-flex;align-items:center;padding:2px 8px;border:1px solid var(--divider);border-radius:var(--radius-pill);font-size:10px;color:var(--text-tertiary);white-space:nowrap}
.mk-badge-installed{border-color:color-mix(in srgb,var(--success) 45%,transparent);background:var(--success-bg);color:var(--success)}
.mk-badge-update{border-color:color-mix(in srgb,var(--accent) 45%,transparent);background:var(--accent-soft);color:var(--accent)}
.mk-badge-unavailable{border-color:color-mix(in srgb,var(--warning) 45%,transparent);color:var(--warning-text)}
.mk-notice{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:16px;padding:10px 12px;border:1px solid var(--divider);border-radius:var(--radius-sm);background:var(--bg-secondary);font-size:12px;line-height:1.6;color:var(--text-secondary)}
.mk-notice-ok{border-color:color-mix(in srgb,var(--success) 40%,transparent);background:var(--success-bg);color:var(--success)}
.mk-notice-error{border-color:color-mix(in srgb,var(--danger) 40%,transparent);background:var(--danger-bg);color:var(--danger)}
.mk-notice-action{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px;padding:10px 12px;border:1px solid color-mix(in srgb,var(--accent) 45%,transparent);border-radius:var(--radius-sm);background:var(--accent-soft);font-size:12px;color:var(--accent)}
.mk-close{padding:0 4px;border:none;background:none;font-size:16px;line-height:1;color:var(--text-tertiary);cursor:pointer}
.mk-close:hover{color:var(--text-primary)}
.mk-empty{padding:64px 0;text-align:center;font-size:12px;color:var(--text-tertiary)}
.mk-skeleton{height:176px;border:1px solid var(--divider);border-radius:var(--radius-md);background:var(--bg-secondary);animation:mk-pulse 1.6s ease-in-out infinite}
@keyframes mk-pulse{0%,100%{opacity:.55}50%{opacity:1}}
.mk-detail{margin-top:12px;padding-top:12px;border-top:1px solid var(--divider);display:flex;flex-direction:column;gap:12px}
.mk-detail-text{margin:0;font-size:11px;line-height:1.7;color:var(--text-secondary);white-space:pre-wrap}
.mk-detail-title{margin:0;font-size:11px;font-weight:600;color:var(--text-primary)}
.mk-versions{display:flex;flex-wrap:wrap;gap:6px}
.mk-version-chip{padding:2px 8px;border:1px solid var(--divider);border-radius:var(--radius-sm);font-size:10px;color:var(--text-tertiary)}
.mk-version-chip-deprecated{border-color:color-mix(in srgb,var(--warning) 45%,transparent);color:var(--warning-text)}
.mk-pager{display:flex;align-items:center;justify-content:center;gap:12px;margin-top:20px;font-size:12px;color:var(--text-secondary)}
.mk-footnote{margin:16px 0 0;text-align:center;font-size:10px;line-height:1.7;color:var(--text-tertiary)}
.mk-error{margin-bottom:16px;padding:10px 12px;border:1px solid color-mix(in srgb,var(--danger) 40%,transparent);border-radius:var(--radius-sm);background:var(--danger-bg);font-size:12px;line-height:1.6;color:var(--danger)}
`

interface MarketVersion {
  version: string
  status: string
  changelog: string | null
  sizeBytes: number
  signed: boolean
  signatureKid?: string | null
  publishedAt: number | null
}

interface MarketPlugin {
  name: string
  displayName: string
  summary: string
  description: string
  author: string
  homepage: string | null
  repository: string | null
  versions: MarketVersion[]
  latestVersion: string | null
  updatedAt: number
}

interface MarketStats {
  plugins: number
  versions: number
  authors: number
  downloads: number
}

interface InstalledPlugin {
  name: string
  version: string
  enabled: boolean
  builtin: boolean
}

interface NetResponse {
  status: number
  headers: Record<string, string>
  body: string
  truncated: boolean
}

interface InstallResult {
  status: 'cancelled' | 'installed' | 'updated'
  plugin?: InstalledPlugin
}

interface PageContribution {
  id: string
  title: string
  component: ComponentType
  menu?: { label?: string; icon?: string; order?: number; hidden?: boolean; parent?: string }
}

interface MarketContext {
  manifest: { name: string; version: string }
  registerPage(page: PageContribution): void
  invoke<T = unknown>(channel: string, input?: unknown): Promise<T>
  net: {
    request(input: {
      url: string
      method?: string
      responseType?: 'json' | 'text' | 'base64'
      timeoutMs?: number
    }): Promise<NetResponse>
  }
  install?: {
    requestPackage(packageBase64: string): Promise<InstallResult>
  }
}

interface Notice {
  tone: 'ok' | 'error' | 'info'
  text: string
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function formatCount(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value >= 10000) return `${(value / 10000).toFixed(1)} 万`
  return String(value)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function apiError(res: NetResponse): string {
  try {
    const parsed = JSON.parse(res.body) as { error?: { message?: string } }
    if (parsed.error?.message) return parsed.error.message
  } catch {
    // 非 JSON 错误体按 HTTP 状态兜底
  }
  return `请求失败（HTTP ${res.status}）`
}

function StatusBadge({
  todo
}: {
  todo: 'install' | 'update' | 'installed' | 'builtin' | 'unavailable'
}) {
  if (todo === 'builtin') return <span className="mk-badge">内置</span>
  if (todo === 'installed') return <span className="mk-badge mk-badge-installed">已安装</span>
  if (todo === 'update') return <span className="mk-badge mk-badge-update">可更新</span>
  if (todo === 'unavailable') {
    return <span className="mk-badge mk-badge-unavailable">已下架</span>
  }
  return null
}

function MarketPage({ ctx }: { ctx: MarketContext }) {
  const [items, setItems] = useState<MarketPlugin[]>([])
  const [stats, setStats] = useState<MarketStats | null>(null)
  const [installed, setInstalled] = useState<Map<string, InstalledPlugin>>(new Map())
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [needsReload, setNeedsReload] = useState(false)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [appVersion, setAppVersion] = useState('')
  const requestId = useRef(0)

  const loadInstalled = useCallback(async () => {
    const list = await ctx.invoke<InstalledPlugin[]>('plugins:list')
    setInstalled(new Map(list.map((plugin) => [plugin.name, plugin])))
  }, [ctx])

  const load = useCallback(
    async (targetPage: number, kw: string) => {
      const id = ++requestId.current
      setLoading(true)
      setError('')
      try {
        const query = new URLSearchParams({
          page: String(targetPage),
          pageSize: String(PAGE_SIZE)
        })
        if (kw) query.set('keyword', kw)
        const [listRes, statsRes] = await Promise.all([
          ctx.net.request({
            url: `${API}/api/plugins?${query.toString()}`,
            method: 'GET',
            responseType: 'json'
          }),
          ctx.net.request({ url: `${API}/api/plugins/stats`, method: 'GET', responseType: 'json' })
        ])
        if (id !== requestId.current) return
        if (listRes.status !== 200) throw new Error(apiError(listRes))
        const payload = JSON.parse(listRes.body) as { items: MarketPlugin[]; total: number }
        setItems(payload.items)
        setTotal(payload.total)
        setPage(targetPage)
        if (statsRes.status === 200) setStats(JSON.parse(statsRes.body) as MarketStats)
      } catch (err) {
        if (id !== requestId.current) return
        setError(
          `${errorMessage(err)}。若提示未授权，请到「插件管理」为插件市场授权 api.qianqianlulu.cn。`
        )
      } finally {
        if (id === requestId.current) setLoading(false)
      }
    },
    [ctx]
  )

  useEffect(() => {
    void load(1, '')
    void loadInstalled().catch(() => undefined)
    void ctx
      .invoke<{ version: string }>('app:get-info')
      .then((info) => setAppVersion(info.version))
      .catch(() => undefined)
  }, [ctx, load, loadInstalled])

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    if (!kw) return items
    return items.filter((plugin) =>
      [plugin.displayName, plugin.name, plugin.summary, plugin.author]
        .join(' ')
        .toLowerCase()
        .includes(kw)
    )
  }, [items, keyword])

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  async function install(plugin: MarketPlugin) {
    if (!plugin.latestVersion) {
      setNotice({
        tone: 'error',
        text: `${plugin.displayName} 已下架，暂无可用版本`
      })
      return
    }
    if (!ctx.install) {
      setNotice({
        tone: 'error',
        text: '当前客户端不支持由插件市场安装插件，请先更新客户端。'
      })
      return
    }
    setBusy(plugin.name)
    setNotice(null)
    try {
      const engine = appVersion ? `?engine=${encodeURIComponent(appVersion)}` : ''
      const latestRes = await ctx.net.request({
        url: `${API}/api/plugins/${encodeURIComponent(plugin.name)}/versions/latest${engine}`,
        method: 'GET',
        responseType: 'json'
      })
      if (latestRes.status !== 200) throw new Error(apiError(latestRes))
      const latest = JSON.parse(latestRes.body) as {
        latestVersion: string
        downloadUrl: string
      }
      const downloadRes = await ctx.net.request({
        url: new URL(latest.downloadUrl, API).toString(),
        method: 'GET',
        responseType: 'base64',
        timeoutMs: 60000
      })
      if (downloadRes.status !== 200) throw new Error(apiError(downloadRes))
      if (downloadRes.truncated) throw new Error('插件包下载不完整，请重试')
      if (!downloadRes.body) throw new Error('插件包下载为空')
      const result = await ctx.install.requestPackage(downloadRes.body)
      if (result.status === 'cancelled') {
        setNotice({ tone: 'info', text: `已取消安装 ${plugin.displayName}` })
        return
      }
      setNeedsReload(true)
      setNotice({
        tone: 'ok',
        text: `${result.status === 'updated' ? '已更新' : '已安装'} ${plugin.displayName} v${latest.latestVersion}，重新加载界面后生效。`
      })
      await loadInstalled()
      void load(page, keyword.trim())
    } catch (err) {
      setNotice({ tone: 'error', text: `安装失败：${errorMessage(err)}` })
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="mk-page">
      <header className="mk-header">
        <div className="mk-header-row">
          <div>
            <h1 className="mk-title">插件市场</h1>
            <p className="mk-subtitle">
              浏览官方插件源，下载后由宿主校验签名并确认安装；插件市场本身不写插件目录。
            </p>
          </div>
          <div className="mk-meta">
            {stats && (
              <span>
                {stats.plugins} 个插件 · {stats.authors} 位作者 · 累计下载{' '}
                {formatCount(stats.downloads)}
              </span>
            )}
            <button
              type="button"
              className="mk-btn mk-btn-sm"
              onClick={() => void load(page, keyword.trim())}
              disabled={loading}
            >
              {loading ? '刷新中…' : '刷新'}
            </button>
          </div>
        </div>

        <form
          className="mk-search"
          onSubmit={(event) => {
            event.preventDefault()
            void load(1, keyword.trim())
          }}
        >
          <input
            className="mk-input"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="搜索插件名称、简介或作者"
          />
          <button type="submit" className="mk-btn" disabled={loading}>
            搜索
          </button>
        </form>
      </header>

      <div className="mk-body">
        {notice && (
          <div
            className={`mk-notice ${notice.tone === 'ok' ? 'mk-notice-ok' : notice.tone === 'error' ? 'mk-notice-error' : ''}`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              className="mk-close"
              onClick={() => setNotice(null)}
              aria-label="关闭提示"
            >
              ×
            </button>
          </div>
        )}

        {needsReload && (
          <div className="mk-notice-action">
            <span>插件代码已由宿主更新，重新加载界面后才会载入新版本。</span>
            <button type="button" className="mk-btn mk-btn-sm" onClick={() => window.location.reload()}>
              重新加载界面
            </button>
          </div>
        )}

        {error && <div className="mk-error">{error}</div>}

        {loading && items.length === 0 && !error && (
          <div className="mk-grid">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="mk-skeleton" />
            ))}
          </div>
        )}

        {!loading && filtered.length === 0 && !error && (
          <p className="mk-empty">
            {keyword.trim() ? '没有匹配的插件' : '市场暂时还没有已发布的插件'}
          </p>
        )}

        <div className="mk-grid">
          {filtered.map((plugin) => {
            const info = installed.get(plugin.name)
            const latest = plugin.versions.find((version) => version.version === plugin.latestVersion)
            const isBuiltin = Boolean(info?.builtin)
            const hasRelease = Boolean(plugin.latestVersion)
            const upToDate = Boolean(info && hasRelease && info.version === plugin.latestVersion)
            const todo = isBuiltin
              ? 'builtin'
              : !hasRelease
                ? 'unavailable'
                : upToDate
                  ? 'installed'
                  : info
                    ? 'update'
                    : 'install'
            const isOpen = expanded === plugin.name
            const working = busy === plugin.name
            return (
              <article key={plugin.name} className={`mk-card ${isOpen ? 'mk-card-open' : ''}`}>
                <div className="mk-card-head">
                  <div style={{ minWidth: 0 }}>
                    <div className="mk-card-title-row">
                      <h2 className="mk-card-title">{plugin.displayName}</h2>
                      <StatusBadge todo={todo} />
                    </div>
                    <p className="mk-card-name">{plugin.name}</p>
                  </div>
                  {plugin.latestVersion && <span className="mk-version">v{plugin.latestVersion}</span>}
                </div>

                <p className="mk-summary mk-clamp">{plugin.summary || '暂无简介'}</p>

                <div className="mk-card-foot">
                  <div className="mk-foot-meta">
                    <span>{plugin.author}</span>
                    {latest && <span>· {formatBytes(latest.sizeBytes)}</span>}
                    {latest && (
                      <span className={latest.signed ? 'mk-ok' : 'mk-bad'}>
                        · {latest.signed ? '已签名' : '未签名'}
                      </span>
                    )}
                    {info && <span>· 本地 v{info.version}</span>}
                  </div>
                  <div className="mk-actions">
                    <button
                      type="button"
                      className="mk-btn mk-btn-sm mk-btn-link"
                      onClick={() => setExpanded(isOpen ? null : plugin.name)}
                    >
                      {isOpen ? '收起' : '详情'}
                    </button>
                    <button
                      type="button"
                      className={
                        todo === 'installed' || todo === 'builtin' || todo === 'unavailable'
                          ? 'mk-btn mk-btn-sm'
                          : 'mk-btn mk-btn-primary'
                      }
                      onClick={() => void install(plugin)}
                      disabled={busy !== null || isBuiltin || !hasRelease}
                    >
                      {working
                        ? '下载中…'
                        : todo === 'builtin'
                          ? '内置插件'
                          : todo === 'unavailable'
                            ? '已下架'
                            : todo === 'installed'
                              ? '重新安装'
                              : info
                                ? `更新到 v${plugin.latestVersion}`
                                : '安装'}
                    </button>
                  </div>
                </div>

                {isOpen && (
                  <div className="mk-detail">
                    {plugin.description && <p className="mk-detail-text">{plugin.description}</p>}
                    {latest?.changelog && (
                      <div>
                        <h3 className="mk-detail-title">v{latest.version} 更新说明</h3>
                        <p className="mk-detail-text" style={{ marginTop: 4 }}>
                          {latest.changelog}
                        </p>
                      </div>
                    )}
                    <div className="mk-versions">
                      {plugin.versions.map((version) => (
                        <span
                          key={version.version}
                          title={version.changelog ?? ''}
                          className={`mk-version-chip ${version.status === 'deprecated' ? 'mk-version-chip-deprecated' : ''}`}
                        >
                          v{version.version}
                          {version.status === 'deprecated' ? ' · 已弃用' : ''}
                        </span>
                      ))}
                    </div>
                    {plugin.homepage && (
                      <p className="mk-card-name" style={{ margin: 0 }}>
                        主页：{plugin.homepage}
                      </p>
                    )}
                  </div>
                )}
              </article>
            )
          })}
        </div>

        {totalPages > 1 && (
          <div className="mk-pager">
            <button
              type="button"
              className="mk-btn mk-btn-sm"
              onClick={() => void load(page - 1, keyword.trim())}
              disabled={page <= 1 || loading}
            >
              上一页
            </button>
            <span>
              {page} / {totalPages}
            </span>
            <button
              type="button"
              className="mk-btn mk-btn-sm"
              onClick={() => void load(page + 1, keyword.trim())}
              disabled={page >= totalPages || loading}
            >
              下一页
            </button>
          </div>
        )}

        <p className="mk-footnote">
          下载由插件市场发起，安装与更新由宿主完成：宿主会重新解析清单、校验作者与市场签名，并在确认后替换插件代码。
        </p>
      </div>
    </section>
  )
}

function injectStyles(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLES
  document.head.append(style)
}

export function activate(ctx: MarketContext): void {
  injectStyles()
  const BoundMarketPage = () => <MarketPage ctx={ctx} />
  ctx.registerPage({
    id: 'plugin-market:main',
    title: '插件市场',
    component: BoundMarketPage,
    menu: { label: '插件市场', order: 180, icon: 'store' }
  })
}
