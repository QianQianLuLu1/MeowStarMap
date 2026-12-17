import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import sharp from 'sharp'
import {
  buildBrandIcons,
  checkBrandIcons,
  parseIcoFrames
} from './build-icons.mjs'

const CLIENT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MASTER = 'resources/icons/icon-master.png'
const temporaryRoots: string[] = []

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-icons-test-'))
  fs.mkdirSync(path.join(root, 'resources/icons'), { recursive: true })
  fs.copyFileSync(path.join(CLIENT_ROOT, MASTER), path.join(root, MASTER))
  temporaryRoots.push(root)
  return root
}

afterEach(() => {
  while (temporaryRoots.length > 0) {
    const root = temporaryRoots.pop()
    if (root) fs.rmSync(root, { recursive: true, force: true })
  }
})

describe('应用图标生成与清单校验', () => {
  it('从真源生成全部 PNG、七帧 ICO、Tauri 镜像和 favicon', async () => {
    const root = makeRoot()
    const manifest = await buildBrandIcons(root)

    expect(Object.keys(manifest.files)).toHaveLength(15)
    expect(manifest.icoFrames).toEqual([16, 24, 32, 48, 64, 128, 256])

    const ico = fs.readFileSync(path.join(root, 'resources/icons/icon.ico'))
    expect(parseIcoFrames(ico).map((frame) => frame.size).sort((a, b) => a - b)).toEqual([
      16, 24, 32, 48, 64, 128, 256
    ])

    for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) {
      const metadata = await sharp(path.join(root, `resources/icons/app-${size}.png`)).metadata()
      expect([metadata.width, metadata.height]).toEqual([size, size])
    }

    const favicon = fs.readFileSync(path.join(root, 'installer/public/favicon.ico'))
    expect(favicon.equals(ico)).toBe(true)
    await expect(checkBrandIcons(root)).resolves.toMatchObject({
      source: MASTER
    })
  })

  it('拦截缺失、被篡改或陈旧的生成物，并能重新生成恢复', async () => {
    const root = makeRoot()
    await buildBrandIcons(root)

    const target = path.join(root, 'resources/icons/app-32.png')
    fs.writeFileSync(target, Buffer.from('stale'))
    await expect(checkBrandIcons(root)).rejects.toThrow(/已被修改|陈旧/)

    await buildBrandIcons(root)
    fs.rmSync(path.join(root, 'installer/public/favicon.ico'))
    await expect(checkBrandIcons(root)).rejects.toThrow(/缺少图标生成物/)

    await buildBrandIcons(root)
    await expect(checkBrandIcons(root)).resolves.toBeTruthy()
  })

  it('真源缺失、非正方形或损坏时报错且不覆盖旧产物', async () => {
    const missing = makeRoot()
    fs.rmSync(path.join(missing, MASTER))
    await expect(buildBrandIcons(missing)).rejects.toThrow(/缺少图标真源/)

    const square = makeRoot()
    await buildBrandIcons(square)
    const before = fs.readFileSync(path.join(square, 'resources/icons/app-32.png'))
    await sharp({
      create: { width: 512, height: 256, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } }
    })
      .png()
      .toFile(path.join(square, MASTER))
    await expect(buildBrandIcons(square)).rejects.toThrow(/必须是正方形/)
    expect(fs.readFileSync(path.join(square, 'resources/icons/app-32.png')).equals(before)).toBe(true)

    const corrupt = makeRoot()
    fs.writeFileSync(path.join(corrupt, MASTER), 'not-a-png')
    await expect(buildBrandIcons(corrupt)).rejects.toThrow(/无法解码/)
  })

  it('仓库内生成物与当前真源保持一致', async () => {
    await expect(checkBrandIcons(CLIENT_ROOT)).resolves.toMatchObject({ icoFrames: [16, 24, 32, 48, 64, 128, 256] })
  })
})