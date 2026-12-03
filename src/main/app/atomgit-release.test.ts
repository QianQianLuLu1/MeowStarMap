/**
 * @layer L2
 * @module src/main/app/atomgit-release
 * @coverage AtomGit releases 元数据收敛（tag→版本、脏条目丢弃、channel 资产识别、安装包选取）与版本比较的边界
 * @dependencies 无（纯函数，零网络 / 零 electron）
 * @remarks 这段逻辑的失败代价是「脏数据被当成新版本推给用户」或「有新版却永远看不见」，
 *   故用例同时钉住两个方向：非法输入必须收敛而不是抛错；合法但不应提供的情况（预发布、非 semver tag）
 *   必须落到「无候选」。compareVersions 是自写比较器（semver 只是 electron-updater 的间接依赖，
 *   跨包 hoisting 不可靠），semver 规范里的预发布细则在此逐条覆盖。
 */
import { describe, it, expect } from 'vitest'
import {
  channelBaseUrl,
  channelFileName,
  compareVersions,
  extractVersion,
  installerUrl,
  parseAtomGitReleases,
  pickLatestStable
} from './atomgit-release'

/** Gitee/AtomGit 风格的 release 条目（字段名与 /api/v5 一致） */
function giteeRelease(input: {
  tag: string
  name?: string
  body?: string
  prerelease?: boolean
  draft?: boolean
  assets?: Array<{ name?: string; browser_download_url?: string }>
}): Record<string, unknown> {
  return {
    tag_name: input.tag,
    name: input.name ?? input.tag,
    body: input.body ?? '',
    prerelease: input.prerelease ?? false,
    draft: input.draft ?? false,
    assets: input.assets ?? []
  }
}

const BASE = 'https://atomgit.com/gcw_UrA9sdDn/MeowStarMap/releases/download'

describe('compareVersions —— semver 比较（含预发布细则）', () => {
  it('(正常) 主次版本号逐段比较', () => {
    expect(compareVersions('2.5.8', '2.5.7')).toBe(1)
    expect(compareVersions('2.5.7', '2.5.8')).toBe(-1)
    expect(compareVersions('2.6.0', '2.5.99')).toBe(1)
    expect(compareVersions('3.0.0', '2.9.9')).toBe(1)
    expect(compareVersions('2.5.7', '2.5.7')).toBe(0)
  })

  it('(边界) 前导 v 与大小写不敏感地视为同一版本号', () => {
    expect(compareVersions('v2.5.8', '2.5.7')).toBe(1)
    expect(compareVersions('V2.5.7', '2.5.7')).toBe(0)
  })

  it('(边界) 预发布版小于同号稳定版（allowPrerelease=false 的执行口径）', () => {
    expect(compareVersions('2.5.7-beta', '2.5.7')).toBe(-1)
    expect(compareVersions('2.5.7', '2.5.7-beta')).toBe(1)
    // 主版本更高的预发布仍然更大：2.5.8-beta > 2.5.7
    expect(compareVersions('2.5.8-beta', '2.5.7')).toBe(1)
  })

  it('(边界) 预发布段逐段比较：数字按数值、字母按字典序、段数少者更小', () => {
    expect(compareVersions('2.5.7-beta.2', '2.5.7-beta.10')).toBe(-1)
    expect(compareVersions('2.5.7-alpha', '2.5.7-beta')).toBe(-1)
    expect(compareVersions('2.5.7-beta', '2.5.7-beta.1')).toBe(-1)
    expect(compareVersions('2.5.7-beta.1', '2.5.7-beta')).toBe(1)
    expect(compareVersions('2.5.7-beta', '2.5.7-beta')).toBe(0)
  })

  it('(异常) 任一侧不可解析 ⇒ 返回 0（不得把脏 tag 判成更高版本）', () => {
    expect(compareVersions('abc', '2.5.7')).toBe(0)
    expect(compareVersions('2.5.7', '')).toBe(0)
    expect(compareVersions('2.5', '2.5.7')).toBe(0)
    expect(compareVersions('2.-1.7', '2.5.7')).toBe(0)
  })
})

