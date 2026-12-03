/**
 * 更新源单一真相源（主进程 / preload / 渲染层共用）。
 *
 * 为什么上移到 shared：主进程要按源解析 provider 与元数据地址，渲染层要按源拼 releases 页 URL。
 * 此前 UpdateDialog 与 about-sections 各自抄了一份 GITHUB_URL，加第二个源后必然漂移
 * （UI 显示 AtomGit 却跳 GitHub 这类不一致，只能在运行时才被用户发现）。
 */

export type UpdateSource = 'github' | 'atomgit'

/** 呈现顺序：AtomGit 在前 = 默认源（用户裁决 2026-12-03） */
export const UPDATE_SOURCE_IDS = ['atomgit', 'github'] as const

/** 默认更新源 */
export const UPDATE_SOURCE_DEFAULT: UpdateSource = 'atomgit'

/**
 * 各源的 releases 页：更新弹窗「跳转官网」、检查更新异常兜底、手动下载分支的落点。
 * 注意与仓库主页（https://github.com/QianQianLuLu1/MeowStarMap）区分——这里要的是能直接下包的页面。
 */
export const UPDATE_SOURCE_RELEASES_URL: Record<UpdateSource, string> = {
  github: 'https://github.com/QianQianLuLu1/MeowStarMap/releases',
  atomgit: 'https://atomgit.com/gcw_UrA9sdDn/MeowStarMap/releases'
}

/** 各源仓库坐标：GitHub 作 GitHubProvider 的 owner/repo，AtomGit 作元数据地址与日志标识 */
export const UPDATE_SOURCE_REPOSITORY: Record<UpdateSource, { owner: string; repo: string }> = {
  github: { owner: 'QianQianLuLu1', repo: 'MeowStarMap' },
  atomgit: { owner: 'gcw_UrA9sdDn', repo: 'MeowStarMap' }
}

/**
 * AtomGit releases 元数据地址（Gitee 风格的 /api/v5，匿名可读）。
 * 2026-12-03 实测：返回 `[]`（仓库有 12 个 tag、0 个 Release），故当前只能落到「源未就绪」。
 */
export const ATOMGIT_RELEASES_API =
  'https://atomgit.com/api/v5/repos/gcw_UrA9sdDn/MeowStarMap/releases'

/**
 * 外部输入一律收敛：非枚举值（历史脏设置、手改 DB、旧版本写入）回落默认源，
 * 绝不让非法值流进 provider 解析（否则会静默走到「两个源都不匹配」的分支）。
 */
export function normalizeUpdateSource(value: unknown): UpdateSource {
  return value === 'github' || value === 'atomgit' ? value : UPDATE_SOURCE_DEFAULT
}
