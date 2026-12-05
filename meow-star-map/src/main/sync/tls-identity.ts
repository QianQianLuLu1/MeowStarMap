import { createPrivateKey, generateKeyPairSync, X509Certificate } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createSelfSignedCertificate, normalizeFingerprint } from './cert-der'

const CERT_FILE = 'server.crt'
const KEY_FILE = 'server.key'
const COMMON_NAME = 'Meow Star Map Local'
const SAN_DNS_NAME = 'wxnn.local'

export interface TlsIdentity {
  certificatePem: string
  keyPem: string
  fingerprintSha256: string
  createdAt: string | null
}

/** 局域网同步 TLS 身份：宿主持有私钥，插件只应拿到指纹/证书 */
export class TlsIdentityService {
  private cached: TlsIdentity | null = null

  constructor(
    private readonly rootDir: string,
    private readonly log: (message: string) => void = () => {}
  ) {}

  getOrCreate(): TlsIdentity {
    if (this.cached) return this.cached
    const loaded = this.load()
    if (loaded) {
      this.cached = loaded
      return loaded
    }
    const created = this.generate()
    this.cached = created
    return created
  }

  private certPath(): string {
    return path.join(this.rootDir, CERT_FILE)
  }

  private keyPath(): string {
    return path.join(this.rootDir, KEY_FILE)
  }

  private load(): TlsIdentity | null {
    try {
      const certificatePem = fs.readFileSync(this.certPath(), 'utf8')
      const keyPem = fs.readFileSync(this.keyPath(), 'utf8')
      const cert = new X509Certificate(certificatePem)
      if (!cert.checkPrivateKey(createPrivateKey(keyPem))) throw new Error('证书与私钥不匹配')
      return {
        certificatePem,
        keyPem,
        fingerprintSha256: normalizeFingerprint(cert.fingerprint256),
        createdAt: fs.statSync(this.certPath()).mtime.toISOString()
      }
    } catch {
      return null
    }
  }

  private generate(): TlsIdentity {
    const keys = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    })
    const certificatePem = createSelfSignedCertificate({
      privateKeyPem: keys.privateKey,
      publicSpkiDer: keys.publicKey,
      commonName: COMMON_NAME,
      sanDnsName: SAN_DNS_NAME
    })
    fs.mkdirSync(this.rootDir, { recursive: true })
    fs.writeFileSync(this.keyPath(), keys.privateKey, { encoding: 'utf8', mode: 0o600 })
    fs.writeFileSync(this.certPath(), certificatePem, 'utf8')
    this.log('[sync] TLS 身份已生成')
    return {
      certificatePem,
      keyPem: keys.privateKey,
      fingerprintSha256: normalizeFingerprint(new X509Certificate(certificatePem).fingerprint256),
      createdAt: new Date().toISOString()
    }
  }
}