describe('extractVersion —— 从 tag 抽版本号', () => {
  it('(正常) 兼容本仓三种历史 tag 形态', () => {
    expect(extractVersion('MeowStarMap-Setup-2.5.6')).toBe('2.5.6')
    expect(extractVersion('MeowStarMap2.5.7-Beta')).toBe('2.5.7-Beta')
    expect(extractVersion('NikkiGallery2.5.5-beta')).toBe('2.5.5-beta')
    expect(extractVersion('v2.5.8')).toBe('2.5.8')
  })

  it('(边界) 无版本号的 tag / 非字符串输入 ⇒ null', () => {
    expect(extractVersion('NikkiGallery')).toBeNull()
    expect(extractVersion('')).toBeNull()
    expect(extractVersion(undefined)).toBeNull()
    expect(extractVersion(2026)).toBeNull()
  })
})

describe('parseAtomGitReleases —— 不可信 JSON 收敛', () => {
  it('(正常) 解析资产并按版本倒序', () => {
    const parsed = parseAtomGitReleases([
      giteeRelease({
        tag: 'MeowStarMap-Setup-2.5.6',
        body: '旧版说明',
        assets: [
          { name: 'MeowStarMap-Setup-2.5.6.exe', browser_download_url: `${BASE}/2.5.6/a.exe` }
        ]
      }),
      giteeRelease({
        tag: 'v2.5.8',
        name: '2.5.8',
        body: '新版本说明',
        assets: [
          { name: 'latest.yml', browser_download_url: `${BASE}/2.5.8/latest.yml` },
          { name: 'MeowStarMap-Setup-2.5.8.exe', browser_download_url: `${BASE}/2.5.8/b.exe` }
        ]
      })
    ])

    expect(parsed.map((it) => it.version)).toEqual(['2.5.8', '2.5.6'])
    expect(parsed[0].notes).toBe('新版本说明')
    expect(parsed[0].name).toBe('2.5.8')
    expect(parsed[0].assets).toHaveLength(2)
  })

  it('(正常) 兼容 { data: [] } 包装与 attach_files / download_url 兜底字段', () => {
    const parsed = parseAtomGitReleases({
      data: [
        {
          tag_name: '2.5.8',
          attach_files: [{ name: 'latest.yml', download_url: `${BASE}/2.5.8/latest.yml` }]
        }
      ]
    })
    expect(parsed).toHaveLength(1)
    expect(parsed[0].assets).toEqual([{ name: 'latest.yml', url: `${BASE}/2.5.8/latest.yml` }])
  })

  it('(异常) draft / prerelease 标记 / 非 semver tag 一律跳过', () => {
    const parsed = parseAtomGitReleases([
      giteeRelease({ tag: '2.5.8', draft: true }),
      giteeRelease({ tag: '2.5.9', prerelease: true }),
      giteeRelease({ tag: 'NikkiGallery' }),
      giteeRelease({ tag: '2.5.7' })
    ])
    expect(parsed.map((it) => it.version)).toEqual(['2.5.7'])
  })

  it('(异常) 非 http(s) 资产地址被丢弃（防 openExternal 被喂 file:/javascript:）', () => {
    const parsed = parseAtomGitReleases([
      giteeRelease({
        tag: '2.5.8',
        assets: [
          { name: 'evil.exe', browser_download_url: 'file:///C:/Windows/System32/cmd.exe' },
          { name: 'js.exe', browser_download_url: 'javascript:alert(1)' },
          { name: 'ok.exe', browser_download_url: `${BASE}/2.5.8/ok.exe` }
        ]
      })
    ])
    expect(parsed[0].assets).toEqual([{ name: 'ok.exe', url: `${BASE}/2.5.8/ok.exe` }])
  })

  it('(边界) 只给 URL 不给 name 时用 URL 末段回填（含百分号编码）', () => {
    const parsed = parseAtomGitReleases([
      giteeRelease({
        tag: '2.5.8',
        assets: [{ browser_download_url: `${BASE}/2.5.8/%E5%AE%89%E8%A3%85.exe` }]
      })
    ])
    expect(parsed[0].assets[0].name).toBe('安装.exe')
  })

  it('(异常) 非对象 / null / 字符串输入 ⇒ 空列表而不是抛错', () => {
    expect(parseAtomGitReleases(null)).toEqual([])
    expect(parseAtomGitReleases('[]')).toEqual([])
    expect(parseAtomGitReleases({ data: 'nope' })).toEqual([])
    expect(parseAtomGitReleases([null, 1, 'x'])).toEqual([])
  })
})

