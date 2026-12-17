import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadAppIcon, resolveAppIconCandidates } from './app-icon'

const roots: string[] = []

function makeRuntime(isPackaged: boolean) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-app-icon-'))
  roots.push(root)
  const icons = path.join(root, 'resources/icons')
  fs.mkdirSync(icons, { recursive: true })
  for (const name of ['icon.ico', 'app-256.png', 'app-64.png']) {
    fs.writeFileSync(path.join(icons, name), name)
  }
  return {
    root,
    icons,
    runtime: {
      isPackaged,
      resourcesPath: path.join(root, 'resources'),
      appPath: root,
      mainDir: path.join(root, 'out/main')
    }
  }
}

afterEach(() => {
  while (roots.length > 0) fs.rmSync(roots.pop()!, { recursive: true, force: true })
})

describe('应用图标路径解析与降级', () => {
  it('打包态优先加载 ICO，并去重候选路径', () => {
    const { icons, runtime } = makeRuntime(true)
    const candidates = resolveAppIconCandidates(runtime)
    expect(candidates).toEqual([
      path.join(icons, 'icon.ico'),
      path.join(icons, 'app-256.png'),
      path.join(icons, 'app-64.png')
    ])

    const createImage = vi.fn((candidate: string) => ({ isEmpty: () => false, candidate }))
    const loaded = loadAppIcon(runtime, createImage)
    expect(loaded?.path).toBe(path.join(icons, 'icon.ico'))
    expect(createImage).toHaveBeenCalledTimes(1)
  })

  it('ICO 为空或解码抛错时回退 PNG，256 PNG 也无效时继续回退 64 PNG', () => {
    const { icons, runtime } = makeRuntime(true)
    const createImage = vi.fn((candidate: string) => {
      if (candidate.endsWith('.ico')) return { isEmpty: () => true }
      if (candidate.endsWith('app-256.png')) throw new Error('decode failed')
      return { isEmpty: () => false }
    })
    const loaded = loadAppIcon(runtime, createImage)
    expect(loaded?.path).toBe(path.join(icons, 'app-64.png'))
    expect(createImage).toHaveBeenCalledTimes(3)
  })

  it('全部候选缺失或无效时返回 null 而不抛错', () => {
    const { runtime } = makeRuntime(true)
    const loaded = loadAppIcon(runtime, () => ({ isEmpty: () => true }))
    expect(loaded).toBeNull()

    fs.rmSync(path.join(runtime.resourcesPath, 'icons'), { recursive: true, force: true })
    expect(loadAppIcon(runtime, () => ({ isEmpty: () => false }))).toBeNull()
  })

  it('开发态兼容 out/main 与 appPath 两种图标根目录', () => {
    const { root, icons, runtime } = makeRuntime(false)
    const candidates = resolveAppIconCandidates({
      ...runtime,
      appPath: path.join(root, 'other-root')
    })
    expect(candidates).toHaveLength(6)
    expect(candidates[0]).toBe(path.join(icons, 'icon.ico'))
    expect(candidates[3]).toBe(path.join(root, 'other-root/resources/icons/icon.ico'))
  })
})