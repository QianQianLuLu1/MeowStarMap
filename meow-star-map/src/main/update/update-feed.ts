import { z } from 'zod'
import { parse as parseYaml } from 'yaml'

const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
/** electron-updater 约定：sha512 为 base64（64 字节 → 88 字符） */
const SHA512_BASE64 = z
  .string()
  .regex(/^[A-Za-z0-9+/]{40,}={0,2}$/, 'sha512 必须是 base64 编码')
const MAX_FILE_BYTES = 1_073_741_824

const feedFileSchema = z.object({
  url: z.string().min(1).max(2048),
  sha512: SHA512_BASE64,
  size: z.number().int().positive().max(MAX_FILE_BYTES)
})

const feedSchema = z.object({
  version: z.string().regex(VERSION_PATTERN, '版本号格式非法'),
  releaseDate: z.string().max(100).optional(),
  releaseNotes: z.string().max(20000).optional(),
  files: z.array(feedFileSchema).min(1).max(16)
})

export interface UpdateFile {
  url: string
  sha512: string
  size: number
}

export interface UpdateFeed {
  version: string
  releaseDate?: string
  notes?: string
  file: UpdateFile
}

/** 只允许无凭据、非本机的 https 地址 */
export function assertHttpsUrl(raw: string, base?: string): URL {
  let url: URL
  try {
    url = new URL(raw, base)
  } catch {
    throw new Error(`更新地址非法: ${raw}`)
  }
  const host = url.hostname.toLowerCase()
  if (
    url.protocol !== 'https:' ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.hash.length > 0 ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1'
  ) {
    throw new Error(`更新地址必须是公开 https 地址: ${raw}`)
  }
  return url
}

/** latest.yml / latest.json 都能解析（先按 JSON，失败再按 YAML） */
export function parseUpdateFeed(text: string, feedUrl: string): UpdateFeed {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    try {
      raw = parseYaml(body)
    } catch {
      throw new Error('更新元数据不是合法的 YAML/JSON')
    }
  }
  const parsed = feedSchema.safeParse(raw)
  if (!parsed.success) {
    throw new Error(`更新元数据格式非法: ${z.prettifyError(parsed.error)}`)
  }
  const feed = parsed.data
  const file = feed.files[0]
  if (!file) throw new Error('更新元数据缺少文件条目')
  return {
    version: feed.version,
    releaseDate: feed.releaseDate,
    notes: feed.releaseNotes,
    file: {
      url: assertHttpsUrl(file.url, feedUrl).toString(),
      sha512: file.sha512,
      size: file.size
    }
  }
}

function splitVersion(version: string): { core: number[]; pre: string | null } {
  const [main = ''] = version.split('+')
  const dash = main.indexOf('-')
  const core = (dash === -1 ? main : main.slice(0, dash)).split('.').map(Number)
  return { core, pre: dash === -1 ? null : main.slice(dash + 1) }
}

/** 语义化版本比较；预发布版小于同号正式版 */
export function compareVersions(a: string, b: string): number {
  const left = splitVersion(a)
  const right = splitVersion(b)
  for (let i = 0; i < 3; i++) {
    const diff = (left.core[i] ?? 0) - (right.core[i] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  if (left.pre === right.pre) return 0
  if (left.pre === null) return 1
  if (right.pre === null) return -1
  return left.pre > right.pre ? 1 : -1
}
