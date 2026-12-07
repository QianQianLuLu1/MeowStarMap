#!/usr/bin/env node
/**
 * 开发机本地 TLS 证书（仅用于 localhost mock/独立服务）。
 *
 * 用法：
 *   npm run dev-cert                 # 生成并安装到 CurrentUser 根证书库
 *   npm run dev-cert -- --no-install # 只生成证书，不修改系统信任库
 *   npm run dev-cert -- --reset      # 清空默认目录后重建
 *
 * 这不是插件包作者签名；正式浏览器服务由宿主本地 CA（browser: true）负责。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPrivateKey, generateKeyPairSync, X509Certificate } from 'node:crypto'
import {
  createCertificateAuthority,
  createSignedCertificate
} from '../src/main/sync/cert-der'
import { windowsRootCertificateStore } from '../src/main/sync/root-certificate-store'

const CA_CERT = 'root-ca.crt'
const CA_KEY = 'root-ca.key'
const LEAF_CERT = 'server.crt'
const LEAF_KEY = 'server.key'
const CA_CN = 'MeowStarMap Dev CA'
const LEAF_CN = 'MeowStarMap Dev Service'
const DNS_NAMES = ['localhost']
const IPV4 = ['127.0.0.1']

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`
  const hit = process.argv.find((value) => value.startsWith(prefix))
  return hit?.slice(prefix.length)
}

function generateKeyPair(): { privateKey: string; publicSpki: Buffer } {
  const keys = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  })
  return { privateKey: keys.privateKey, publicSpki: keys.publicKey }
}

function write(file: string, content: string): void {
  fs.writeFileSync(file, content, { encoding: 'utf8', mode: 0o600 })
}

function ensureCa(dir: string): { cert: string; key: string } {
  const certFile = path.join(dir, CA_CERT)
  const keyFile = path.join(dir, CA_KEY)
  try {
    const cert = fs.readFileSync(certFile, 'utf8')
    const key = fs.readFileSync(keyFile, 'utf8')
    const parsed = new X509Certificate(cert)
    if (!parsed.ca) throw new Error('CA 标志缺失')
    parsed.checkPrivateKey(createPrivateKey(key))
    if (Date.parse(parsed.validTo) - Date.now() < 30 * 24 * 60 * 60_000) {
      throw new Error('CA 证书即将过期')
    }
    return { cert, key }
  } catch {
    const pair = generateKeyPair()
    const cert = createCertificateAuthority({
      privateKeyPem: pair.privateKey,
      publicSpkiDer: pair.publicSpki,
      commonName: CA_CN,
      validityDays: 3650
    })
    write(certFile, cert)
    write(keyFile, pair.privateKey)
    return { cert, key: pair.privateKey }
  }
}

function ensureLeaf(dir: string, ca: { cert: string; key: string }): {
  cert: string
  key: string
} {
  const certFile = path.join(dir, LEAF_CERT)
  const keyFile = path.join(dir, LEAF_KEY)
  try {
    const certPem = fs.readFileSync(certFile, 'utf8')
    const key = fs.readFileSync(keyFile, 'utf8')
    const cert = new X509Certificate(certPem)
    const caCert = new X509Certificate(ca.cert)
    if (!cert.checkIssued(caCert) || !cert.verify(caCert.publicKey)) {
      throw new Error('叶子证书不属于当前 CA')
    }
    if (!cert.subjectAltName?.includes('DNS:localhost') || !cert.subjectAltName.includes('IP Address:127.0.0.1')) {
      throw new Error('叶子证书缺少 localhost SAN')
    }
    if (Date.parse(cert.validTo) - Date.now() < 30 * 24 * 60 * 60_000) {
      throw new Error('叶子证书即将过期')
    }
    return { cert: certPem, key }
  } catch {
    const pair = generateKeyPair()
    const cert = createSignedCertificate({
      privateKeyPem: pair.privateKey,
      publicSpkiDer: pair.publicSpki,
      commonName: LEAF_CN,
      issuerCommonName: CA_CN,
      issuerPrivateKeyPem: ca.key,
      dnsNames: DNS_NAMES,
      ipv4Addresses: IPV4,
      validityDays: 365
    })
    write(certFile, cert)
    write(keyFile, pair.privateKey)
    return { cert, key: pair.privateKey }
  }
}

async function main(): Promise<void> {
  const dir = path.resolve(argValue('dir') ?? path.join(os.homedir(), '.meowstarmap', 'dev-cert'))
  if (process.argv.includes('--reset')) fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })

  const ca = ensureCa(dir)
  ensureLeaf(dir, ca)
  const caCert = new X509Certificate(ca.cert)
  const thumbprint = caCert.fingerprint.replace(/:/g, '').toUpperCase()

  console.log('开发机 TLS 证书已就绪（仅用于 localhost mock/独立服务）')
  console.log(`目录：${dir}`)
  console.log(`服务证书：${path.join(dir, LEAF_CERT)}`)
  console.log(`服务私钥：${path.join(dir, LEAF_KEY)}`)
  console.log(`CA 证书：${path.join(dir, CA_CERT)}`)
  console.log(`CA 指纹：${thumbprint}`)

  if (!process.argv.includes('--no-install')) {
    try {
      await windowsRootCertificateStore.ensureInstalled(ca.cert, thumbprint)
      console.log('系统信任：已安装到 CurrentUser 受信任根证书库')
      console.log('提示：Chrome/Edge 可能需要重启后才能识别；Firefox 不保证。')
    } catch (error) {
      console.error(`系统信任安装失败：${error instanceof Error ? error.message : String(error)}`)
      console.error(`可手动导入 ${path.join(dir, CA_CERT)}，或使用 --no-install 只生成证书。`)
      process.exitCode = 1
    }
  } else {
    console.log('系统信任：已跳过（--no-install）')
  }

  console.log('示例服务地址：https://127.0.0.1:8443')
  console.log(`移除信任：certutil -user -delstore Root ${thumbprint}`)
  console.log('注意：开发 CA 私钥仅保存在本机，不要提交到 git 或分发给其他人。')
}

void main()
