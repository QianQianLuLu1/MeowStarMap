/**
 * 插件包离线签名校验（Ed25519）。
 *
 * 签名对象是「包内容摘要」：除 manifest.json 外每个文件按相对路径排序后取
 * `路径\0sha256\n`，最后拼上 `manifest\0<去掉 signatures 的规范化 JSON>`。
 * 因此把签名写回 manifest 不会改变摘要，作者可以先生成签名再打包。
 *
 * 令牌格式：
 * - 作者签名 `msm1:author:<base64url(公钥32B)>:<base64url(签名64B)>`，首次使用记录公钥指纹，
 *   后续同名插件换钥会被拒绝（防止同名替换）。
 * - 市场签名 `msm1:market:<kid>:<base64url(签名64B)>`，用构建期内置的公钥校验；
 *   未配置公钥时拒绝市场签名，避免「看起来已验证」。
 */
import { createHash, createPublicKey, verify } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { PluginSignatureInfo } from '../../shared/contracts/domains/plugins'
import type { PluginManifest } from '../../shared/plugin-kernel/manifest'

declare const __MSM_MARKETPLACE_PUBKEYS__: string | undefined

/** Ed25519 原始 32 字节公钥的 SPKI DER 前缀 */
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex')
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(source).sort()) {
      const item = source[key]
      if (item !== undefined) out[key] = canonicalValue(item)
    }
    return out
  }
  return value
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value))
}

/**
 * 插件包内容摘要。
 * @param files 包内相对路径 → 文件内容（含 manifest.json）
 * @param rawManifest 未经 zod 归一化的 manifest 原始对象（用于保持作者签名一致）
 */
export function packageDigest(
  files: Map<string, Uint8Array>,
  rawManifest: Record<string, unknown>
): string {
  const chunks: Buffer[] = []
  for (const rel of [...files.keys()].filter((name) => name !== 'manifest.json').sort()) {
    const bytes = files.get(rel)
    if (!bytes) continue
    chunks.push(Buffer.from(`${rel}\u0000${sha256Hex(bytes)}\n`, 'utf8'))
  }
  const unsigned = { ...rawManifest }
  delete unsigned.signatures
  chunks.push(Buffer.from(`manifest\u0000${canonicalJson(unsigned)}`, 'utf8'))
  return sha256Hex(Buffer.concat(chunks))
}

function verifyEd25519(publicKeyRaw: Buffer, data: Buffer, signature: Buffer): boolean {
  if (publicKeyRaw.length !== 32 || signature.length !== 64) return false
  const key = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, publicKeyRaw]),
    format: 'der',
    type: 'spki'
  })
  return verify(null, data, key, signature)
}

function tokenParts(
  value: string,
  expected: 'author' | 'market'
): [string, string, string, string] {
  const parts = value.split(':')
  if (parts.length !== 4 || parts[0] !== 'msm1' || parts[1] !== expected) {
    throw new Error(`签名格式无效：应为 msm1:${expected}:…`)
  }
  return [parts[0]!, parts[1]!, parts[2]!, parts[3]!]
}

function decodeBase64Url(value: string): Buffer {
  return Buffer.from(value, 'base64url')
}

export interface VerifySignatureOptions {
  authorKeys: PluginAuthorKeyStore
  marketplaceKeys: Map<string, Buffer>
}

/** 校验清单声明的签名；无效直接抛错，未声明返回 missing */
export function verifyPluginSignature(
  files: Map<string, Uint8Array>,
  rawManifest: Record<string, unknown>,
  manifest: PluginManifest,
  options: VerifySignatureOptions
): PluginSignatureInfo {
  const result: PluginSignatureInfo = { author: 'missing', marketplace: 'missing' }
  const signatures = manifest.signatures
  if (!signatures?.author && !signatures?.marketplace) return result

  const data = Buffer.from(packageDigest(files, rawManifest), 'utf8')

  if (signatures.author) {
    const parts = tokenParts(signatures.author, 'author')
    const publicKey = decodeBase64Url(parts[2])
    const signature = decodeBase64Url(parts[3])
    if (!verifyEd25519(publicKey, data, signature)) {
      throw new Error('作者签名校验失败：内容被修改或公钥不匹配')
    }
    const fingerprint = sha256Hex(publicKey)
    options.authorKeys.assertUnchanged(manifest.name, fingerprint)
    options.authorKeys.remember(manifest.name, fingerprint)
    result.author = 'valid'
  }

  if (signatures.marketplace) {
    if (options.marketplaceKeys.size === 0) {
      throw new Error('宿主未配置插件市场公钥，无法校验市场签名')
    }
    const parts = tokenParts(signatures.marketplace, 'market')
    const publicKey = options.marketplaceKeys.get(parts[2])
    if (!publicKey) throw new Error(`未知的市场签名公钥：${parts[2]}`)
    if (!verifyEd25519(publicKey, data, decodeBase64Url(parts[3]))) {
      throw new Error('市场签名校验失败：内容被修改或签名不匹配')
    }
    result.marketplace = 'valid'
  }

  return result
}

/** 解析构建期市场公钥：`kid:base64url(公钥)`, 逗号分隔 */
export function parseMarketplaceKeys(raw: string | undefined): Map<string, Buffer> {
  const keys = new Map<string, Buffer>()
  for (const item of (raw ?? '').split(',')) {
    const [kid, encoded] = item.split(':')
    if (!kid || !encoded) continue
    try {
      const key = decodeBase64Url(encoded.trim())
      if (key.length === 32) keys.set(kid.trim(), key)
    } catch {
      // 非法条目忽略；构建配置由发布流程校验
    }
  }
  return keys
}

export function configuredMarketplaceKeys(): Map<string, Buffer> {
  return parseMarketplaceKeys(
    typeof __MSM_MARKETPLACE_PUBKEYS__ === 'string' ? __MSM_MARKETPLACE_PUBKEYS__ : undefined
  )
}

/** 作者公钥指纹（按插件名）持久化：换钥即拒绝，防止同名插件被顶替 */
export class PluginAuthorKeyStore {
  private keys: Record<string, string>

  constructor(private readonly filePath: string) {
    this.keys = this.load()
  }

  private load(): Record<string, string> {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf-8')) as unknown
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
      const out: Record<string, string> = {}
      for (const [name, fingerprint] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof fingerprint === 'string') out[name] = fingerprint
      }
      return out
    } catch {
      return {}
    }
  }

  fingerprintOf(name: string): string | undefined {
    return this.keys[name]
  }

  assertUnchanged(name: string, fingerprint: string): void {
    const known = this.keys[name]
    if (known && known !== fingerprint) {
      throw new Error('作者签名公钥已变更：同名插件必须使用首次安装时的密钥')
    }
  }

  remember(name: string, fingerprint: string): void {
    if (this.keys[name] === fingerprint) return
    this.keys[name] = fingerprint
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.tmp`
    fs.writeFileSync(tmp, `${JSON.stringify(this.keys, null, 2)}\n`, 'utf-8')
    fs.renameSync(tmp, this.filePath)
  }
}
