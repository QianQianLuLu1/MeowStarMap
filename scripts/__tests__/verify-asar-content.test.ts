import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { parseAsarHeader, verifyAsarContent } from '../verify-asar-content'

const require_ = createRequire(import.meta.url)
const hostFs = require_('fs') as typeof fs
const hostPath = require_('path') as typeof path
const hostOs = require_('os') as typeof os
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) hostFs.rmSync(root, { recursive: true, force: true })
})

function fixture() {
  const root = hostFs.mkdtempSync(hostPath.join(hostOs.tmpdir(), 'asar-content-'))
  roots.push(root)
  const write = (relative: string, content: string) => {
    const file = hostPath.join(root, relative)
    hostFs.mkdirSync(hostPath.dirname(file), { recursive: true })
    hostFs.writeFileSync(file, content)
  }
  write('package.json', JSON.stringify({ version: '2.5.7', main: 'dist/main/main/app/index.js' }))
  write(
    'package-lock.json',
    JSON.stringify({ version: '2.5.7', packages: { '': { version: '2.5.7' } } })
  )
  write('src/renderer/preview/mock/database-mock.ts', "getVersion: async () => '2.5.7'")
  write('release/latest.yml', 'version: 2.5.7\n')
  write('LICENSE', 'license')
  write('THIRD_PARTY_NOTICES', 'notices')
  write('dist/main/package.json', JSON.stringify({ type: 'commonjs' }))
  write('dist/main/main/app/index.js', 'main')
  write('dist/main/main/preload.js', 'preload')
  for (const worker of ['scanner', 'media', 'thumbnail', 'video', 'database', 'decryption']) {
    write(`dist/main/main/app/${worker}-worker.js`, worker)
  }
  write('dist/renderer/index.html', '<script type="module" src="./assets/index-test.js"></script>')
  write('dist/renderer/assets/index-test.js', 'renderer')
  hostFs.mkdirSync(hostPath.join(root, 'app'), { recursive: true })
  hostFs.cpSync(hostPath.join(root, 'dist'), hostPath.join(root, 'app/dist'), { recursive: true })
  hostFs.copyFileSync(hostPath.join(root, 'package.json'), hostPath.join(root, 'app/package.json'))
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES']) {
    hostFs.copyFileSync(hostPath.join(root, file), hostPath.join(root, 'app', file))
  }
  const files: Record<string, unknown> = {}
  const chunks: Buffer[] = []
  let offset = 0
  const pack = (dir: string, prefix = ''): unknown => {
    const node: Record<string, unknown> = {}
    for (const entry of hostFs.readdirSync(dir).sort()) {
      const full = hostPath.join(dir, entry)
      const relative = prefix ? `${prefix}/${entry}` : entry
      if (hostFs.statSync(full).isDirectory()) node[entry] = pack(full, relative)
      else {
        const content = hostFs.readFileSync(full)
        node[entry] = { size: content.length, offset: String(offset) }
        chunks.push(content)
        offset += content.length
      }
    }
    return { files: node }
  }
  Object.assign(
    files,
    (pack(hostPath.join(root, 'app')) as { files: Record<string, unknown> }).files
  )
  const json = Buffer.from(JSON.stringify({ files }))
  const header = Buffer.alloc(16)
  header.writeUInt32LE(4, 0)
  header.writeUInt32LE(json.length + 8, 4)
  header.writeUInt32LE(json.length + 4, 8)
  header.writeUInt32LE(json.length, 12)
  hostFs.writeFileSync(hostPath.join(root, 'app.asar'), Buffer.concat([header, json, ...chunks]))
  return root
}

function verify(root: string) {
  return verifyAsarContent({
    root,
    asarPath: hostPath.join(root, 'app.asar'),
    fsImpl: hostFs,
    pathImpl: hostPath
  })
}

describe('verifyAsarContent', () => {
  it('正常：完整应用与 dist 字节一致', () => {
    expect(verify(fixture())).toEqual([])
  })

  it('Windows 原始头可读且入口存在', () => {
    const root = fixture()
    const header = parseAsarHeader(hostFs.readFileSync(hostPath.join(root, 'app.asar')))
    expect(header.files.dist).toBeDefined()
  })

  it('异常：asar 与 dist 字节不一致必须报红', () => {
    const root = fixture()
    hostFs.writeFileSync(hostPath.join(root, 'dist/main/main/app/index.js'), 'new-main')
    expect(verify(root).join('\n')).toContain('dist/main/main/app/index.js')
  })

  it('异常：版本声明漂移必须报红', () => {
    const root = fixture()
    hostFs.writeFileSync(
      hostPath.join(root, 'src/renderer/preview/mock/database-mock.ts'),
      "getVersion: async () => '9.9.9'"
    )
    expect(verify(root).join('\n')).toContain('version')
  })

  it('异常：main 入口缺失必须报红', () => {
    const root = fixture()
    hostFs.writeFileSync(
      hostPath.join(root, 'package.json'),
      JSON.stringify({ version: '2.5.7', main: 'dist/missing.js' })
    )
    expect(verify(root).join('\n')).toContain('dist/missing.js')
  })
})
