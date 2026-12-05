import { z } from 'zod'
import { assertHttpsUrl } from './update-feed'

/** AtomGit（GitCode 底座）发布坐标 */
export const ATOMGIT_OWNER = 'gcw_UrA9sdDn'
export const ATOMGIT_REPO = 'MeowStarMap'
export const ATOMGIT_API_BASE = 'https://gitcode.com/api/v5'

/** 发布资产里优先取用的更新元数据文件名 */
export const ATOMGIT_FEED_ASSETS = ['latest.yml', 'latest.json', 'latest-installer.yml'] as const

const releaseSchema = z.object({
  tag_name: z.string().optional(),
  name: z.string().optional(),
  assets: z
    .array(
      z.object({
        name: z.string(),
        browser_download_url: z.string().optional(),
        url: z.string().optional()
      })
    )
    .default([])
})

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

/**
 * 解析内置 AtomGit 源的最新发布元数据地址。
 * 尚未发布过 Release 时返回 null（属于正常状态，不是错误）。
 */
export async function resolveAtomGitFeedUrl(fetchImpl: FetchLike): Promise<string | null> {
  const api = `${ATOMGIT_API_BASE}/repos/${ATOMGIT_OWNER}/${ATOMGIT_REPO}/releases/latest`
  const response = await fetchImpl(api, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(15000)
  })
  if (response.status === 404 || response.status === 400) return null
  if (!response.ok) {
    throw new Error(`AtomGit 发布查询失败（HTTP ${response.status}）`)
  }
  const parsed = releaseSchema.safeParse(await response.json())
  if (!parsed.success) {
    throw new Error('AtomGit 发布数据格式非法')
  }
  for (const wanted of ATOMGIT_FEED_ASSETS) {
    const asset = parsed.data.assets.find((item) => item.name === wanted)
    const raw = asset?.browser_download_url ?? asset?.url
    if (raw) return assertHttpsUrl(raw).toString()
  }
  return null
}
