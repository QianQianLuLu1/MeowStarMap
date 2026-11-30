import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8')) as {
  scripts: Record<string, string>
}

describe('Electron 原生模块强制重建契约', () => {
  it('rebuild:electron 强制重建 better-sqlite3', () => {
    expect(pkg.scripts['rebuild:electron']).toBe('electron-rebuild --force --only better-sqlite3')
  })

  it.each(['dist', 'dist:win', 'dist:win:installer'])('%s 在打包前强制重建原生模块', (name) => {
    expect(pkg.scripts[name]).toMatch(/^npm run rebuild:electron && /)
  })
})
