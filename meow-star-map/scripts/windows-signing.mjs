#!/usr/bin/env node
/**
 * Windows Authenticode 签名（自签名证书）。
 *
 * 证书来源（按优先级）：
 *   - MSM_SIGN_PFX / CSC_LINK（路径或 base64）+ MSM_SIGN_PFX_PASSWORD / CSC_KEY_PASSWORD
 *   - %USERPROFILE%\.msm-signing 下的 pfx / thumbprint.txt / password.txt
 *
 * 签名证书必须与 installer/src-tauri/trust/root.cer 一致，否则安装器导入的根证书
 * 无法信任更新包。未配置证书时返回 null，由调用方保持未签名构建。
 */
import { spawnSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const DEFAULT_TIMESTAMP = 'http://timestamp.digicert.com'
const LOCAL_DIR = path.join(os.homedir(), '.msm-signing')
const LOCAL_PFX = path.join(LOCAL_DIR, 'meowstarmap-codesign.pfx')
const LOCAL_THUMB = path.join(LOCAL_DIR, 'thumbprint.txt')
const LOCAL_PASSWORD = path.join(LOCAL_DIR, 'password.txt')

function log(message) {
  console.log(`[sign] ${message}`)
}

function warn(message) {
  console.warn(`[sign] ⚠ ${message}`)
}

function fail(message) {
  throw new Error(`[sign] ${message}`)
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', ...options })
}

function runPowerShell(script, env = {}) {
  const file = path.join(os.tmpdir(), `msm-sign-${process.pid}-${Date.now()}.ps1`)
  fs.writeFileSync(file, script, 'utf8')
  try {
    return run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], {
      env: { ...process.env, ...env }
    })
  } finally {
    fs.rmSync(file, { force: true })
  }
}

function findSigntool() {
  if (process.env.MSM_SIGNTOOL) return process.env.MSM_SIGNTOOL
  const kits = path.join(
    process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    'Windows Kits',
    '10',
    'bin'
  )
  if (fs.existsSync(kits)) {
    const versions = fs
      .readdirSync(kits)
      .filter((version) => fs.existsSync(path.join(kits, version, 'x64', 'signtool.exe')))
      .sort()
      .reverse()
    if (versions[0]) return path.join(kits, versions[0], 'x64', 'signtool.exe')
  }
  const found = run('where', ['signtool.exe'])
  if (found.status === 0) {
    const first = found.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean)
    if (first) return first
  }
  return null
}

function certificateThumbprint(cerFile) {
  const cert = new X509Certificate(fs.readFileSync(cerFile))
  return createHash('sha1').update(cert.raw).digest('hex').toUpperCase()
}

function certInStore(thumbprint) {
  const result = run('certutil', ['-user', '-store', 'My', thumbprint])
  return result.status === 0
}

function importPfx(pfxFile, password) {
  const result = runPowerShell(
    `$ErrorActionPreference = 'Stop'
$pwd = ConvertTo-SecureString -String $env:MSM_SIGN_PASSWORD -Force -AsPlainText
$certs = Import-PfxCertificate -FilePath $env:MSM_SIGN_PFX -CertStoreLocation 'Cert:\\CurrentUser\\My' -Password $pwd
$cert = $certs | Where-Object { $_.HasPrivateKey } | Select-Object -First 1
if ($null -eq $cert) { Write-Error 'PFX contains no code-signing certificate with a private key'; exit 2 }
Write-Output $cert.Thumbprint
`,
    { MSM_SIGN_PFX: pfxFile, MSM_SIGN_PASSWORD: password }
  )
  if (result.status !== 0) fail(`导入 PFX 失败: ${(result.stderr || result.stdout || '').trim()}`)
  const thumbprint = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .pop()
  if (!thumbprint) fail('导入 PFX 后未取得证书指纹')
  return thumbprint.toUpperCase()
}

function materializePfx(value) {
  if (fs.existsSync(value)) return { file: value, temporary: false }
  const base64 = value.replace(/\s+/g, '')
  const bytes = Buffer.from(base64, 'base64')
  if (bytes.length === 0 || bytes[0] !== 0x30) fail('MSM_SIGN_PFX 既不是文件路径也不是有效 base64 PFX')
  const file = path.join(os.tmpdir(), `msm-sign-${process.pid}.pfx`)
  fs.writeFileSync(file, bytes, { mode: 0o600 })
  return { file, temporary: true }
}

/**
 * @param {{ root?: string, required?: boolean }} options
 * @returns {null | { thumbprint: string, signtool: string, timestampUrl: string | null, source: string }}
 */