describe('pickLatestStable —— 稳定版候选', () => {
  it('(正常) 跳过预发布，取最高的稳定版', () => {
    const parsed = parseAtomGitReleases([
      giteeRelease({ tag: '2.5.9-beta' }),
      giteeRelease({ tag: '2.5.8' }),
      giteeRelease({ tag: '2.5.7' })
    ])
    expect(pickLatestStable(parsed)?.version).toBe('2.5.8')
  })

  it('(边界) 只有预发布 / 空列表 ⇒ null', () => {
    expect(pickLatestStable(parseAtomGitReleases([giteeRelease({ tag: '2.5.9-beta' })]))).toBeNull()
    expect(pickLatestStable([])).toBeNull()
  })
})

describe('channelFileName / channelBaseUrl', () => {
  it('(正常) 平台对应文件名与 electron-updater 口径一致', () => {
    expect(channelFileName('win32')).toBe('latest.yml')
    expect(channelFileName('linux')).toBe('latest.yml')
    expect(channelFileName('darwin')).toBe('latest-mac.yml')
  })

  it('(正常) 命中 channel 资产时返回其父 URL（GenericProvider 的 base）', () => {
    const parsed = parseAtomGitReleases([
      giteeRelease({
        tag: '2.5.8',
        assets: [
          { name: 'latest.yml', browser_download_url: `${BASE}/2.5.8/latest.yml` },
          { name: 'MeowStarMap-Setup-2.5.8.exe', browser_download_url: `${BASE}/2.5.8/a.exe` }
        ]
      })
    ])
    expect(channelBaseUrl(parsed[0], 'latest.yml')).toBe(`${BASE}/2.5.8/`)
  })

  it('(边界) 资产名大小写不敏感；无 channel 资产 ⇒ null', () => {
    const withUpper = parseAtomGitReleases([
      giteeRelease({
        tag: '2.5.8',
        assets: [{ name: 'LATEST.YML', browser_download_url: `${BASE}/2.5.8/LATEST.YML` }]
      })
    ])
    expect(channelBaseUrl(withUpper[0], 'latest.yml')).toBe(`${BASE}/2.5.8/`)

    const withoutChannel = parseAtomGitReleases([
      giteeRelease({
        tag: '2.5.8',
        assets: [{ name: 'a.exe', browser_download_url: `${BASE}/2.5.8/a.exe` }]
      })
    ])
    expect(channelBaseUrl(withoutChannel[0], 'latest.yml')).toBeNull()
  })
})

describe('installerUrl —— 下载兜底地址', () => {
  it('(正常) 优先同名 Setup 包（大小写不敏感）', () => {
    const parsed = parseAtomGitReleases([
      giteeRelease({
        tag: '2.5.8',
        assets: [
          { name: 'other.exe', browser_download_url: `${BASE}/2.5.8/other.exe` },
          {
            name: 'meowstarmap-setup-2.5.8.exe',
            browser_download_url: `${BASE}/2.5.8/setup.exe`
          }
        ]
      })
    ])
    expect(installerUrl(parsed[0])).toBe(`${BASE}/2.5.8/setup.exe`)
  })

  it('(边界) 无同名包时退回首个 .exe；连 .exe 都没有 ⇒ null（调用方回落 releases 页）', () => {
    const fallback = parseAtomGitReleases([
      giteeRelease({
        tag: '2.5.8',
        assets: [
          { name: 'readme.txt', browser_download_url: `${BASE}/2.5.8/readme.txt` },
          { name: 'MeowStarMap-2.5.8.exe', browser_download_url: `${BASE}/2.5.8/a.exe` }
        ]
      })
    ])
    expect(installerUrl(fallback[0])).toBe(`${BASE}/2.5.8/a.exe`)

    const noExe = parseAtomGitReleases([
      giteeRelease({
        tag: '2.5.8',
        assets: [{ name: 'readme.txt', browser_download_url: `${BASE}/2.5.8/readme.txt` }]
      })
    ])
    expect(installerUrl(noExe[0])).toBeNull()
  })
})
