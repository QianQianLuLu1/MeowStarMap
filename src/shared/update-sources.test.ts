import { describe, expect, it } from 'vitest'
import {
  ATOMGIT_RELEASES_API,
  UPDATE_SOURCE_DEFAULT,
  UPDATE_SOURCE_IDS,
  UPDATE_SOURCE_RELEASES_URL,
  UPDATE_SOURCE_REPOSITORY,
  normalizeUpdateSource
} from './update-sources'

/**
 * 更新源单一真相源的契约测试。
 *
 * 要钉住的是「双源不要各写一份常量」这条约束：表一旦缺项，主进程会拿 undefined 拼地址、
 * 渲染层会跳到 undefined 页；非法值一旦流进 provider 解析，两个源都不匹配且用户看不到原因。
 */
describe('更新源常量表', () => {
  it('(正常) 默认源为 AtomGit，且枚举顺序以 AtomGit 打头（UI 默认选中同源）', () => {
    expect(UPDATE_SOURCE_DEFAULT).toBe('atomgit')
    expect(UPDATE_SOURCE_IDS[0]).toBe('atomgit')
    expect([...UPDATE_SOURCE_IDS].sort()).toEqual(['atomgit', 'github'])
  })

  it('(正常) 两源的 releases 页与仓库坐标齐备且互不相同', () => {
    for (const source of UPDATE_SOURCE_IDS) {
      expect(UPDATE_SOURCE_RELEASES_URL[source]).toMatch(/^https:\/\/\S+\/releases$/)
      expect(UPDATE_SOURCE_REPOSITORY[source].repo).toBe('MeowStarMap')
      expect(UPDATE_SOURCE_REPOSITORY[source].owner.length).toBeGreaterThan(0)
    }
    expect(UPDATE_SOURCE_RELEASES_URL.atomgit).not.toBe(UPDATE_SOURCE_RELEASES_URL.github)
    expect(UPDATE_SOURCE_REPOSITORY.atomgit.owner).not.toBe(UPDATE_SOURCE_REPOSITORY.github.owner)
  })

  it('(正常) AtomGit 元数据地址为 https，且与仓库坐标同源', () => {
    expect(ATOMGIT_RELEASES_API).toMatch(/^https:\/\/atomgit\.com\/api\/v5\/repos\//)
    expect(ATOMGIT_RELEASES_API).toContain(`/${UPDATE_SOURCE_REPOSITORY.atomgit.owner}/`)
    expect(ATOMGIT_RELEASES_API).toContain(`/${UPDATE_SOURCE_REPOSITORY.atomgit.repo}/releases`)
  })
})

describe('normalizeUpdateSource 外部输入收敛', () => {
  it('(正常) 合法枚举值原样保留', () => {
    expect(normalizeUpdateSource('atomgit')).toBe('atomgit')
    expect(normalizeUpdateSource('github')).toBe('github')
  })

  it('(异常) 历史脏值 / 大小写 / 空白一律回落默认源，不抛错', () => {
    expect(normalizeUpdateSource('gitee')).toBe('atomgit')
    expect(normalizeUpdateSource('GitHub')).toBe('atomgit')
    expect(normalizeUpdateSource(' github ')).toBe('atomgit')
    expect(normalizeUpdateSource('')).toBe('atomgit')
  })

  it('(边界) 非字符串与空值回落默认源（手改 DB / 旧版本写入的类型漂移）', () => {
    expect(normalizeUpdateSource(undefined)).toBe('atomgit')
    expect(normalizeUpdateSource(null)).toBe('atomgit')
    expect(normalizeUpdateSource(42)).toBe('atomgit')
    expect(normalizeUpdateSource({ source: 'github' })).toBe('atomgit')
    expect(normalizeUpdateSource(['github'])).toBe('atomgit')
  })
})
