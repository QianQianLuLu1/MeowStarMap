#!/usr/bin/env node
/**
 * 生成/恢复本机自签名代码签名证书，并同步公开根证书到安装器资源。
 *
 * 私钥只落在 %USERPROFILE%\.msm-signing（已加入 .gitignore），不入仓；
 * 公开证书 installer/src-tauri/trust/root.cer 随安装器分发，用于安装后导入信任。
 *
 * 用法：
 *   npm run sign:cert
 *   npm run sign:cert -- --force   # 重新生成（会让旧根证书失效）
 */
import { spawnSync } from 'node:child_process'
import { createHash, X509Certificate, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const trustCer = path.join(root, 'installer', 'src-tauri', 'trust', 'root.cer')
const localDir = path.join(os.homedir(), '.msm-signing')
const pfxFile = path.join(localDir, 'meowstarmap-codesign.pfx')
const cerFile = path.join(localDir, 'meowstarmap-codesign.cer')
const thumbFile = path.join(localDir, 'thumbprint.txt')
const passwordFile = path.join(localDir, 'password.txt')

function fail(message) {
  console.error(`[sign:cert] ✗ ${message}`)
  process.exit(1)
}

function run(command, args, options = {}) {
  return spawnSync(command, args, { encoding: 'utf8', ...options })
}

function runPowerShell(script, env = {}) {
  const file = path.join(os.tmpdir(), `msm-cert-${process.pid}-${Date.now()}.ps1`)
  fs.writeFileSync(file, script, 'utf8')
  try {
    return run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file], {
      env: { ...process.env, ...env }
    })
  } finally {
    fs.rmSync(file, { force: true })
  }
}

function certInStore(thumbprint) {
  return run('certutil', ['-user', '-store', 'My', thumbprint]).status === 0
}

function importPfx(password) {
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
  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .pop()
    ?.toUpperCase()
}

function thumbprintOf(file) {
  const cert = new X509Certificate(fs.readFileSync(file))
  return createHash('sha1').update(cert.raw).digest('hex').toUpperCase()
}

function describe(file) {
  const cert = new X509Certificate(fs.readFileSync(file))
  return { subject: cert.subject.replace(/\n/g, ', '), validTo: cert.validTo }
}

function restrictDirectory() {
  const user = process.env.USERNAME
  if (!user) return
  run('icacls', [localDir, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)F`], { stdio: 'ignore' })
}

function publishCer(source) {
  fs.mkdirSync(path.dirname(trustCer), { recursive: true })
  fs.copyFileSync(source, trustCer)
}

function reuseExisting() {
  if (!certInStore(thumbprintOf(cerFile))) {
    if (!fs.existsSync(passwordFile)) fail('证书不在本机证书库，且缺少 password.txt')
    const thumbprint = importPfx(fs.readFileSync(passwordFile, 'utf8').trim())
    if (!thumbprint) fail('导入 PFX 后未取得证书指纹')
    fs.writeFileSync(thumbFile, `${thumbprint}\n`, 'utf8')
  }
  publishCer(cerFile)
  const info = describe(cerFile)
  console.log(`[sign:cert] ✓ 复用本机证书`)
  console.log(`[sign:cert]   Subject: ${info.subject}`)
  console.log(`[sign:cert]   ValidTo: ${info.validTo}`)
  console.log(`[sign:cert]   Thumb:   ${thumbprintOf(cerFile)}`)
  console.log(`[sign:cert]   根证书:  ${path.relative(root, trustCer)}`)
}

function createNew() {
  const password = randomBytes(24).toString('base64url')
  fs.mkdirSync(localDir, { recursive: true })
  const result = runPowerShell(
    String.raw`$ErrorActionPreference = 'Stop'
$dir = $env:MSM_SIGN_DIR
$cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=MeowStarMap, O=MeowStarMap' -FriendlyName 'MeowStarMap Code Signing' -CertStoreLocation 'Cert:\CurrentUser\My' -KeyExportPolicy Exportable -NotAfter (Get-Date).AddYears(5) -HashAlgorithm SHA256
$pwd = ConvertTo-SecureString -String $env:MSM_SIGN_PASSWORD -Force -AsPlainText
Export-PfxCertificate -Cert $cert -FilePath (Join-Path $dir 'meowstarmap-codesign.pfx') -Password $pwd | Out-Null
Export-Certificate -Cert $cert -FilePath (Join-Path $dir 'meowstarmap-codesign.cer') -Type CERT | Out-Null
$cert.Thumbprint | Set-Content -Encoding ascii (Join-Path $dir 'thumbprint.txt')
Write-Output $cert.Thumbprint
`,
    { MSM_SIGN_DIR: localDir, MSM_SIGN_PASSWORD: password }
  )
  if (result.status !== 0) fail(`生成证书失败: ${(result.stderr || result.stdout || '').trim()}`)
  fs.writeFileSync(passwordFile, `${password}\n`, 'utf8')
  fs.writeFileSync(thumbFile, `${result.stdout.trim()}\n`, 'utf8')
  restrictDirectory()
  publishCer(cerFile)
  const info = describe(cerFile)
  console.log('[sign:cert] ✓ 已生成自签名代码签名证书')
  console.log(`[sign:cert]   Subject: ${info.subject}`)
  console.log(`[sign:cert]   ValidTo: ${info.validTo}`)
  console.log(`[sign:cert]   Thumb:   ${thumbprintOf(cerFile)}`)
  console.log(`[sign:cert]   私钥:    ${pfxFile}`)
  console.log(`[sign:cert]   根证书:  ${path.relative(root, trustCer)}`)
}

function printCiHint() {
  console.log('[sign:cert] CI 需要设置两个 secret：')
  console.log('[sign:cert]   WINDOWS_SIGN_PFX_BASE64 = 对 pfx 做 base64')
  console.log('[sign:cert]   WINDOWS_SIGN_PFX_PASSWORD = password.txt 的内容')
  console.log(
    '[sign:cert]   生成 base64：powershell -NoProfile -Command "[Convert]::ToBase64String([IO.File]::ReadAllBytes(\'<pfx 路径>\'))"'
  )
}

const force = process.argv.includes('--force')
if (!force && fs.existsSync(pfxFile) && fs.existsSync(cerFile) && fs.existsSync(thumbFile)) {
  reuseExisting()
} else {
  createNew()
}
printCiHint()
