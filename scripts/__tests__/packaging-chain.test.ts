import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeUnpackedManifest } from '../unpacked-manifest.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>
}
const workflow = fs.readFileSync(path.join(root, '.github/workflows/build.yml'), 'utf8')

describe('发布链契约', () => {
  it.each(['dist', 'dist:win', 'dist:win:installer'])('%s 必须经过打包前检查', (name) => {
    expect(pkg.scripts[name]).toContain('npm run pre-dist-check')
  })

  it('完整 Windows 链必须经过 asar 校验，严格发布校验在安装器生成后执行', () => {
    expect(pkg.scripts['dist:win']).toContain('npm run verify:dist')
    expect(pkg.scripts['dist:win']).not.toContain('npm run verify:release')
  })

  it('E2E 副本写入诊断文件时 canonical 树哈希不变且日志保留', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-isolation-'))
    try {
      const canonical = path.join(temp, 'release/win-unpacked')
      const copy = path.join(temp, 'copy/win-unpacked')
      fs.mkdirSync(path.join(canonical, 'resources'), { recursive: true })
      fs.writeFileSync(path.join(canonical, 'resources/app.asar'), 'asar')
      fs.cpSync(canonical, copy, { recursive: true })
      const before = computeUnpackedManifest(canonical)
      fs.mkdirSync(path.join(copy, 'Diagnostics'), { recursive: true })
      fs.writeFileSync(path.join(copy, 'Diagnostics/diag.log'), 'kept')
      fs.writeFileSync(path.join(copy, 'install-manifest.json'), '{}')
      expect(computeUnpackedManifest(canonical)).toEqual(before)
      expect(computeUnpackedManifest(copy).unpackedTreeSha256).not.toBe(before.unpackedTreeSha256)
      expect(fs.readFileSync(path.join(copy, 'Diagnostics/diag.log'), 'utf8')).toBe('kept')
    } finally {
      fs.rmSync(temp, { recursive: true, force: true })
    }
  })

  it('CI 必须在发布前与 E2E 后校验 canonical 树', () => {
    expect(workflow).toContain('npm run verify:release')
    expect(workflow).toContain('MEOWSTARMAP_E2E_PACKAGED_DIR: .cache/e2e-packaged/win-unpacked')
    expect(workflow).toContain('Verify canonical release tree remains unchanged')
    expect(workflow.indexOf('npm run verify:release')).toBeLessThan(
      workflow.indexOf('Publish GitHub Release')
    )
  })
})
