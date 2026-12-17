import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const PURPOSE_PATTERN = /^[A-Za-z0-9._-]{1,64}$/

interface StoredIdentity {
  publicRaw: string
  privatePkcs8: string
}

interface Loaded {
  privateKey: KeyObject
  publicRaw: Buffer
  publicRawB64: string
  fingerprint: string
}

export interface PluginIdentitySummary {
  publicKey: string
  fingerprint: string
}

/**
 * 每插件一份 Ed25519 身份：私钥只在主进程落盘、不可导出；
 * 签名统一加 `purpose\0` 前缀做域分离（purpose 由插件提供，插件密钥本身按插件隔离），
 * 卸载即删除。
 */
export class PluginIdentityService {
  private readonly cache = new Map<string, Loaded>()

  constructor(private readonly dir: string) {}

  summary(plugin: string): PluginIdentitySummary {
    const loaded = this.load(plugin)
    return { publicKey: loaded.publicRawB64, fingerprint: loaded.fingerprint }
  }

  sign(plugin: string, purpose: string, data: Buffer): string {
    if (!PURPOSE_PATTERN.test(purpose)) {
      throw new Error('签名用途只允许字母/数字/._-，最长 64 字符')
    }
    if (data.byteLength > 64 * 1024) throw new Error('单次签名数据不得超过 64KB')
    const loaded = this.load(plugin)
    const message = identityMessage(purpose, data)
    return sign(null, message, loaded.privateKey).toString('base64url')
  }

  remove(plugin: string): void {
    this.cache.delete(plugin)
    try {
      fs.rmSync(this.fileFor(plugin), { force: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }

  private load(plugin: string): Loaded {
    const cached = this.cache.get(plugin)
    if (cached) return cached
    const file = this.fileFor(plugin)
    const stored = this.read(file) ?? this.create(plugin, file)
    const privateKey = createPrivateKey({
      key: Buffer.from(stored.privatePkcs8, 'base64'),
      format: 'der',
      type: 'pkcs8'
    })
    const publicRaw = Buffer.from(stored.publicRaw, 'base64url')
    if (publicRaw.byteLength !== 32) throw new Error('插件身份公钥损坏')
    if (!exportRawPublic(createPublicKey(privateKey)).equals(publicRaw)) {
      throw new Error('插件身份密钥对不匹配')
    }
    const loaded: Loaded = {
      privateKey,
      publicRaw,
      publicRawB64: publicRaw.toString('base64url'),
      fingerprint: fingerprintOf(publicRaw)
    }
    this.cache.set(plugin, loaded)
    return loaded
  }

  private read(file: string): StoredIdentity | null {
    let raw: string
    try {
      raw = fs.readFileSync(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StoredIdentity>
      if (typeof parsed.publicRaw === 'string' && typeof parsed.privatePkcs8 === 'string') {
        return { publicRaw: parsed.publicRaw, privatePkcs8: parsed.privatePkcs8 }
      }
    } catch {
      // JSON 已损坏，按无效身份处理
    }
    fs.rmSync(file, { force: true })
    return null
  }

  private create(plugin: string, file: string): StoredIdentity {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const publicRaw = exportRawPublic(publicKey)
    const stored: StoredIdentity = {
      publicRaw: publicRaw.toString('base64url'),
      privatePkcs8: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
    }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(stored), { mode: 0o600, flag: 'wx' })
    return stored
  }

  private fileFor(plugin: string): string {
    const digest = createHash('sha256').update(plugin, 'utf8').digest('hex')
    return path.join(this.dir, `${digest}.json`)
  }
}

export function fingerprintOf(publicRaw: Buffer): string {
  return createHash('sha256').update(publicRaw).digest('base64url')
}

/** Ed25519 SPKI 尾部固定 32 字节公钥 */
function exportRawPublic(key: KeyObject): Buffer {
  const der = key.export({ format: 'der', type: 'spki' })
  return der.subarray(der.byteLength - 32)
}

/** 测试/跨语言校验用：把 32 字节公钥还原成 KeyObject */
export function publicKeyFromRaw(raw: Buffer): KeyObject {
  if (raw.byteLength !== 32) throw new Error('Ed25519 公钥必须是 32 字节')
  const prefix = Buffer.from('302a300506032b6570032100', 'hex')
  return createPublicKey({ key: Buffer.concat([prefix, raw]), format: 'der', type: 'spki' })
}

/** 与 sign() 相同的域分离构造，供校验方复用 */
export function identityMessage(purpose: string, data: Buffer): Buffer {
  return Buffer.concat([Buffer.from(`${purpose}\0`, 'utf8'), data])
}
