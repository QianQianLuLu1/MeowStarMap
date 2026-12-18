#!/usr/bin/env node
/**
 * 一键构建自研安装器（Tauri）：
 *   1. 从 win-unpacked 生成 payload.zip + sha256 清单；
 *   2. 调用 tauri build --no-bundle 产出安装器 exe；
 *   3. 复制为 release/MeowStarMap-Installer-<version>.exe；
 *   4. 生成正式 latest.yml 与兼容 latest-installer.yml（均指向 Tauri 安装器）。
 *
 * 用法（仓库根目录）：
 *   node scripts/build-installer.mjs
 *   node scripts/build-installer.mjs --payload-only
 *   node scripts/build-installer.mjs --record-nsis-identity
 *   node scripts/build-installer.mjs --unpacked=release/win-unpacked --out=release/payload.zip
 *
 * 说明：本机 Rust 未写 PATH，脚本会自动前置 %USERPROFILE%\.cargo\bin。
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { embedPayload } from './installer-payload.mjs'
import { computeUnpackedManifest } from './unpacked-manifest.mjs'
import { verifyReleaseArtifacts } from './verify-release-artifacts.mjs'
import { checkBrandIcons } from './build-icons.mjs'
import { resolveSigning, signFile } from './windows-signing.mjs'

const root = process.cwd()
const installerDir = path.join(root, 'installer')

function argValue(name, fallback) {
  const prefix = `--${name}=`
  const hit = process.argv.find((arg) => arg.startsWith(prefix))
  return hit === undefined ? fallback : hit.slice(prefix.length)
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const version = pkg.version
if (typeof version !== 'string' || version.length === 0) fail('package.json 缺少 version')
const productName = pkg.build?.productName ?? pkg.productName ?? 'MeowStarMap'
const signing = resolveSigning({
  root,
  required: process.env.MSM_SIGN_REQUIRED === '1'
})

const payloadOnly = process.argv.includes('--payload-only')
const recordNsisIdentity = process.argv.includes('--record-nsis-identity')
const unpacked = path.resolve(root, argValue('unpacked', 'release/win-unpacked'))
const payloadOut = path.resolve(root, argValue('out', 'release/payload.zip'))
const releaseDir = path.join(root, 'release')
const appAsar = path.join(unpacked, 'resources', 'app.asar')
const appExe = path.join(unpacked, `${productName}.exe`)
const nsis = path.join(releaseDir, `MeowStarMap-Setup-${version}.exe`)
const identityPath = path.join(releaseDir, 'build-identity.json')

function fail(message) {
  console.error(`[build-installer] ✗ ${message}`)
  process.exit(1)
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.error) {
    fail(`${command} 启动失败: ${result.error.message}`)
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

function hashFile(file) {
  const handle = fs.openSync(file, 'r')
  const hash = createHash('sha256')
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  try {
    const size = fs.fstatSync(handle).size
    let position = 0
    while (position < size) {
      const bytesRead = fs.readSync(
        handle,
        buffer,
        0,
        Math.min(buffer.length, size - position),
        position
      )
      if (bytesRead <= 0) fail(`读取文件失败: ${file}`)
      hash.update(buffer.subarray(0, bytesRead))
      position += bytesRead
    }
  } finally {
    fs.closeSync(handle)
  }
  return hash.digest('hex')
}

/** 发布包必须在客户端构建期注入端点；回落到本机端点会让线上只有安装数没有日活。 */
function verifyClientTelemetryEndpoint() {
  const archive = fs.readFileSync(appAsar).toString('latin1')
  const fnStart = archive.indexOf('function resolveTelemetryEndpoint')
  if (fnStart < 0) fail('无法在客户端 app.asar 中定位埋点端点解析逻辑')
  const block = archive.slice(fnStart, fnStart + 512)
  const marker = block.indexOf('runtimeUrl,')
  if (marker < 0) fail('无法从客户端 app.asar 解析构建期埋点端点')
  const startQuote = block.indexOf('"', marker)
  let endQuote = -1
  if (startQuote >= 0) {
    for (let index = startQuote + 1; index < block.length; index += 1) {
      if (block[index] === '\\') {
        index += 1
        continue
      }
      if (block[index] === '"') {
        endQuote = index
        break
      }
    }
  }
  if (startQuote < 0 || endQuote < 0) fail('无法从客户端 app.asar 解析构建期埋点端点')
  let compiled
  try {
    compiled = JSON.parse(block.slice(startQuote, endQuote + 1))
  } catch {
    fail('客户端构建期埋点端点格式异常')
  }
  if (typeof compiled !== 'string' || compiled.trim() === '') {
    fail('客户端构建未注入 MSM_TELEMETRY_URL，发布包会回落到本机端点；请设置环境变量后重新构建')
  }
  console.log(`[build-installer] ✓ 客户端埋点端点: ${compiled}`)
}

