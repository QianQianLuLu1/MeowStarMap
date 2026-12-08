import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ExternalPluginStore } from './external-store'
import {
  inspectPluginZip,
  installFromZip,
  readPluginEntry,
  uninstallPlugin
} from './installer'
import { PluginAuthorKeyStore } from './signature'
import { MAX_PLUGIN_ICON_BYTES } from '../../shared/plugin-kernel/manifest'

const NAME = 'com.example.hello'
const RESERVED = new Set(['meow-star-map.core-ui'])

function options(): {
  reservedNames: ReadonlySet<string>
  signature: { authorKeys: PluginAuthorKeyStore; marketplaceKeys: Map<string, Buffer> }
} {
  return {
    reservedNames: RESERVED,
    signature: {
      authorKeys: new PluginAuthorKeyStore(path.join(root, 'author-keys.json')),
      marketplaceKeys: new Map()
    }
  }
}

let root: string
let store: ExternalPluginStore

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-plugins-'))
  store = new ExternalPluginStore(root)
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

function manifest(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    name: NAME,
    version: '1.0.0',
    kind: 'extension',
    type: 'renderer',
    engines: { meowStarMap: '^3.0.0' },
    slots: ['page'],
    ...overrides
  })
}

function makeZip(files: Record<string, string>): string {
  const entries: Record<string, Uint8Array> = {}
  for (const [name, content] of Object.entries(files)) entries[name] = strToU8(content)
  const file = path.join(root, `pkg-${Math.random().toString(36).slice(2)}.zip`)
  fs.writeFileSync(file, zipSync(entries))
  return file
}

const VALID = {
  'manifest.json': manifest(),
  'index.js': 'var MSM_PLUGIN = { activate: function () {} };'
}

