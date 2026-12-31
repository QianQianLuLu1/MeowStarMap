// @core-change: 新增供后台插件令牌代理查询的奇想手账接口，令牌与请求留在主进程。
import { BrowserWindow, session, type Cookie } from 'electron'
import type {
  MapOverview,
  PaperProfile
} from '../../shared/contracts/domains/paper'

const PAPER_SITE = 'https://myl.nuanpaper.com/tools/map'
const API_BASE = 'https://myl-api.nuanpaper.com'
const CLIENT_ID = 1106
const PARTITION = 'persist:msm-paper'
const MAP_CACHE_TTL = 10 * 60 * 1000
const PROFILE_TTL = 5 * 60 * 1000
const LOGIN_TIMEOUT = 5 * 60 * 1000
const POLL_INTERVAL = 700

interface ApiEnvelope<T = unknown> {
  code?: number
  info?: string
  data?: T
}

interface RawCatalog {
  id?: number | string
  count?: number
}

interface RawGroup {
  id?: number | string
  catalogs?: RawCatalog[]
}

interface CatalogGroup {
  id: number
  catalogs: Array<{ id: number; count: number }>
}

interface RawUserMapInfo {
  status?: number
  pillar?: unknown[]
  star?: unknown[]
  dewdrop?: unknown[]
  box?: unknown[]
  cruise?: unknown[]
  read?: unknown[]
  mark?: unknown[]
}

interface RawRole {
  nickname?: unknown
  nick_name?: unknown
  name?: unknown
  avatar?: unknown
  avatar_url?: unknown
  head_url?: unknown
  uid?: unknown
  user_id?: unknown
  game_uid?: unknown
  id?: unknown
  level?: unknown
}

function asString(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function cleanStoredValue(value: string | null | undefined): string {
  if (!value) return ''
  let text = value.trim()
  try {
    text = decodeURIComponent(text)
  } catch {
    /* 非 URL 编码原样使用 */
  }
  if (/^[sj]:/.test(text)) {
    const rest = text.slice(2)
    if (/^["'{[]/.test(rest)) text = rest
  }
  for (let round = 0; round < 2; round++) {
    if ((text.startsWith('"') && text.endsWith('"')) || text.startsWith('{') || text.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(text)
        if (typeof parsed === 'string') {
          text = parsed
          continue
        }
        if (parsed && typeof parsed === 'object') {
          const record = parsed as Record<string, unknown>
          const candidate = record.value ?? record.token ?? record.nid ?? record.openid
          if (candidate !== undefined) {
            text = String(candidate)
            continue
          }
        }
      } catch {
        if (text.startsWith('"') && text.endsWith('"')) text = text.slice(1, -1)
      }
    }
    break
  }
  return text.trim()
}

async function apiPost<T>(path: string, body: Record<string, unknown>, timeoutMs = 15000): Promise<ApiEnvelope<T>> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      Origin: 'https://myl.nuanpaper.com',
      Referer: PAPER_SITE
    },
    body: JSON.stringify({ client_id: CLIENT_ID, ...body }),
    signal: AbortSignal.timeout(timeoutMs)
  })
  if (!response.ok) throw new Error(`账号数据接口请求失败（HTTP ${response.status}）`)
  return (await response.json()) as ApiEnvelope<T>
}

function sniffImageMime(buffer: Buffer, declared: string): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png'
  }
  if (buffer.length >= 6) {
    const head = buffer.toString('ascii', 0, 6)
    if (head === 'GIF87a' || head === 'GIF89a') return 'image/gif'
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp'
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 4, 8) === 'ftyp' &&
    ['avif', 'avis'].includes(buffer.toString('ascii', 8, 12))
  ) {
    return 'image/avif'
  }
  const mime = (declared.split(';')[0] ?? '').trim().toLowerCase()
  if (mime === 'image/jpg') return 'image/jpeg'
  if (['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'].includes(mime)) {
    return mime
  }
  return null
}