const PACKAGED_INPUT_PATHS = [
  'src',
  'resources',
  'package.json',
  'package-lock.json',
  'electron.vite.config.ts',
  'plugins/nikki-decoder-plugin',
  'installer',
  'scripts',
  '.github'
]

function packagedInputsHead() {
  const result = spawnSync('git', ['log', '-1', '--format=%H', '--', ...PACKAGED_INPUT_PATHS], {
    cwd: root,
    encoding: 'utf8'
  })
  if (result.status !== 0) fail(`无法读取打包输入提交: ${result.stderr}`)
  return result.stdout.trim()
}

function recordBuildIdentity() {
  if (!fs.existsSync(nsis)) fail(`缺少 NSIS 安装器: ${nsis}`)
  const dirty = spawnSync('git', ['status', '--porcelain', '--', ...PACKAGED_INPUT_PATHS], {
    cwd: root,
    encoding: 'utf8'
  })
  if (dirty.status !== 0) fail(`无法读取打包输入工作区: ${dirty.stderr}`)
  const identity = {
    version,
    packagedInputsHead: packagedInputsHead(),
    worktreeDirty: dirty.stdout.trim() !== '',
    appAsarSize: fs.statSync(appAsar).size,
    appAsarSha256: hashFile(appAsar),
    ...computeUnpackedManifest(unpacked),
    nsisSize: fs.statSync(nsis).size,
    nsisSha256: hashFile(nsis),
    recordedAt: new Date().toISOString()
  }
  fs.mkdirSync(releaseDir, { recursive: true })
  const staging = `${identityPath}.tmp`
  fs.writeFileSync(staging, `${JSON.stringify(identity, null, 2)}\n`, 'utf8')
  fs.renameSync(staging, identityPath)
  console.log(`[build-installer] ✓ 同源构建标识: ${path.relative(root, identityPath)}`)
}

function verifyBuildIdentity() {
  if (!fs.existsSync(identityPath)) {
    console.log('[build-installer] 未找到 build-identity.json；本次不声明 NSIS/Tauri 同源')
    return
  }
  let identity
  try {
    identity = JSON.parse(fs.readFileSync(identityPath, 'utf8'))
  } catch (err) {
    fail(`build identity 无法解析: ${err.message}`)
  }
  const appAsarStat = fs.statSync(appAsar)
  if (identity?.version !== version) fail('build identity version mismatch')
  if (identity.appAsarSize !== appAsarStat.size) fail('build identity app.asar size mismatch')
  if (identity.appAsarSha256 !== hashFile(appAsar)) {
    fail('build identity app.asar SHA-256 mismatch')
  }
  const unpackedManifest = computeUnpackedManifest(unpacked)
  if (
    identity.unpackedTreeSha256 !== unpackedManifest.unpackedTreeSha256 ||
    identity.unpackedFileCount !== unpackedManifest.unpackedFileCount ||
    identity.unpackedSize !== unpackedManifest.unpackedSize
  ) {
    fail('build identity unpacked tree mismatch')
  }
  if (
    typeof identity.nsisSha256 !== 'string' ||
    typeof identity.nsisSize !== 'number' ||
    !fs.existsSync(nsis)
  ) {
    fail('build identity 缺少有效 NSIS 标识')
  }
  const nsisStat = fs.statSync(nsis)
  if (identity.nsisSize !== nsisStat.size) fail('build identity NSIS size mismatch')
  if (identity.nsisSha256 !== hashFile(nsis)) fail('build identity NSIS SHA-256 mismatch')
}

if (!fs.existsSync(appAsar)) {
  fail(
    `win-unpacked 不存在或缺 resources/app.asar（${unpacked}）；请先执行 npm run build 并 electron-builder --win --dir`
  )
}

let brandManifest
try {
  brandManifest = await checkBrandIcons(root)
} catch (error) {
  fail(`图标资源校验失败: ${error instanceof Error ? error.message : String(error)}`)
}
const unpackedIcons = path.join(unpacked, 'resources', 'icons')
for (const [relative, entry] of Object.entries(brandManifest.files)) {
  if (!relative.startsWith('resources/icons/')) continue
  const name = path.basename(relative)
  const file = path.join(unpackedIcons, name)
  if (!fs.existsSync(file)) fail(`win-unpacked 缺少图标资源: ${relative}`)
  if (hashFile(file) !== entry.sha256) fail(`win-unpacked 图标资源已陈旧: ${relative}`)
}

if (recordNsisIdentity) {
  recordBuildIdentity()
  process.exit(0)
}
verifyBuildIdentity()
verifyClientTelemetryEndpoint()

if (!fs.existsSync(path.join(installerDir, 'node_modules'))) {
  fail('installer/node_modules 不存在，请先执行 `cd installer && npm install`')
}

