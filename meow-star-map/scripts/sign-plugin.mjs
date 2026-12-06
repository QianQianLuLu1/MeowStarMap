#!/usr/bin/env node
/**
 * 插件包签名工具（Ed25519，离线）。
 *
 * - 生成密钥：node scripts/sign-plugin.mjs --gen-key my-key.pem
 * - 作者签名：node scripts/sign-plugin.mjs <插件目录> --key my-key.pem
 * - 市场签名：node scripts/sign-plugin.mjs <插件目录> --key my-key.pem --kid msm --market-key market.pem
 *
 * 摘要算法与客户端 src/main/plugins/signature.ts 保持一致：
 * 除 manifest.json 外按相对路径排序取 `路径\0sha256\n`，再拼 `manifest\0<去掉 signatures 的规范化 JSON>`。
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex')
}

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = canonicalValue(value[key])
    }
    return out
  }
  return value
}

function canonicalJson(value) {
  return JSON.stringify(canonicalValue(value))
}

function readDirFiles(root) {
  const files = new Map()
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full, rel)
      else if (entry.isFile()) files.set(rel, fs.readFileSync(full))
    }
  }
  walk(root, '')
  return files
}

function packageDigest(files, rawManifest) {
  const chunks = []
  for (const rel of [...files.keys()].filter((name) => name !== 'manifest.json').sort()) {
    chunks.push(Buffer.from(`${rel}\u0000${sha256Hex(files.get(rel))}\n`, 'utf8'))
  }
  const unsigned = { ...rawManifest }
  delete unsigned.signatures
  chunks.push(Buffer.from(`manifest\u0000${canonicalJson(unsigned)}`, 'utf8'))
  return sha256Hex(Buffer.concat(chunks))
}

function rawPublicKey(privateKeyPem) {
  const key = createPublicKey(createPrivateKey(privateKeyPem))
  const der = key.export({ format: 'der', type: 'spki' })
  return Buffer.from(der.subarray(der.length - 32))
}

function signDigest(privateKeyPem, digest) {
  return sign(null, Buffer.from(digest, 'utf8'), createPrivateKey(privateKeyPem))
}

function parseArgs(argv) {
  const args = { dir: null, key: null, kid: null, marketKey: null, genKey: null }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--key') args.key = argv[++index]
    else if (arg === '--kid') args.kid = argv[++index]
    else if (arg === '--market-key') args.marketKey = argv[++index]
    else if (arg === '--gen-key') args.genKey = argv[++index]
    else if (!args.dir) args.dir = arg
  }
  return args
}

const args = parseArgs(process.argv.slice(2))

if (args.genKey) {
  const { privateKey } = generateKeyPairSync('ed25519')
  fs.writeFileSync(
    args.genKey,
    privateKey.export({ format: 'pem', type: 'pkcs8' }),
    'utf-8'
  )
  const publicRaw = rawPublicKey(fs.readFileSync(args.genKey, 'utf-8'))
  console.log(`已生成私钥：${args.genKey}`)
  console.log(`公钥（base64url）：${publicRaw.toString('base64url')}`)
  process.exit(0)
}

if (!args.dir || !args.key) {
  console.error('用法：node scripts/sign-plugin.mjs <插件目录> --key <私钥.pem> [--kid <kid> --market-key <私钥.pem>]')
  process.exit(1)
}

const manifestPath = path.join(args.dir, 'manifest.json')
const rawManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
const files = readDirFiles(args.dir)
const digest = packageDigest(files, rawManifest)
const privateKeyPem = fs.readFileSync(args.key, 'utf-8')

const authorPublicRaw = rawPublicKey(privateKeyPem)
const authorSignature = `msm1:author:${authorPublicRaw.toString('base64url')}:${signDigest(
  privateKeyPem,
  digest
).toString('base64url')}`

let marketplaceSignature = rawManifest.signatures?.marketplace
if (args.marketKey) {
  if (!args.kid) {
    console.error('使用 --market-key 时必须提供 --kid')
    process.exit(1)
  }
  const marketPrivate = fs.readFileSync(args.marketKey, 'utf-8')
  marketplaceSignature = `msm1:market:${args.kid}:${signDigest(marketPrivate, digest).toString(
    'base64url'
  )}`
}

const nextManifest = {
  ...rawManifest,
  signatures: {
    author: authorSignature,
    ...(marketplaceSignature ? { marketplace: marketplaceSignature } : {})
  }
}
fs.writeFileSync(manifestPath, `${JSON.stringify(nextManifest, null, 2)}\n`, 'utf-8')

console.log(`摘要：${digest}`)
console.log(`作者指纹：${sha256Hex(authorPublicRaw)}`)
console.log(`作者公钥：${authorPublicRaw.toString('base64url')}`)
console.log(`已写入 ${manifestPath}；重新打包 zip 即可安装。`)
