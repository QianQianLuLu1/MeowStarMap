import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { validateManifest, type PluginManifest } from '../../shared/plugin-kernel/manifest'
import {
  packageDigest,
  parseMarketplaceKeys,
  PluginAuthorKeyStore,
  verifyPluginSignature
} from './signature'

const NAME = 'com.example.signed'

let root: string
let authorKeys: PluginAuthorKeyStore

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-signature-'))
  authorKeys = new PluginAuthorKeyStore(path.join(root, 'author-keys.json'))
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

interface KeyPair {
  publicRaw: Buffer
  privatePem: string
}

function makeKeyPair(): KeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const der = publicKey.export({ format: 'der', type: 'spki' })
  return {
    publicRaw: Buffer.from(der.subarray(der.length - 32)),
    privatePem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
  }
}

function signDigest(key: KeyPair, digest: string): string {
  return sign(null, Buffer.from(digest, 'utf8'), createPrivateKey(key.privatePem)).toString(
    'base64url'
  )
}

function baseFiles(): Map<string, Uint8Array> {
  return new Map([
    ['index.js', Buffer.from('var MSM_PLUGIN = {};')],
    ['assets/a.txt', Buffer.from('hello')],
    ['manifest.json', Buffer.from('{}')]
  ])
}

function rawManifest(signatures?: { author?: string; marketplace?: string }): Record<string, unknown> {
  return {
    name: NAME,
    version: '1.0.0',
    kind: 'extension',
    type: 'renderer',
    engines: { meowStarMap: '^3.0.0' },
    ...(signatures ? { signatures } : {})
  }
}

function manifestOf(raw: Record<string, unknown>): PluginManifest {
  return validateManifest(raw)
}

describe('plugin signature', () => {
  it('作者签名可离线校验', () => {
    const key = makeKeyPair()
    const files = baseFiles()
    const digest = packageDigest(files, rawManifest())
    const author = `msm1:author:${key.publicRaw.toString('base64url')}:${signDigest(key, digest)}`
    const raw = rawManifest({ author })
    const result = verifyPluginSignature(files, raw, manifestOf(raw), {
      authorKeys,
      marketplaceKeys: new Map()
    })
    expect(result).toEqual({ author: 'valid', marketplace: 'missing' })
    expect(authorKeys.fingerprintOf(NAME)).toBeTruthy()
  })

  it('内容被修改后作者签名失效', () => {
    const key = makeKeyPair()
    const files = baseFiles()
    const digest = packageDigest(files, rawManifest())
    const author = `msm1:author:${key.publicRaw.toString('base64url')}:${signDigest(key, digest)}`
    const raw = rawManifest({ author })
    const tampered = baseFiles()
    tampered.set('assets/a.txt', Buffer.from('changed'))
    expect(() =>
      verifyPluginSignature(tampered, raw, manifestOf(raw), {
        authorKeys,
        marketplaceKeys: new Map()
      })
    ).toThrow('作者签名校验失败')
  })

  it('同名插件更换作者公钥会被拒绝', () => {
    const first = makeKeyPair()
    const digest = packageDigest(baseFiles(), rawManifest())
    const raw = rawManifest({
      author: `msm1:author:${first.publicRaw.toString('base64url')}:${signDigest(first, digest)}`
    })
    verifyPluginSignature(baseFiles(), raw, manifestOf(raw), {
      authorKeys,
      marketplaceKeys: new Map()
    })

    const second = makeKeyPair()
    const rawSecond = rawManifest({
      author: `msm1:author:${second.publicRaw.toString('base64url')}:${signDigest(second, digest)}`
    })
    expect(() =>
      verifyPluginSignature(baseFiles(), rawSecond, manifestOf(rawSecond), {
        authorKeys,
        marketplaceKeys: new Map()
      })
    ).toThrow('作者签名公钥已变更')
  })

  it('市场签名按 kid 匹配内置公钥', () => {
    const market = makeKeyPair()
    const digest = packageDigest(baseFiles(), rawManifest())
    const raw = rawManifest({
      marketplace: `msm1:market:msm-test:${signDigest(market, digest)}`
    })
    const result = verifyPluginSignature(baseFiles(), raw, manifestOf(raw), {
      authorKeys,
      marketplaceKeys: new Map([['msm-test', market.publicRaw]])
    })
    expect(result.marketplace).toBe('valid')

    expect(() =>
      verifyPluginSignature(baseFiles(), raw, manifestOf(raw), {
        authorKeys,
        marketplaceKeys: new Map([['other', market.publicRaw]])
      })
    ).toThrow('未知的市场签名公钥')

    expect(() =>
      verifyPluginSignature(baseFiles(), raw, manifestOf(raw), {
        authorKeys,
        marketplaceKeys: new Map()
      })
    ).toThrow('未配置插件市场公钥')
  })

  it('解析构建期市场公钥列表', () => {
    const key = makeKeyPair()
    const keys = parseMarketplaceKeys(`a:${key.publicRaw.toString('base64url')},b:bad`)
    expect(keys.size).toBe(1)
    expect(keys.has('a')).toBe(true)
  })

  it('签名脚本产出的作者签名可被宿主校验', () => {
    const pluginDir = path.join(root, 'plugin')
    fs.mkdirSync(path.join(pluginDir, 'assets'), { recursive: true })
    fs.writeFileSync(path.join(pluginDir, 'index.js'), 'var MSM_PLUGIN = {};')
    fs.writeFileSync(path.join(pluginDir, 'assets', 'a.txt'), 'hello')
    fs.writeFileSync(
      path.join(pluginDir, 'manifest.json'),
      JSON.stringify(rawManifest(), null, 2)
    )
    const keyFile = path.join(root, 'author.pem')
    const script = path.resolve('scripts/sign-plugin.mjs')
    execFileSync(process.execPath, [script, '--gen-key', keyFile])
    execFileSync(process.execPath, [script, pluginDir, '--key', keyFile])

    const raw = JSON.parse(
      fs.readFileSync(path.join(pluginDir, 'manifest.json'), 'utf-8')
    ) as Record<string, unknown>
    const files = new Map<string, Uint8Array>()
    const walk = (dir: string, prefix: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name
        if (entry.isDirectory()) walk(path.join(dir, entry.name), rel)
        else files.set(rel, fs.readFileSync(path.join(dir, entry.name)))
      }
    }
    walk(pluginDir, '')
    const result = verifyPluginSignature(files, raw, manifestOf(raw), {
      authorKeys,
      marketplaceKeys: new Map()
    })
    expect(result.author).toBe('valid')
  })

  it('未声明签名时返回 missing', () => {
    const raw = rawManifest()
    expect(
      verifyPluginSignature(baseFiles(), raw, manifestOf(raw), {
        authorKeys,
        marketplaceKeys: new Map()
      })
    ).toEqual({ author: 'missing', marketplace: 'missing' })
  })
})