async function fetchAvatarDataUrl(url: string): Promise<string | null> {
  if (!url) return null
  if (url.startsWith('data:')) return url.startsWith('data:image/') ? url : null
  try {
    const normalized = url.trim().startsWith('//') ? `https:${url.trim()}` : url.trim()
    if (!/^https?:\/\//i.test(normalized)) return null
    const response = await fetch(normalized, { signal: AbortSignal.timeout(8000) })
    if (!response.ok) return null
    const buffer = Buffer.from(await response.arrayBuffer())
    if (!buffer.length || buffer.length > 2 * 1024 * 1024) return null
    const mime = sniffImageMime(buffer, response.headers.get('content-type') ?? '')
    if (!mime) return null
    return `data:${mime};base64,${buffer.toString('base64')}`
  } catch {
    return null
  }
}

export interface PaperServiceOptions {
  parentWindow(): BrowserWindow | null
  log(message: string): void
}

export interface PaperNotebookResult {
  loggedIn: boolean
  status?: number
  contentType?: string
  /** 奇想手账接口原始响应体（JSON 或 Snappy 压缩 JSON），供插件自行解码 */
  bodyBase64?: string
  error?: string
}

export interface PaperSuitListResult {
  loggedIn: boolean
  status?: number
  /** 官方套装列表接口原始 JSON 文本 */
  bodyText?: string
  error?: string
}

export class PaperService {
  private readonly partition = PARTITION
  private loginWindow: BrowserWindow | null = null
  private pendingLogin: Promise<{ ok: boolean; cancelled?: boolean; profile?: PaperProfile; error?: string }> | null = null
  private profileCache: { profile: PaperProfile; at: number } | null = null
  private catalogCache: { groups: CatalogGroup[]; at: number } | null = null

  constructor(private readonly options: PaperServiceOptions) {}

  dispose(): void {
    if (this.loginWindow && !this.loginWindow.isDestroyed()) this.loginWindow.destroy()
    this.loginWindow = null
  }

  private async readStoredTokens(): Promise<{ nid: string; token: string } | null> {
    let cookies: Cookie[] = []
    try {
      cookies = await session.fromPartition(this.partition).cookies.get({})
    } catch {
      cookies = []
    }
    const cookieValue = (name: string): string => cleanStoredValue(cookies.find((cookie) => cookie.name === name)?.value)
    let nid = cookieValue('momoNid')
    let token = cookieValue('momoToken')
    if ((!nid || !token) && this.loginWindow && !this.loginWindow.isDestroyed()) {
      try {
        const raw = (await this.loginWindow.webContents.executeJavaScript(
          `JSON.stringify({ nid: window.localStorage.getItem('momoNid'), token: window.localStorage.getItem('momoToken') })`,
          true
        )) as string
        if (typeof raw === 'string') {
          const parsed = JSON.parse(raw) as { nid?: unknown; token?: unknown }
          if (!nid) nid = cleanStoredValue(asString(parsed.nid))
          if (!token) token = cleanStoredValue(asString(parsed.token))
        }
      } catch {
        /* 页面尚未就绪或已跳转，下一轮继续 */
      }
    }
    if (!nid || !token) return null
    return { nid, token }
  }

  private async fetchProfile(nid: string, token: string): Promise<PaperProfile | null> {
    try {
      const result = await apiPost<{ role?: RawRole }>('/v1/strategy/user/info/get', {
        token,
        openid: nid
      })
      if (result.code !== 0 || !result.data?.role) return null
      const role = result.data.role
      const nickname = asString(role.nickname) || asString(role.nick_name) || asString(role.name) || '搭配师'
      const uid = asString(role.uid) || asString(role.user_id) || asString(role.game_uid) || asString(role.id) || nid
      const levelRaw = Number(role.level)
      const level = Number.isFinite(levelRaw) && levelRaw >= 0 ? Math.trunc(levelRaw) : null
      const avatarUrl = asString(role.avatar) || asString(role.avatar_url) || asString(role.head_url)
      const avatar = await fetchAvatarDataUrl(avatarUrl)
      return { nid, nickname, uid, level, avatar }
    } catch (error) {
      this.options.log(`[paper] 读取账号信息失败: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  async status(): Promise<{ loggedIn: boolean; profile: PaperProfile | null }> {
    const tokens = await this.readStoredTokens()
    if (!tokens) {
      this.profileCache = null
      return { loggedIn: false, profile: null }
    }
    const now = Date.now()
    if (this.profileCache && this.profileCache.profile.nid === tokens.nid && now - this.profileCache.at < PROFILE_TTL) {
      return { loggedIn: true, profile: this.profileCache.profile }
    }
    const profile = await this.fetchProfile(tokens.nid, tokens.token)
    if (!profile) return { loggedIn: false, profile: null }
    this.profileCache = { profile, at: now }
    return { loggedIn: true, profile }
  }

  /** 用宿主已保存的会话查询奇想手账；令牌不返回给插件，由插件解码返回体 */
  async notebook(timeoutMs = 20_000): Promise<PaperNotebookResult> {
    const tokens = await this.readStoredTokens()
    if (!tokens) return { loggedIn: false }
    try {
      const response = await fetch(`${API_BASE}/v1/strategy/user/note/book/info`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Origin: 'https://myl.nuanpaper.com',
          Referer: PAPER_SITE
        },
        body: JSON.stringify({
          client_id: CLIENT_ID,
          token: tokens.token,
          openid: tokens.nid
        }),
        signal: AbortSignal.timeout(timeoutMs)
      })
      const buffer = Buffer.from(await response.arrayBuffer())
      if (!response.ok) {
        return { loggedIn: true, status: response.status, error: `请求失败（HTTP ${response.status}）` }
      }
      if (buffer.length > 4 * 1024 * 1024) {
        return { loggedIn: true, status: response.status, error: '奇想手账响应超过 4MB 上限' }
      }
      return {
        loggedIn: true,
        status: response.status,
        contentType: response.headers.get('content-type') ?? '',
        bodyBase64: buffer.toString('base64')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.options.log(`[paper] 读取奇想手账失败: ${message}`)
      return { loggedIn: true, error: message }
    }
  }

  /** 用宿主会话读取官方套装列表（套装名称、卡池、部件与抽卡记录合并用） */
  async suitList(timeoutMs = 20_000): Promise<PaperSuitListResult> {
    const tokens = await this.readStoredTokens()
    if (!tokens) return { loggedIn: false }
    try {
      const response = await fetch(`${API_BASE}/v1/strategy/main/suit/list`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Origin: 'https://myl.nuanpaper.com',
          Referer: 'https://myl.nuanpaper.com/tools/journal'
        },
        body: JSON.stringify({
          client_id: CLIENT_ID,
          token: tokens.token,
          openid: tokens.nid
        }),
        signal: AbortSignal.timeout(timeoutMs)
      })
      const text = await response.text()
      if (!response.ok) {
        return { loggedIn: true, status: response.status, error: `请求失败（HTTP ${response.status}）` }
      }
      if (Buffer.byteLength(text, 'utf8') > 4 * 1024 * 1024) {
        return { loggedIn: true, status: response.status, error: '套装列表响应超过 4MB 上限' }
      }
      return { loggedIn: true, status: response.status, bodyText: text }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.options.log(`[paper] 读取套装列表失败: ${message}`)
      return { loggedIn: true, error: message }
    }
  }

  async login(): Promise<{ ok: boolean; cancelled?: boolean; profile?: PaperProfile; error?: string }> {
    if (this.pendingLogin) {
      if (this.loginWindow && !this.loginWindow.isDestroyed()) this.loginWindow.focus()
      return this.pendingLogin
    }
    const current = await this.status()
    if (current.loggedIn && current.profile) return { ok: true, profile: current.profile }

    this.pendingLogin = this.openLoginWindow()
    try {
      return await this.pendingLogin
    } finally {
      this.pendingLogin = null
    }
  }

  private openLoginWindow(): Promise<{ ok: boolean; cancelled?: boolean; profile?: PaperProfile; error?: string }> {
    return new Promise((resolve) => {
      const parent = this.options.parentWindow()
      const win = new BrowserWindow({
        width: 560,
        height: 780,
        minWidth: 420,
        minHeight: 600,
        show: false,
        title: '登录叠纸账号',
        autoHideMenuBar: true,
        backgroundColor: '#ffffff',
        ...(parent && !parent.isDestroyed() ? { parent } : {}),
        webPreferences: {
          partition: this.partition,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
          allowRunningInsecureContent: false
        }
      })
      this.loginWindow = win
      let settled = false
      let checking = false
      let timer: NodeJS.Timeout | null = null
      let poll: NodeJS.Timeout | null = null

      const finish = (result: { ok: boolean; cancelled?: boolean; profile?: PaperProfile; error?: string }): void => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        if (poll) clearInterval(poll)
        if (this.loginWindow === win) this.loginWindow = null
        if (!win.isDestroyed()) win.destroy()
        resolve(result)
      }

      const checkTokens = async (): Promise<void> => {
        if (settled || checking) return
        checking = true
        try {
          const tokens = await this.readStoredTokens()
          if (!tokens) return
          const profile = await this.fetchProfile(tokens.nid, tokens.token)
          if (!profile) return
          this.profileCache = { profile, at: Date.now() }
          finish({ ok: true, profile })
        } finally {
          checking = false
        }
      }

      win.once('ready-to-show', () => {
        if (!settled) win.show()
      })
      win.on('closed', () => {
        if (this.loginWindow === win) this.loginWindow = null
        finish({ ok: false, cancelled: true })
      })
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      void win.loadURL(PAPER_SITE)
      poll = setInterval(() => void checkTokens(), POLL_INTERVAL)
      timer = setTimeout(() => finish({ ok: false, error: '登录超时，请重试' }), LOGIN_TIMEOUT)
      win.webContents.once('did-finish-load', () => void checkTokens())
    })
  }

  async logout(): Promise<{ ok: true }> {
    if (this.loginWindow && !this.loginWindow.isDestroyed()) this.loginWindow.destroy()
    this.loginWindow = null
    this.profileCache = null
    try {
      await session.fromPartition(this.partition).clearStorageData()
    } catch {
      /* 忽略清理失败 */
    }
    return { ok: true }
  }

  private async loadCatalog(refresh: boolean): Promise<CatalogGroup[]> {
    const now = Date.now()
    if (!refresh && this.catalogCache && now - this.catalogCache.at < MAP_CACHE_TTL) {
      return this.catalogCache.groups
    }
    const result = await apiPost<{ list?: RawGroup[] }>('/v1/strategy/map/catalog/list', {})
    if (result.code !== 0) throw new Error(result.info || '读取账号数据失败')
    const groups: CatalogGroup[] = (result.data?.list ?? []).map((group) => ({
      id: Number(group.id) || 0,
      catalogs: (group.catalogs ?? []).map((catalog) => ({
        id: Number(catalog.id) || 0,
        count: Math.max(0, Math.round(Number(catalog.count) || 0))
      }))
    }))
    this.catalogCache = { groups, at: now }
    return groups
  }

  async overview(options: { refresh?: boolean } = {}): Promise<MapOverview> {
    const refresh = options.refresh === true
    const [groups, account] = await Promise.all([this.loadCatalog(refresh), this.status()])
    let syncStatus: MapOverview['syncStatus'] = 'unknown'
    let userInfo: RawUserMapInfo | null = null
    if (account.loggedIn) {
      const tokens = await this.readStoredTokens()
      if (tokens) {
        try {
          const result = await apiPost<RawUserMapInfo>('/v1/strategy/map/user/info', {
            token: tokens.token,
            openid: tokens.nid
          })
          if (result.code === 0 && result.data) {
            userInfo = result.data
            syncStatus = userInfo.status === 0 ? 'enabled' : 'disabled'
          }
        } catch (error) {
          this.options.log(`[paper] 读取地图同步数据失败: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    const catalogsById = new Map<number, { count: number; groupId: number }>()
    for (const group of groups) {
      for (const catalogItem of group.catalogs) {
        catalogsById.set(catalogItem.id, { count: catalogItem.count, groupId: group.id })
      }
    }
    const totalOf = (ids: number[]): number =>
      ids.reduce((sum, id) => sum + (catalogsById.get(id)?.count ?? 0), 0)
    const groupTotal = (groupId: number): number =>
      groups.find((group) => group.id === groupId)?.catalogs.reduce((sum, item) => sum + item.count, 0) ?? 0
    const boxTotal = groupTotal(14) || totalOf([13, 14, 15, 16])
    const countOf = (key: keyof RawUserMapInfo): number | null => {
      if (!userInfo || syncStatus !== 'enabled') return null
      const value = userInfo[key]
      return Array.isArray(value) ? value.length : 0
    }
    const tracked: MapOverview['tracked'] = [
      { key: 'pillar', label: '流转之柱', total: totalOf([10]), collected: countOf('pillar') },
      { key: 'star', label: '奇想星', total: totalOf([11]), collected: countOf('star') },
      { key: 'dewdrop', label: '灵感露珠', total: totalOf([12]), collected: countOf('dewdrop') },
      { key: 'box', label: '宝箱', total: boxTotal, collected: countOf('box') },
      { key: 'read', label: '阅读物', total: totalOf([20]), collected: countOf('read') },
      { key: 'cruise', label: '世界巡游', total: totalOf([109]), collected: countOf('cruise') }
    ]
    return {
      fetchedAt: new Date().toISOString(),
      loggedIn: account.loggedIn,
      profile: account.profile,
      syncStatus,
      tracked
    }
  }

  async sync(): Promise<{ ok: boolean; message?: string }> {
    const tokens = await this.readStoredTokens()
    if (!tokens) throw new Error('请先登录叠纸账号')
    const result = await apiPost<unknown>('/v1/strategy/post/start_sync', {
      token: tokens.token,
      openid: tokens.nid
    })
    if (result.code !== 0) throw new Error(result.info || '发起游戏数据同步失败')
    return { ok: true, message: '已发起游戏数据同步，数据更新可能需要几分钟，请稍后刷新' }
  }
}
