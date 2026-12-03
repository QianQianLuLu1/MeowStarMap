/**
 * AtomGit releases 元数据的纯函数层（零网络、零 IO、零 electron 依赖）。
 *
 * 为什么需要这一层：AtomGit 的 releases 资产是「按 tag 目录」存放的（…/releases/download/<tag>/<file>），
 * 没有 electron-builder 那种「固定 latest.yml 路径」的 generic 目录结构；实测仓库当前 0 个 Release
 * （/api/v5/…/releases 返回 []）。因此主进程必须先读元数据：
 *   1) 元数据里带 latest.yml ⇒ 用该资产父 URL 当 GenericProvider 的 base，下载/校验/安装全交回 electron-updater；
 *   2) 元数据里只有安装包 ⇒ 只能按版本号手动比对，下载交回浏览器。
 * 这一层只做「把不可信 JSON 收成可信结构 + 版本比较」，便于逐条单测钉死边界。
 *
 * 外部输入默认不可信：远端 JSON 的每个字段都按 unknown 读，非法条目一律丢弃而不是抛错
 * （抛错会让一条脏资产拖垮整次检查）。
 */

export interface AtomGitAsset {
  /** 资产文件名（用于识别 latest.yml 与安装包）；缺失时由 URL 末段回填 */
  name: string
  /** 资产下载地址（仅接受 http/https，避免 openExternal 被喂 file:/javascript: 等协议） */
  url: string
}

export interface AtomGitRelease {
  /** 从 tag 名解析出的语义化版本（不含前导 v） */
  version: string
  tag: string
  /** release 标题（可选，仅用于日志） */
  name?: string
  /** release 正文（当作发布说明展示） */
  notes?: string
  assets: AtomGitAsset[]
}

/** tag 里首个形如 2.5.7 / 2.5.7-beta.2 的片段：兼容 `MeowStarMap-Setup-2.5.6`、`v2.5.8`、`MeowStarMap2.5.7-Beta` */
const VERSION_IN_TAG = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)/

interface ParsedVersion {
  nums: [number, number, number]
  pre: string[] | null
}

/** 解析成 {3 段数字 + 可选预发布段}；非法（非 3 段 / 负数 / 非数字）返回 null */
function parseVersion(raw: string): ParsedVersion | null {
  const cleaned = raw.trim().replace(/^v/i, '')
  const dashIndex = cleaned.indexOf('-')
  const core = dashIndex >= 0 ? cleaned.slice(0, dashIndex) : cleaned
  const preText = dashIndex >= 0 ? cleaned.slice(dashIndex + 1) : ''
  const parts = core.split('.')
  if (parts.length !== 3) return null
  const nums = parts.map((p) => Number(p))
  if (nums.some((n) => !Number.isInteger(n) || n < 0)) return null
  return {
    nums: [nums[0], nums[1], nums[2]],
    pre: dashIndex >= 0 && preText.length > 0 ? preText.split('.') : null
  }
}

/** 预发布段比较：数字段按数值、字母段按字典序，数字 < 字母，段数少者更小（semver 口径） */
function comparePrerelease(a: string[], b: string[]): number {
  const max = Math.max(a.length, b.length)
  for (let i = 0; i < max; i += 1) {
    const left = a[i]
    const right = b[i]
    if (left === undefined) return -1
    if (right === undefined) return 1
    const leftNum = /^\d+$/.test(left)
    const rightNum = /^\d+$/.test(right)
    if (leftNum && rightNum) {
      const diff = Number(left) - Number(right)
      if (diff !== 0) return diff > 0 ? 1 : -1
      continue
    }
    if (leftNum !== rightNum) return leftNum ? -1 : 1
    if (left !== right) return left > right ? 1 : -1
  }
  return 0
}

/**
 * 语义化版本比较（-1 / 0 / 1）。任一侧不可解析时返回 0（视为相等 ⇒ 不提供更新），
 * 避免脏 tag 被当成「更高版本」推给用户。
 */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (left === null || right === null) return 0
  for (let i = 0; i < 3; i += 1) {
    const diff = left.nums[i] - right.nums[i]
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  // 稳定版 > 同号预发布版；同为预发布再逐段比
  if (left.pre === null && right.pre === null) return 0
  if (left.pre === null) return 1
  if (right.pre === null) return -1
  return comparePrerelease(left.pre, right.pre)
}