console.log(`[build-installer] 载荷源: ${unpacked}`)
console.log(`[build-installer] 载荷输出: ${payloadOut}`)
if (signing) {
  if (!fs.existsSync(appExe)) fail(`缺少客户端 exe: ${appExe}`)
  signFile(signing, appExe, '客户端 exe')
} else {
  console.log('[build-installer] 未配置签名证书，客户端 exe 保持未签名')
}
run(process.execPath, [
  path.join(installerDir, 'scripts', 'build-payload.mjs'),
  `--unpacked=${unpacked}`,
  `--out=${payloadOut}`,
  `--version=${version}`
])

if (payloadOnly) {
  console.log('[build-installer] ✓ --payload-only，已生成载荷')
  process.exit(0)
}

const cargoBin = path.join(process.env.USERPROFILE ?? '', '.cargo', 'bin')
const env = { ...process.env }
if (fs.existsSync(cargoBin)) {
  // Windows 环境变量名大小写不敏感，但 Node 的 env 对象保留大小写（本机为 Path）；
  // 必须改已经存在的键，否则会同时存在 Path/PATH 两个键，cmd 可能取到被清空的那个。
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'Path'
  env[pathKey] = `${cargoBin}${path.delimiter}${env[pathKey] ?? ''}`
}

console.log('[build-installer] 构建 Tauri 安装器（tauri build --no-bundle）…')
const tauriCli = path.join(installerDir, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')
if (!fs.existsSync(tauriCli)) fail(`未找到 tauri CLI: ${tauriCli}`)
run(process.execPath, [tauriCli, 'build', '--no-bundle'], { cwd: installerDir, env })

const builtExe = path.join(
  installerDir,
  'src-tauri',
  'target',
  'release',
  'meowstarmap-installer.exe'
)
if (!fs.existsSync(builtExe)) {
  fail(`未找到构建产物: ${builtExe}`)
}

fs.mkdirSync(releaseDir, { recursive: true })
const installerExe = path.join(releaseDir, `MeowStarMap-Installer-${version}.exe`)
const stagingExe = `${installerExe}.staging`
fs.rmSync(stagingExe, { force: true })
fs.copyFileSync(builtExe, stagingExe)

// 把 payload 追加到 exe 末尾（[zip][manifest][size][magic]），实现单文件安装包。
// 先写 staging，内嵌成功后再替换 release 产物，避免失败时留下 10MB 半成品。
if (!fs.existsSync(payloadOut)) {
  fs.rmSync(stagingExe, { force: true })
  throw new Error(`缺少载荷: ${payloadOut}（不会发布未内嵌的裸安装器）`)
}
try {
  embedPayload(stagingExe, payloadOut)
  const finalSize = fs.statSync(stagingExe).size
  const payloadSize = fs.statSync(payloadOut).size
  if (finalSize <= payloadSize) {
    throw new Error(`内嵌后大小异常: exe=${finalSize} payload=${payloadSize}`)
  }
  if (signing) {
    signFile(signing, stagingExe, '安装器 exe')
  } else {
    console.log('[build-installer] 未配置签名证书，安装器 exe 保持未签名')
  }
  fs.renameSync(stagingExe, installerExe)
  console.log(
    `[build-installer] ✓ 安装器: ${path.relative(root, installerExe)} (${(finalSize / 1024 / 1024).toFixed(1)} MB)`
  )
} catch (err) {
  fs.rmSync(stagingExe, { force: true })
  throw err
}

// 运行时安装器会在自身目录查找 payload.zip；发布前把载荷放到安装器 exe 同级（兼容旧用法）
const releasePayload = path.join(releaseDir, 'payload.zip')
if (fs.existsSync(payloadOut) && path.resolve(payloadOut) !== path.resolve(releasePayload)) {
  fs.copyFileSync(payloadOut, releasePayload)
  fs.copyFileSync(`${payloadOut}.json`, `${releasePayload}.json`)
  console.log(`[build-installer] ✓ 载荷: ${path.relative(root, releasePayload)}`)
}

const latestYml = path.join(releaseDir, 'latest.yml')
const legacyLatestYml = path.join(releaseDir, 'latest-installer.yml')
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
if (!fs.existsSync(tsxCli)) fail(`未找到 tsx CLI: ${tsxCli}`)
run(process.execPath, [
  tsxCli,
  path.join(root, 'scripts', 'generate-update-feed.ts'),
  `--installer=${installerExe}`,
  `--version=${version}`,
  `--out=${latestYml}`
])
fs.copyFileSync(latestYml, legacyLatestYml)
await verifyReleaseArtifacts(root, { requireNsis: false, unpacked })
console.log(`[build-installer] ✓ 正式更新元数据: ${path.relative(root, latestYml)}`)
console.log(`[build-installer] ✓ 兼容更新元数据: ${path.relative(root, legacyLatestYml)}`)
console.log('[build-installer] 完成')
