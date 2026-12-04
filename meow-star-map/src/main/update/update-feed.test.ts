import { describe, expect, it } from 'vitest'
import { compareVersions, parseUpdateFeed } from './update-feed'

const SHA = Buffer.alloc(64, 7).toString('base64')

const yml = [
  'version: 0.2.0',
  'files:',
  '  - url: MeowStarMap-Installer-0.2.0.exe',
  `    sha512: ${SHA}`,
  '    size: 123456',
  'path: MeowStarMap-Installer-0.2.0.exe',
  `sha512: ${SHA}`,
  "releaseDate: '2026-12-04T00:00:00.000Z'",
  ''
].join('\n')

describe('parseUpdateFeed', () => {
  it('解析 electron-updater 兼容的 latest.yml 并补全相对地址', () => {
    const feed = parseUpdateFeed(yml, 'https://example.com/releases/latest.yml')
    expect(feed.version).toBe('0.2.0')
    expect(feed.file.url).toBe('https://example.com/releases/MeowStarMap-Installer-0.2.0.exe')
    expect(feed.file.size).toBe(123456)
    expect(feed.releaseDate).toBe('2026-12-04T00:00:00.000Z')
  })

  it('同样接受 JSON 元数据', () => {
    const json = JSON.stringify({
      version: '0.2.0',
      files: [{ url: 'https://example.com/a.exe', sha512: SHA, size: 10 }]
    })
    const feed = parseUpdateFeed(json, 'https://example.com/feed.json')
    expect(feed.file.url).toBe('https://example.com/a.exe')
  })

  it('拒绝 http 下载地址', () => {
    const bad = JSON.stringify({
      version: '0.2.0',
      files: [{ url: 'http://example.com/a.exe', sha512: SHA, size: 10 }]
    })
    expect(() => parseUpdateFeed(bad, 'https://example.com/feed.json')).toThrow(/https/)
  })

  it('拒绝非法版本与空文件列表', () => {
    expect(() =>
      parseUpdateFeed('version: next\nfiles: []\n', 'https://example.com/latest.yml')
    ).toThrow()
  })
})

describe('compareVersions', () => {
  it('按 semver 数值比较', () => {
    expect(compareVersions('0.2.0', '0.1.9')).toBe(1)
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0)
    expect(compareVersions('1.0.0', '1.0.1')).toBe(-1)
    expect(compareVersions('0.10.0', '0.9.9')).toBe(1)
  })

  it('预发布版小于同号正式版', () => {
    expect(compareVersions('0.2.0-beta.1', '0.2.0')).toBe(-1)
    expect(compareVersions('0.2.0', '0.2.0-rc.1')).toBe(1)
  })
})
