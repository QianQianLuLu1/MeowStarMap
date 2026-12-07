import fs from 'node:fs'
import path from 'node:path'
import { createPrivateKey, generateKeyPairSync, X509Certificate } from 'node:crypto'
import {
  createCertificateAuthority,
  createSignedCertificate,
  normalizeFingerprint
} from './cert-der'
import {
  windowsRootCertificateStore,
  type RootCertificateStore
} from './root-certificate-store'
import type { TlsIdentity } from './tls-identity'

const CA_CERT_FILE = 'root-ca.crt'
const CA_KEY_FILE = 'root-ca.key.json'
const LEAF_CERT_FILE = 'server.crt'
const LEAF_KEY_FILE = 'server.key'
const CA_COMMON_NAME = 'MeowStarMap Local CA'
const LEAF_COMMON_NAME = 'MeowStarMap Browser Service'
const CA_VALIDITY_DAYS = 3650
const LEAF_VALIDITY_DAYS = 365
const RENEW_BEFORE_MS = 30 * 24 * 60 * 60_000
const LEAF_DNS_NAMES = ['localhost', 'wxnn.local']
const LEAF_IPV4 = ['127.0.0.1']

interface BrowserTlsOptions {
  log?: (message: string) => void
  /** safeStorage 加密 CA 私钥；不提供时按 0600 权限明文保存 */
  encrypt?: (value: string) => string
  decrypt?: (value: string) => string
  rootStore?: RootCertificateStore
}

interface StoredCaKey {
  encrypted: boolean
  value: string
}

/**
 * 浏览器本地服务 TLS 身份：独立本地 CA + 叶子证书。
 * 不复用局域网同步证书，避免改变 wxnn.local 的配对指纹。
 */
export class BrowserTlsIdentityService {
  private identity: TlsIdentity | null = null
  private caCertificatePem = ''
  private caPrivateKeyPem = ''

  constructor(
    private readonly rootDir: string,
    private readonly options: BrowserTlsOptions = {}
  ) {}

  getOrCreate(): TlsIdentity {
    if (!this.identity) throw new Error('浏览器本地证书尚未初始化')
    return this.identity
  }

  async ensure(): Promise<TlsIdentity> {
    if (this.identity) return this.identity
    fs.mkdirSync(this.rootDir, { recursive: true })
    this.loadOrCreateCa()
    const leaf = this.loadOrCreateLeaf()
    const ca = new X509Certificate(this.caCertificatePem)
    const thumbprint = ca.fingerprint.replace(/:/g, '').toUpperCase()
    await (this.options.rootStore ?? windowsRootCertificateStore).ensureInstalled(
      this.caCertificatePem,
      thumbprint
    )
    this.options.log?.(`浏览器本地 CA 已受信任（${thumbprint}）`)
    this.identity = leaf
    return leaf
  }

  private loadOrCreateCa(): void {
    try {
      const certificatePem = fs.readFileSync(path.join(this.rootDir, CA_CERT_FILE), 'utf8')
      const stored = JSON.parse(
        fs.readFileSync(path.join(this.rootDir, CA_KEY_FILE), 'utf8')
      ) as StoredCaKey
      const privateKeyPem = stored.encrypted
        ? this.options.decrypt?.(stored.value)
        : stored.value
      if (!privateKeyPem) throw new Error('CA 私钥无法解密')
      const cert = new X509Certificate(certificatePem)
      if (!cert.ca) throw new Error('CA 证书缺少 CA 标志')
      cert.checkPrivateKey(createPrivateKey(privateKeyPem))
      if (Date.parse(cert.validTo) - Date.now() < RENEW_BEFORE_MS) {
        throw new Error('CA 证书即将过期')
      }
      this.caCertificatePem = certificatePem
      this.caPrivateKeyPem = privateKeyPem
      return
    } catch {
      // 密钥丢失/损坏时重建 CA；旧根证书可能仍在证书库，需重新授权信任
      this.generateCa()
    }
  }

  private generateCa(): void {
    const keys = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    })
    const certificatePem = createCertificateAuthority({
      privateKeyPem: keys.privateKey,
      publicSpkiDer: keys.publicKey,
      commonName: CA_COMMON_NAME,
      validityDays: CA_VALIDITY_DAYS
    })
    this.caCertificatePem = certificatePem
    this.caPrivateKeyPem = keys.privateKey
    const stored: StoredCaKey = this.options.encrypt
      ? { encrypted: true, value: this.options.encrypt(keys.privateKey) }
      : { encrypted: false, value: keys.privateKey }
    fs.writeFileSync(path.join(this.rootDir, CA_CERT_FILE), certificatePem, {
      encoding: 'utf8',
      mode: 0o600
    })
    fs.writeFileSync(path.join(this.rootDir, CA_KEY_FILE), JSON.stringify(stored), {
      encoding: 'utf8',
      mode: 0o600
    })
    this.options.log?.('已生成本地浏览器 CA')
  }

  private loadOrCreateLeaf(): TlsIdentity {
    try {
      const certificatePem = fs.readFileSync(path.join(this.rootDir, LEAF_CERT_FILE), 'utf8')
      const keyPem = fs.readFileSync(path.join(this.rootDir, LEAF_KEY_FILE), 'utf8')
      const cert = new X509Certificate(certificatePem)
      const ca = new X509Certificate(this.caCertificatePem)
      if (!cert.checkIssued(ca) || !cert.verify(ca.publicKey)) {
        throw new Error('叶子证书不是当前 CA 签发')
      }
      cert.checkPrivateKey(createPrivateKey(keyPem))
      if (!cert.subjectAltName?.includes('DNS:localhost') || !cert.subjectAltName.includes('IP Address:127.0.0.1')) {
        throw new Error('叶子证书缺少浏览器访问 SAN')
      }
      if (Date.parse(cert.validTo) - Date.now() < RENEW_BEFORE_MS) {
        throw new Error('叶子证书即将过期')
      }
      return {
        certificatePem,
        keyPem,
        fingerprintSha256: normalizeFingerprint(cert.fingerprint256),
        createdAt: fs.statSync(path.join(this.rootDir, LEAF_CERT_FILE)).mtime.toISOString()
      }
    } catch {
      return this.generateLeaf()
    }
  }

  private generateLeaf(): TlsIdentity {
    const keys = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    })
    const certificatePem = createSignedCertificate({
      privateKeyPem: keys.privateKey,
      publicSpkiDer: keys.publicKey,
      commonName: LEAF_COMMON_NAME,
      issuerCommonName: CA_COMMON_NAME,
      issuerPrivateKeyPem: this.caPrivateKeyPem,
      dnsNames: LEAF_DNS_NAMES,
      ipv4Addresses: LEAF_IPV4,
      validityDays: LEAF_VALIDITY_DAYS
    })
    fs.writeFileSync(path.join(this.rootDir, LEAF_CERT_FILE), certificatePem, {
      encoding: 'utf8',
      mode: 0o600
    })
    fs.writeFileSync(path.join(this.rootDir, LEAF_KEY_FILE), keys.privateKey, {
      encoding: 'utf8',
      mode: 0o600
    })
    const cert = new X509Certificate(certificatePem)
    return {
      certificatePem,
      keyPem: keys.privateKey,
      fingerprintSha256: normalizeFingerprint(cert.fingerprint256),
      createdAt: new Date().toISOString()
    }
  }
}
