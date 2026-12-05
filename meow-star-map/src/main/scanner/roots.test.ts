import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { detectRootCandidates, normalizeGameRoot, resolveScanChannels } from './roots'

let base = ''

beforeAll(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-roots-'))
  fs.mkdirSync(path.join(base, 'game', 'X6Game', 'Saved', 'GamePlayPhotos', '100234567'), {
    recursive: true
  })
  fs.mkdirSync(path.join(base, 'game', 'X6Game', 'ScreenShot'), { recursive: true })
  fs.mkdirSync(path.join(base, 'imports'), { recursive: true })
})

afterAll(() => {
  fs.rmSync(base, { recursive: true, force: true })
})

describe('扫描根发现与通道编排', () => {
  it('X6Game 目录或本身归一到游戏根', () => {
    const gameRoot = path.join(base, 'game')
    expect(normalizeGameRoot(gameRoot)).toBe(gameRoot)
    expect(normalizeGameRoot(path.join(gameRoot, 'X6Game'))).toBe(gameRoot)
    expect(normalizeGameRoot(path.join(base, 'imports'))).toBeNull()
  })

  it('自定义导入目录保留为可扫描根', async () => {
    const imports = path.join(base, 'imports')
    const candidates = await detectRootCandidates([imports], { includeRegistry: false })
    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({ path: imports, source: 'custom', exists: true })
  })

  it('游戏根解析出官方相册与次级通道', () => {
    const resolved = resolveScanChannels([path.join(base, 'game')])
    const kinds = resolved.channels.map((channel) => channel.kind).sort()
    expect(kinds).toEqual(['official', 'secondary'])
    const official = resolved.channels.find((channel) => channel.kind === 'official')
    expect(official?.exempt).toBe(true)
    const secondary = resolved.channels.find((channel) => channel.kind === 'secondary')
    expect(secondary?.applyFilters).toBe(true)
    expect(resolved.missingRoots).toEqual([])
  })

  it('非游戏目录按用户文件通道扫描', () => {
    const resolved = resolveScanChannels([path.join(base, 'imports')])
    expect(resolved.channels).toEqual([
      { path: path.join(base, 'imports'), kind: 'custom', exempt: false, applyFilters: false }
    ])
  })

  it('不存在的根记入 missing', () => {
    const missing = path.join(base, 'nope')
    const resolved = resolveScanChannels([missing])
    expect(resolved.channels).toEqual([])
    expect(resolved.missingRoots).toEqual([missing])
  })
})
