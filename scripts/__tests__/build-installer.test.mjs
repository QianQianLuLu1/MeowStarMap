import { afterEach, describe, expect, it, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { embedPayload } from '../installer-payload.mjs'
import { computeUnpackedManifest } from '../unpacked-manifest.mjs'

const roots = []
const require_ = createRequire(import.meta.url)

function buildInstallerPath() {
  return require_.resolve('../build-installer.mjs')
}

function createBuildFixture({ validFeed = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'build-installer-flow-'))
  roots.push(root)
  const write = (relative, content) => {
    const file = path.join(root, relative)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  write('package.json', JSON.stringify({ version: '2.5.7' }))
  for (const args of [
    ['init'],
    ['add', 'package.json'],
    ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'fixture']
  ]) {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
    if (result.status !== 0) throw new Error(result.stderr)
  }
  const appAsar = Buffer.from('asar')
  const nsis = Buffer.from('NSIS fixture')
  write('release/win-unpacked/resources/app.asar', appAsar)
  write('release/MeowStarMap-Setup-2.5.7.exe', nsis)
  const tree = computeUnpackedManifest(path.join(root, 'release', 'win-unpacked'))
  write(
    'release/build-identity.json',
    JSON.stringify({
      version: '2.5.7',
      appAsarSize: appAsar.length,
      appAsarSha256: createHash('sha256').update(appAsar).digest('hex'),
      ...tree,
      nsisSize: nsis.length,
      nsisSha256: createHash('sha256').update(nsis).digest('hex'),
      recordedAt: '2026-11-28T00:00:00.000Z'
    })
  )
  // 装置无关：把真实 unpacked-manifest.mjs 复制进 fixture 的仓库同构位置，
  // 载荷脚本用与真实 build-payload.mjs 相同的相对 import。此前用 pathToFileURL(...).href
  // 生成跨进程 import，在 ci-linux 装置（轴 4e 把 pathToFileURL mock 成 CI 形态）下会写出
  // file:///home/runner/... URL，spawnSync 子进程（真实宿主）在 Windows 解析必抛
  // ERR_INVALID_FILE_URL_PATH（2026-11-29 实测 2 failed）。
  // 读源文件必须走 createRequire 的真实 fs/path（装置轴 1/4 只 mock 测试图里的
  // import，require 拿到的是真实宿主绑定——见 tests/ci-linux-node.setup.ts 头注），
  // 否则 posix 形态的 path.dirname 处理 Windows 路径会拼出错误路径（ENOENT）。
  const realFs = require_('fs')
  const realPath = require_('path')
  write(
    'scripts/unpacked-manifest.mjs',
    realFs.readFileSync(
      realPath.join(realPath.dirname(buildInstallerPath()), 'unpacked-manifest.mjs'),
      'utf8'
    )
  )
  write(
    'installer/scripts/build-payload.mjs',
    `import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { computeUnpackedManifest } from '../../scripts/unpacked-manifest.mjs'
const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
  const index = arg.indexOf('=')
  return [arg.slice(2, index), arg.slice(index + 1)]
}))
const payload = Buffer.from('payload')
fs.mkdirSync(path.dirname(args.out), { recursive: true })
fs.writeFileSync(args.out, payload)
fs.writeFileSync(args.out + '.json', JSON.stringify({
  version: args.version,
  file: 'payload.zip',
  format: 'zip',
  size: payload.length,
  ...computeUnpackedManifest(args.unpacked),
  sha256: createHash('sha256').update(payload).digest('hex'),
  appAsarSize: fs.statSync(path.join(args.unpacked, 'resources', 'app.asar')).size,
  appAsarSha256: createHash('sha256').update(fs.readFileSync(path.join(args.unpacked, 'resources', 'app.asar'))).digest('hex')
}))
`
  )
  write(
    'installer/node_modules/@tauri-apps/cli/tauri.js',
    `const fs = require('node:fs')
const path = require('node:path')
const out = path.join(process.cwd(), 'src-tauri', 'target', 'release', 'meowstarmap-installer.exe')
fs.mkdirSync(path.dirname(out), { recursive: true })
fs.writeFileSync(out, 'MZfixture')
`
  )
  write(
    'node_modules/tsx/dist/cli.mjs',
    `import fs from 'node:fs'
import { createHash } from 'node:crypto'
const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
  const index = arg.indexOf('=')
  return [arg.slice(2, index), arg.slice(index + 1)]
}))
const installer = fs.readFileSync(args.installer)
const name = args.installer.split(/[\\\\/]/).pop()
const hash = ${validFeed ? "createHash('sha512').update(installer).digest('base64')" : "'A'.repeat(88)"}
const feed = [
  'version: ' + args.version,
  'files:',
  '  - url: ' + name,
  '    sha512: ' + hash,
  '    size: ' + installer.length,
  'path: ' + name,
  'sha512: ' + hash,
  "releaseDate: '2026-11-28T00:00:00.000Z'",
  ''
].join('\\n')
fs.writeFileSync(args.out, feed)
`
  )
  return root
}

function runBuildInstaller(root, args = []) {
  return spawnSync(process.execPath, [buildInstallerPath(), ...args], {
    cwd: root,
    encoding: 'utf8'
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('unpacked manifest 确定性', () => {
  it('树哈希不得依赖 localeCompare', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'unpacked-manifest-'))
    roots.push(root)
    fs.mkdirSync(path.join(root, 'a'))
    fs.writeFileSync(path.join(root, 'A.txt'), 'A')
    fs.writeFileSync(path.join(root, 'ä.txt'), 'a')
    fs.writeFileSync(path.join(root, 'a', 'z.txt'), 'z')
    const baseline = computeUnpackedManifest(root)
    const localeCompare = vi.spyOn(String.prototype, 'localeCompare').mockImplementation(() => {
      throw new Error('localeCompare must not be used')
    })

    let stable
    try {
      stable = computeUnpackedManifest(root)
      expect(localeCompare).not.toHaveBeenCalled()
    } finally {
      localeCompare.mockRestore()
    }

    expect(stable).toEqual(baseline)
  })
})