describe('installer', () => {
  it('安装合法 zip：落盘、写入注册表、可读入口', () => {
    const installed = installFromZip(makeZip(VALID), store, options())
    expect(installed.name).toBe(NAME)
    expect(store.get(NAME)?.version).toBe('1.0.0')
    expect(fs.existsSync(path.join(root, NAME, 'index.js'))).toBe(true)
    expect(readPluginEntry(store, NAME)).toContain('MSM_PLUGIN')

    const rebuilt = new ExternalPluginStore(root)
    expect(rebuilt.get(NAME)?.name).toBe(NAME)
  })

  it('允许 manifest 位于单一顶层目录', () => {
    const zip = makeZip({
      [`${NAME}/manifest.json`]: manifest(),
      [`${NAME}/index.js`]: 'var MSM_PLUGIN = {};',
      [`${NAME}/assets/logo.txt`]: 'x'
    })
    installFromZip(zip, store, options())
    expect(fs.existsSync(path.join(root, NAME, 'assets', 'logo.txt'))).toBe(true)
  })

  it('拒绝重复安装与内置名冲突', () => {
    const zip = makeZip(VALID)
    installFromZip(zip, store, options())
    expect(() => installFromZip(zip, store, options())).toThrow('插件已安装')
    const clash = makeZip({
      'manifest.json': manifest({ name: 'meow-star-map.core-ui' }),
      'index.js': 'var MSM_PLUGIN = {};'
    })
    expect(() => installFromZip(clash, store, options())).toThrow(
      '与内置插件冲突'
    )
  })

  it('拒绝越界路径', () => {
    const zip = makeZip({ ...VALID, '../evil.js': 'x' })
    expect(() => installFromZip(zip, store, options())).toThrow('非法路径')
  })

  it('拒绝缺失/重复 manifest、非渲染层与 core-ui', () => {
    expect(() =>
      installFromZip(makeZip({ 'index.js': 'x' }), store, options())
    ).toThrow('缺少 manifest.json')
    expect(() =>
      installFromZip(
        makeZip({ ...VALID, 'sub/manifest.json': manifest() }),
        store,
        options()
      )
    ).toThrow('多个 manifest.json')
    expect(() =>
      installFromZip(
        makeZip({ ...VALID, 'manifest.json': manifest({ type: 'main-process' }) }),
        store,
        options()
      )
    ).toThrow('main-process 插件必须声明 background')
    expect(() =>
      installFromZip(
        makeZip({ ...VALID, 'manifest.json': manifest({ kind: 'core-ui' }) }),
        store,
        options()
      )
    ).toThrow('不可声明为 core-ui')
  })

  it('接受 hybrid 插件并校验后台入口', () => {
    const hybrid = manifest({
      type: 'hybrid',
      background: { entry: 'background.js', mode: 'service' }
    })
    const installed = installFromZip(
      makeZip({ ...VALID, 'manifest.json': hybrid, 'background.js': 'export function activate() {}' }),
      store,
      options()
    )
    expect(installed.type).toBe('hybrid')

    const missingBackground = manifest({
      name: 'com.example.hybrid-missing',
      type: 'hybrid',
      background: { entry: 'background.js', mode: 'service' }
    })
    expect(() =>
      installFromZip(
        makeZip({ ...VALID, 'manifest.json': missingBackground }),
        store,
        options()
      )
    ).toThrow('缺少后台入口')
  })

  it('接受纯主进程插件（无需渲染层入口）', () => {
    const mainOnly = manifest({
      type: 'main-process',
      slots: ['main.handlers'],
      background: { entry: 'background.js', mode: 'service' }
    })
    const installed = installFromZip(
      makeZip({
        'manifest.json': mainOnly,
        'background.js': 'export function activate() {}'
      }),
      store,
      options()
    )
    expect(installed.type).toBe('main-process')
    expect(fs.existsSync(path.join(root, NAME, 'background.js'))).toBe(true)
  })

  it('拒绝缺失入口文件', () => {
    expect(() =>
      installFromZip(
        makeZip({ 'manifest.json': manifest() }),
        store,
        options()
      )
    ).toThrow('缺少入口文件')
  })

  it('inspect 只解析清单并给出已安装版本，不落盘', () => {
    const zip = makeZip(VALID)
    const preview = inspectPluginZip(zip, store, RESERVED)
    expect(preview.manifest.name).toBe(NAME)
    expect(preview.existing).toBeUndefined()
    expect(store.list()).toEqual([])

    installFromZip(zip, store, options())
    const upgraded = makeZip({ ...VALID, 'manifest.json': manifest({ version: '1.2.0' }) })
    const next = inspectPluginZip(upgraded, store, RESERVED)
    expect(next.manifest.version).toBe('1.2.0')
    expect(next.existing?.version).toBe('1.0.0')
  })

  it('覆盖升级替换代码目录，不保留旧文件与备份目录', () => {
    installFromZip(
      makeZip({ ...VALID, 'old.txt': 'legacy' }),
      store,
      options()
    )
    const nextManifest = manifest({ version: '1.1.0' })
    const next = installFromZip(
      makeZip({
        'manifest.json': nextManifest,
        'index.js': 'var MSM_PLUGIN = { activate: function () {} };',
        'new.txt': 'fresh'
      }),
      store,
      { ...options(), allowReplace: true }
    )
    expect(next.version).toBe('1.1.0')
    expect(store.get(NAME)?.version).toBe('1.1.0')
    expect(fs.existsSync(path.join(root, NAME, 'new.txt'))).toBe(true)
    expect(fs.existsSync(path.join(root, NAME, 'old.txt'))).toBe(false)
    expect(fs.readdirSync(root).filter((name) => name.startsWith('.backup-'))).toEqual([])
  })

  it('未开启覆盖时同名版本仍被拒绝，且保留原安装', () => {
    installFromZip(makeZip(VALID), store, options())
    const next = makeZip({ ...VALID, 'manifest.json': manifest({ version: '1.1.0' }) })
    expect(() => installFromZip(next, store, options())).toThrow('插件已安装')
    expect(store.get(NAME)?.version).toBe('1.0.0')
    expect(readPluginEntry(store, NAME)).toContain('MSM_PLUGIN')
  })

  it('覆盖安装只接受更高版本，相同或更低版本保留原安装', () => {
    installFromZip(makeZip(VALID), store, options())
    const same = makeZip(VALID)
    expect(() => installFromZip(same, store, { ...options(), allowReplace: true })).toThrow(
      '插件已安装'
    )
    const older = makeZip({ ...VALID, 'manifest.json': manifest({ version: '0.9.0' }) })
    expect(() => installFromZip(older, store, { ...options(), allowReplace: true })).toThrow(
      '插件已安装'
    )
    expect(store.get(NAME)?.version).toBe('1.0.0')
  })

  it('可选图标：声明后必须存在，并可供列表读取', () => {
    const png = 'icon-bytes'
    const withIcon = makeZip({
      'manifest.json': manifest({ icon: 'assets/icon.png' }),
      'index.js': 'var MSM_PLUGIN = {};',
      'assets/icon.png': png
    })
    expect(installFromZip(withIcon, store, options()).icon).toBe('assets/icon.png')
    expect(store.iconOf(NAME)).toBe(
      `data:image/png;base64,${Buffer.from(png).toString('base64')}`
    )

    const missing = makeZip({
      'manifest.json': manifest({ version: '1.1.0', icon: 'assets/icon.png' }),
      'index.js': 'var MSM_PLUGIN = {};'
    })
    expect(() =>
      installFromZip(missing, store, { ...options(), allowReplace: true })
    ).toThrow('缺少图标文件')
    expect(store.get(NAME)?.version).toBe('1.0.0')
  })

  it('图标仅支持图片扩展名且不超过 512KB', () => {
    const badExt = makeZip({
      'manifest.json': manifest({ icon: 'assets/icon.txt' }),
      'index.js': 'var MSM_PLUGIN = {};',
      'assets/icon.txt': 'x'
    })
    expect(() => installFromZip(badExt, store, options())).toThrow('manifest.json 无效')

    const tooLarge = makeZip({
      'manifest.json': manifest({ icon: 'icon.png' }),
      'index.js': 'var MSM_PLUGIN = {};',
      'icon.png': 'x'.repeat(MAX_PLUGIN_ICON_BYTES + 1)
    })
    expect(() => installFromZip(tooLarge, store, options())).toThrow('上限')
  })

  it('卸载删除目录并注销注册表', () => {
    installFromZip(makeZip(VALID), store, options())
    uninstallPlugin(store, NAME)
    expect(store.get(NAME)).toBeUndefined()
    expect(fs.existsSync(path.join(root, NAME))).toBe(false)
    expect(() => uninstallPlugin(store, NAME)).toThrow('未注册')
  })

  it('注册表损坏时按空注册处理', () => {
    fs.writeFileSync(path.join(root, 'registry.json'), '{not json', 'utf-8')
    expect(new ExternalPluginStore(root).list()).toEqual([])
  })
})