/** 从 tag 名里抽版本号；抽不到返回 null（该 release 直接跳过） */
export function extractVersion(tag: unknown): string | null {
  if (typeof tag !== 'string') return null
  const matched = VERSION_IN_TAG.exec(tag)
  return matched ? matched[1] : null
}

/** 仅接受可解析的 http/https 地址（其余协议一律丢弃） */
function toHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null
  } catch {
    return null
  }
}

/** URL 末段当文件名（元数据只给 browser_download_url、没给 name 时用） */
function fileNameOf(url: string): string {
  const pathname = new URL(url).pathname
  const last = pathname.slice(pathname.lastIndexOf('/') + 1)
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

function readAssets(raw: unknown): AtomGitAsset[] {
  if (!Array.isArray(raw)) return []
  const assets: AtomGitAsset[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const rec = item as Record<string, unknown>
    // browser_download_url 是 Gitee 风格主字段；其余两个只作兼容兜底
    const url = toHttpUrl(rec.browser_download_url ?? rec.download_url ?? rec.url)
    if (url === null) continue
    const name = typeof rec.name === 'string' && rec.name.length > 0 ? rec.name : fileNameOf(url)
    assets.push({ name, url })
  }
  return assets
}

/**
 * 把任意远端 JSON 收成可信 release 列表（已按版本倒序）：跳过 draft / prerelease / 非 semver tag。
 *
 * 兼容两种外形：裸数组（AtomGit `/api/v5/.../releases` 实测返回 `[]`）与 `{ data: [...] }` 包装。
 */
export function parseAtomGitReleases(json: unknown): AtomGitRelease[] {
  const list = Array.isArray(json)
    ? json
    : typeof json === 'object' && json !== null && Array.isArray((json as { data?: unknown }).data)
      ? ((json as { data: unknown[] }).data as unknown[])
      : []
  const releases: AtomGitRelease[] = []
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue
    const rec = item as Record<string, unknown>
    if (rec.draft === true || rec.prerelease === true) continue
    const tag = typeof rec.tag_name === 'string' ? rec.tag_name : ''
    const version = extractVersion(tag)
    if (version === null) continue
    releases.push({
      version,
      tag,
      ...(typeof rec.name === 'string' && rec.name.length > 0 ? { name: rec.name } : {}),
      ...(typeof rec.body === 'string' && rec.body.length > 0 ? { notes: rec.body } : {}),
      assets: readAssets(rec.assets ?? rec.attach_files)
    })
  }
  return releases.sort((a, b) => compareVersions(b.version, a.version))
}

/**
 * 版本最高的**稳定版**候选（空列表返回 null）。
 * 稳定口径与 electron-updater 的 allowPrerelease=false 对齐：带预发布后缀的版本不作为候选，
 * 以免稳定版客户端被推去装 beta 包（本仓历史 tag 多为 `-Beta`，故此处过滤而不是解析期丢弃，
 * 便于日志如实记录「源上只有预发布版」）。
 */
export function pickLatestStable(releases: AtomGitRelease[]): AtomGitRelease | null {
  return releases.find((it) => parseVersion(it.version)?.pre == null) ?? null
}

/** 平台对应的 channel 文件名（与 electron-updater 的 getChannelFilePrefix 口径一致） */
export function channelFileName(platform: NodeJS.Platform): string {
  return platform === 'darwin' ? 'latest-mac.yml' : 'latest.yml'
}

/**
 * 该 release 里 channel 文件（latest.yml / latest-mac.yml）的父 URL；没有返回 null。
 * 父 URL 就是 GenericProvider 的 base：yml 里 files[].url 是相对名，会基于它解析。
 */
export function channelBaseUrl(release: AtomGitRelease, channelFile: string): string | null {
  const wanted = channelFile.toLowerCase()
  const asset = release.assets.find((it) => it.name.toLowerCase() === wanted)
  if (!asset) return null
  const lastSlash = asset.url.lastIndexOf('/')
  if (lastSlash < 0) return null
  return asset.url.slice(0, lastSlash + 1)
}

/** 安装包地址：优先同名 Setup 包，其次首个 .exe，最后 null（由调用方回落到 releases 页） */
export function installerUrl(release: AtomGitRelease): string | null {
  const wanted = `meowstarmap-setup-${release.version}.exe`.toLowerCase()
  const exact = release.assets.find((it) => it.name.toLowerCase() === wanted)
  if (exact) return exact.url
  const exe = release.assets.find((it) => it.name.toLowerCase().endsWith('.exe'))
  return exe ? exe.url : null
}