describe('build-installer 载荷落点', () => {
  it('默认载荷输出必须在 release/ 下，不把 zip 与清单落进 installer/ 污染工作区', () => {
    const source = fs.readFileSync(new URL('../build-installer.mjs', import.meta.url), 'utf8')
    const defaultOut = /argValue\('out', '([^']+)'\)/.exec(source)
    expect(defaultOut, '未找到 --out 默认值').not.toBeNull()
    expect(defaultOut[1].replaceAll('\\', '/')).toMatch(/^release\//)
  })
})

describe('build-installer 发布校验', () => {
  it('正常双 feed 在严格校验通过后打印完成', () => {
    const root = createBuildFixture()

    const result = runBuildInstaller(root)

    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('[build-installer] 完成')
    expect(fs.existsSync(path.join(root, 'release', 'MeowStarMap-Installer-2.5.7.exe'))).toBe(true)
    expect(fs.readFileSync(path.join(root, 'release', 'latest.yml'), 'utf8')).toBe(
      fs.readFileSync(path.join(root, 'release', 'latest-installer.yml'), 'utf8')
    )
  })

  it('构建标识与当前 app.asar 不一致时必须在生成载荷前失败', () => {
    const root = createBuildFixture()
    const identityPath = path.join(root, 'release', 'build-identity.json')
    const identity = JSON.parse(fs.readFileSync(identityPath, 'utf8'))
    identity.appAsarSha256 = '0'.repeat(64)
    fs.writeFileSync(identityPath, JSON.stringify(identity))

    const result = runBuildInstaller(root)

    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/build identity|app\.asar/i)
    expect(fs.existsSync(path.join(root, 'release', 'payload.zip'))).toBe(false)
  })

  it('记录模式只生成当前 NSIS 与 app.asar 的同源标识', () => {
    const root = createBuildFixture()
    const identityPath = path.join(root, 'release', 'build-identity.json')
    fs.writeFileSync(identityPath, JSON.stringify({ version: '2.5.6' }))

    const result = runBuildInstaller(root, ['--record-nsis-identity'])

    expect(result.status, result.stderr).toBe(0)
    const identity = JSON.parse(fs.readFileSync(identityPath, 'utf8'))
    expect(identity).toMatchObject({
      version: '2.5.7',
      appAsarSize: 4,
      appAsarSha256: createHash('sha256').update('asar').digest('hex'),
      nsisSize: 12,
      nsisSha256: createHash('sha256').update('NSIS fixture').digest('hex')
    })
    expect(fs.existsSync(path.join(root, 'release', 'payload.zip'))).toBe(false)
  })

  it('严格校验失败时不得打印完成或返回 0', () => {
    const root = createBuildFixture({ validFeed: false })

    const result = runBuildInstaller(root)

    expect(result.status).toBe(1)
    expect(result.stdout).not.toContain('[build-installer] 完成')
    expect(result.stderr).toContain('SHA-512')
  })
})

describe('embedPayload', () => {
  it('短写也必须循环写完整，不能静默生成损坏载荷', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'embed-payload-short-write-'))
    roots.push(root)
    const target = path.join(root, 'installer.exe')
    const payload = path.join(root, 'payload.zip')
    fs.writeFileSync(target, 'MZ')
    fs.writeFileSync(payload, 'payload')
    fs.writeFileSync(`${payload}.json`, '{}')
    const originalWrite = fs.writeSync
    vi.spyOn(fs, 'writeSync').mockImplementationOnce((fd, buffer, offset, length) =>
      originalWrite(fd, buffer, offset, Math.min(3, length))
    )

    embedPayload(target, payload)

    const bytes = fs.readFileSync(target)
    expect(bytes.length).toBe(2 + 7 + 2 + 24)
    const zipSize = Number(bytes.readBigUInt64LE(bytes.length - 24))
    const manifestSize = Number(bytes.readBigUInt64LE(bytes.length - 16))
    const zipOffset = bytes.length - 24 - zipSize - manifestSize
    expect(bytes.subarray(zipOffset, zipOffset + zipSize).toString()).toBe('payload')
  })

  it('写入失败也必须关闭两个句柄并清理临时 exe', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'embed-payload-test-'))
    roots.push(root)
    const target = path.join(root, 'installer.exe')
    const payload = path.join(root, 'payload.zip')
    fs.writeFileSync(target, 'MZ')
    fs.writeFileSync(payload, 'payload')
    fs.writeFileSync(`${payload}.json`, '{}')
    const opened = []
    const originalOpen = fs.openSync
    vi.spyOn(fs, 'openSync').mockImplementation((...args) => {
      const fd = originalOpen(...args)
      opened.push(fd)
      return fd
    })
    const closeSpy = vi.spyOn(fs, 'closeSync')
    vi.spyOn(fs, 'writeSync').mockImplementationOnce(() => {
      throw new Error('disk full')
    })

    expect(() => embedPayload(target, payload)).toThrow('disk full')

    const [outFd, inputFd] = opened.slice(-2)
    expect(closeSpy).toHaveBeenCalledWith(outFd)
    expect(closeSpy).toHaveBeenCalledWith(inputFd)
    expect(fs.existsSync(`${target}.embedding`)).toBe(false)
    expect(fs.readFileSync(target, 'utf8')).toBe('MZ')
  })
})
