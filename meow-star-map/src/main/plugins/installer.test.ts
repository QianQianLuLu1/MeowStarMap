import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ExternalPluginStore } from './external-store'
import { installFromZip, readPluginEntry, uninstallPlugin } from './installer'

const NAME = 'com.example.hello'
const RESERVED = new Set(['meow-star-map.core-ui'])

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
    const installed = installFromZip(makeZip(VALID), store, { reservedNames: RESERVED })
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
    installFromZip(zip, store, { reservedNames: RESERVED })
    expect(fs.existsSync(path.join(root, NAME, 'assets', 'logo.txt'))).toBe(true)
  })

  it('拒绝重复安装与内置名冲突', () => {
    const zip = makeZip(VALID)
    installFromZip(zip, store, { reservedNames: RESERVED })
    expect(() => installFromZip(zip, store, { reservedNames: RESERVED })).toThrow('插件已安装')
    const clash = makeZip({
      'manifest.json': manifest({ name: 'meow-star-map.core-ui' }),
      'index.js': 'var MSM_PLUGIN = {};'
    })
    expect(() => installFromZip(clash, store, { reservedNames: RESERVED })).toThrow(
      '与内置插件冲突'
    )
  })

  it('拒绝越界路径', () => {
    const zip = makeZip({ ...VALID, '../evil.js': 'x' })
    expect(() => installFromZip(zip, store, { reservedNames: RESERVED })).toThrow('非法路径')
  })

  it('拒绝缺失/重复 manifest、非渲染层与 core-ui', () => {
    expect(() =>
      installFromZip(makeZip({ 'index.js': 'x' }), store, { reservedNames: RESERVED })
    ).toThrow('缺少 manifest.json')
    expect(() =>
      installFromZip(
        makeZip({ ...VALID, 'sub/manifest.json': manifest() }),
        store,
        { reservedNames: RESERVED }
      )
    ).toThrow('多个 manifest.json')
    expect(() =>
      installFromZip(
        makeZip({ ...VALID, 'manifest.json': manifest({ type: 'main-process' }) }),
        store,
        { reservedNames: RESERVED }
      )
    ).toThrow('当前版本仅支持 renderer / hybrid 插件')
    expect(() =>
      installFromZip(
        makeZip({ ...VALID, 'manifest.json': manifest({ kind: 'core-ui' }) }),
        store,
        { reservedNames: RESERVED }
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
      { reservedNames: RESERVED }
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
        { reservedNames: RESERVED }
      )
    ).toThrow('缺少后台入口')
  })

  it('拒绝缺失入口文件', () => {
    expect(() =>
      installFromZip(
        makeZip({ 'manifest.json': manifest() }),
        store,
        { reservedNames: RESERVED }
      )
    ).toThrow('缺少入口文件')
  })

  it('卸载删除目录并注销注册表', () => {
    installFromZip(makeZip(VALID), store, { reservedNames: RESERVED })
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