export function resolveSigning({ root = process.cwd(), required = false } = {}) {
  if (['1', 'true'].includes(String(process.env.MSM_SIGN_DISABLE ?? '').toLowerCase())) {
    if (required) fail('MSM_SIGN_DISABLE 与签名要求冲突')
    return null
  }

  const trustCer = path.join(root, 'installer', 'src-tauri', 'trust', 'root.cer')
  if (!fs.existsSync(trustCer)) {
    if (required) fail(`缺少根证书 ${trustCer}`)
    return null
  }
  const expected = certificateThumbprint(trustCer)
  const signtool = findSigntool()

  const pfxValue = process.env.MSM_SIGN_PFX || process.env.CSC_LINK
  const pfxPassword = process.env.MSM_SIGN_PFX_PASSWORD ?? process.env.CSC_KEY_PASSWORD
  let thumbprint
  let source

  if (pfxValue) {
    if (!pfxPassword) fail('已提供 PFX，但缺少 MSM_SIGN_PFX_PASSWORD / CSC_KEY_PASSWORD')
    if (!signtool) fail('未找到 signtool.exe')
    const pfx = materializePfx(pfxValue)
    try {
      thumbprint = importPfx(pfx.file, pfxPassword)
      source = 'pfx-env'
    } finally {
      if (pfx.temporary) fs.rmSync(pfx.file, { force: true })
    }
  } else if (fs.existsSync(LOCAL_THUMB)) {
    thumbprint = fs.readFileSync(LOCAL_THUMB, 'utf8').trim().toUpperCase()
    source = 'local-store'
    if (!certInStore(thumbprint) && fs.existsSync(LOCAL_PFX) && fs.existsSync(LOCAL_PASSWORD)) {
      thumbprint = importPfx(LOCAL_PFX, fs.readFileSync(LOCAL_PASSWORD, 'utf8').trim())
      source = 'local-pfx'
    }
    if (!certInStore(thumbprint)) fail(`本机证书库缺少 ${thumbprint}，请运行 npm run sign:cert`)
  } else if (fs.existsSync(LOCAL_PFX) && fs.existsSync(LOCAL_PASSWORD)) {
    thumbprint = importPfx(LOCAL_PFX, fs.readFileSync(LOCAL_PASSWORD, 'utf8').trim())
    source = 'local-pfx'
  } else {
    if (required) fail('未配置代码签名证书（MSM_SIGN_PFX 或 npm run sign:cert）')
    log('未配置证书，保持未签名构建')
    return null
  }

  if (!signtool) fail('未找到 signtool.exe')
  if (thumbprint !== expected) {
    fail(`签名证书 ${thumbprint} 与内置根证书 ${expected} 不一致；请用同一证书重签或更新 root.cer`)
  }

  const timestampEnv = String(process.env.MSM_SIGN_TIMESTAMP ?? '').toLowerCase()
  const timestampUrl =
    timestampEnv === '0' || timestampEnv === 'false' || timestampEnv === 'none'
      ? null
      : process.env.MSM_TIMESTAMP_URL || DEFAULT_TIMESTAMP

  log(`证书 ${thumbprint}（${source}）`)
  return { thumbprint, signtool, timestampUrl, source }
}

export function verifySignature(config, file) {
  const result = runPowerShell(
    `$ErrorActionPreference = 'Stop'
$sig = Get-AuthenticodeSignature -FilePath $env:MSM_VERIFY_FILE
if ($null -eq $sig.SignerCertificate) { Write-Output 'NotSigned'; exit 2 }
if ($sig.SignerCertificate.Thumbprint -ne $env:MSM_VERIFY_THUMB) {
  Write-Output ('ThumbMismatch:' + $sig.SignerCertificate.Thumbprint)
  exit 3
}
if ($sig.Status -in @('NotSigned', 'HashMismatch', 'Incompatible')) {
  Write-Output $sig.Status
  exit 4
}
Write-Output $sig.Status
`,
    { MSM_VERIFY_FILE: file, MSM_VERIFY_THUMB: config.thumbprint }
  )
  const status = (result.stdout || '').trim()
  if (result.status !== 0) fail(`签名校验失败: ${status || result.stderr.trim()}`)
  return status
}

export function signFile(config, file, label) {
  if (!fs.existsSync(file)) fail(`待签名文件不存在: ${file}`)
  const base = ['sign', '/sha1', config.thumbprint, '/fd', 'sha256']
  const timestampArgs = config.timestampUrl
    ? ['/td', 'sha256', '/tr', config.timestampUrl]
    : []
  let result = run(config.signtool, [...base, ...timestampArgs, file])
  if (result.status !== 0 && config.timestampUrl) {
    warn(`时间戳服务不可用，改用无时间戳签名（${label}）`)
    result = run(config.signtool, [...base, file])
  }
  if (result.status !== 0) {
    fail(`签名失败（${label}）: ${(result.stderr || result.stdout || '').trim()}`)
  }
  const status = verifySignature(config, file)
  log(`✓ ${label}: ${status}`)
}

async function main() {
  const args = process.argv.slice(2)
  const fileArg = args.find((arg) => arg.startsWith('--file='))
  if (!fileArg) {
    console.error('用法: node scripts/windows-signing.mjs --file=<exe>')
    process.exit(1)
  }
  const config = resolveSigning({ root: process.cwd(), required: true })
  signFile(config, path.resolve(process.cwd(), fileArg.slice('--file='.length)), '指定文件')
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  main().catch((err) => {
    console.error(err.message)
    process.exit(1)
  })
}
