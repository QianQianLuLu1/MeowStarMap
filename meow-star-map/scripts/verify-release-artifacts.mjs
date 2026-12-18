import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { TextDecoder } from 'node:util'
import { computeUnpackedManifest } from './unpacked-manifest.mjs'
import { verifyClientTelemetryEndpoint } from './client-telemetry-endpoint.mjs'
import { checkBrandIcons } from './build-icons.mjs'

const HASH_CHUNK = 1024 * 1024
const COMPARE_CHUNK = 64 * 1024
const MAX_MANIFEST = 1024 * 1024
const FOOTER_MAGIC = 'MEOWPAY1'
const PACKAGED_INPUT_PATHS = [
  'src',
  'resources',
  'package.json',
  'package-lock.json',
  'electron.vite.config.ts',
  'installer',
  'scripts',
  '.github'
]

function verifyPackagedInputs(root, identity) {
  const git = (args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
    if (result.status !== 0) fail(`cannot verify packaged inputs: ${result.stderr}`)
    return result.stdout.trim()
  }
  const head = git(['log', '-1', '--format=%H', '--', ...PACKAGED_INPUT_PATHS])
  const dirty = git(['status', '--porcelain', '--', ...PACKAGED_INPUT_PATHS]) !== ''
  if (identity.packagedInputsHead !== head) fail('build identity packaged inputs HEAD mismatch')
  if (identity.worktreeDirty !== false || dirty) fail('build identity worktree dirty')
}

function fail(message) {
  throw new Error(message)
}

async function statFile(file, label) {
  let stat
  try {
    stat = await fs.promises.stat(file)
  } catch (err) {
    fail(`missing ${label}: ${file} (${err.message})`)
  }
  if (!stat.isFile() || stat.size <= 0) fail(`${label} must be a non-empty file: ${file}`)
  return stat
}

async function readExact(handle, buffer, position, label) {
  let offset = 0
  while (offset < buffer.length) {
    const { bytesRead } = await handle.read(
      buffer,
      offset,
      buffer.length - offset,
      position + offset
    )
    if (bytesRead <= 0) fail(`short read while verifying ${label}`)
    offset += bytesRead
  }
}

function parseCertificateOffset(header) {
  if (header.length < 0x40 || header[0] !== 0x4d || header[1] !== 0x5a) return null
  const peOffset = header.readUInt32LE(0x3c)
  if (peOffset + 24 > header.length) return null
  if (header.toString('ascii', peOffset, peOffset + 4) !== 'PE\0\0') return null
  const optionalSize = header.readUInt16LE(peOffset + 20)
  const optionalStart = peOffset + 24
  if (optionalStart + 2 > header.length) return null
  const magic = header.readUInt16LE(optionalStart)
  const dataDirOffset = magic === 0x20b ? 112 : magic === 0x10b ? 96 : null
  if (dataDirOffset === null) return null
  // 安全目录（索引 4）指向附加的 Authenticode 证书表；签名后 footer 不再是文件末 24 字节。
  const entry = optionalStart + dataDirOffset + 4 * 8
  if (entry + 8 > optionalStart + optionalSize || entry + 8 > header.length) return null
  const certificateOffset = header.readUInt32LE(entry)
  const certificateSize = header.readUInt32LE(entry + 4)
  if (certificateOffset === 0 || certificateSize === 0) return null
  return certificateOffset
}

export async function locateFooter(handle, fileSize) {
  if (fileSize <= 24) fail('installer is too small for a footer')
  const footer = Buffer.alloc(24)
  await readExact(handle, footer, fileSize - 24, 'installer footer')
  if (footer.subarray(16).toString('ascii') === FOOTER_MAGIC) {
    return { offset: fileSize - 24, footer }
  }
  const headerSize = Math.min(fileSize, 64 * 1024)
  const header = Buffer.alloc(headerSize)
  await readExact(handle, header, 0, 'installer PE header')
  const certificateOffset = parseCertificateOffset(header)
  if (certificateOffset !== null && certificateOffset <= fileSize) {
    // 证书表要求 8 字节对齐，signtool 会在 footer 与证书表之间补 0–7 字节。
    for (let padding = 0; padding <= 7; padding++) {
      const offset = certificateOffset - 24 - padding
      if (offset < 0) break
      const signedFooter = Buffer.alloc(24)
      await readExact(handle, signedFooter, offset, 'installer footer before certificate table')
      if (signedFooter.subarray(16).toString('ascii') === FOOTER_MAGIC) {
        return { offset, footer: signedFooter }
      }
    }
  }
  fail('installer footer MEOWPAY1 magic mismatch')
}

async function hashFile(file, algorithm) {
  const handle = await fs.promises.open(file, 'r')
  const hash = createHash(algorithm)
  const buffer = Buffer.allocUnsafe(HASH_CHUNK)
  try {
    let position = 0
    const size = (await handle.stat()).size
    while (position < size) {
      const { bytesRead } = await handle.read(
        buffer,
        0,
        Math.min(buffer.length, size - position),
        position
      )
      if (bytesRead <= 0) fail(`short read while hashing ${file}`)
      hash.update(buffer.subarray(0, bytesRead))
      position += bytesRead
    }
  } finally {
    await handle.close()
  }
  return hash.digest(algorithm === 'sha512' ? 'base64' : 'hex')
}

async function compareRegions(installer, installerOffset, payload, size) {
  const installerHandle = await fs.promises.open(installer, 'r')
  const payloadHandle = await fs.promises.open(payload, 'r')
  const left = Buffer.allocUnsafe(COMPARE_CHUNK)
  const right = Buffer.allocUnsafe(COMPARE_CHUNK)
  try {
    let position = 0
    while (position < size) {
      const length = Math.min(COMPARE_CHUNK, size - position)
      await readExact(
        installerHandle,
        left.subarray(0, length),
        installerOffset + position,
        'embedded payload'
      )
      await readExact(payloadHandle, right.subarray(0, length), position, 'payload artifact')
      if (!left.subarray(0, length).equals(right.subarray(0, length))) {
        fail(`embedded payload mismatch at byte ${position}`)
      }
      position += length
    }
  } finally {
    await installerHandle.close()
    await payloadHandle.close()
  }
}

function parseFeed(text) {
  const lines = text.split(/\r?\n/)
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  const top = new Map()
  const file = new Map()
  let filesSeen = false
  let fileEntries = 0
  let inFileEntry = false

  const setTop = (key, value) => {
    if (top.has(key)) fail(`duplicate feed key: ${key}`)
    top.set(key, value)
  }
  const setFile = (key, value) => {
    if (!filesSeen || !inFileEntry || fileEntries !== 1) {
      fail(`feed ${key} must belong to the single file entry`)
    }
    if (file.has(key)) fail(`duplicate feed file key: ${key}`)
    file.set(key, value)
  }

  for (const line of lines) {
    if (!line.startsWith(' ')) inFileEntry = false
    if (line === 'files:') {
      if (filesSeen) fail('duplicate feed key: files')
      filesSeen = true
      continue
    }
    let match = /^version: (.+)$/.exec(line)
    if (match) {
      setTop('version', match[1])
      continue
    }
    match = /^path: (.+)$/.exec(line)
    if (match) {
      setTop('path', match[1])
      continue
    }
    match = /^sha512: (.+)$/.exec(line)
    if (match) {
      setTop('sha512', match[1])
      continue
    }
    match = /^releaseDate: (.+)$/.exec(line)
    if (match) {
      setTop('releaseDate', match[1])
      continue
    }
    match = /^ {2}- url: (.+)$/.exec(line)
    if (match) {
      if (!filesSeen) fail('feed file entry appears before files:')
      if (fileEntries !== 0) fail('feed must contain exactly one file entry')
      fileEntries = 1
      inFileEntry = true
      setFile('url', match[1])
      continue
    }
    match = /^ {4}sha512: (.+)$/.exec(line)
    if (match) {
      setFile('sha512', match[1])
      continue
    }
    match = /^ {4}size: (.+)$/.exec(line)
    if (match) {
      setFile('size', match[1])
      continue
    }
    fail(`unsupported or malformed feed line: ${line}`)
  }

  for (const key of ['version', 'path', 'sha512', 'releaseDate']) {
    if (!top.has(key)) fail(`feed missing ${key}`)
  }
  if (!filesSeen || fileEntries !== 1) fail('feed must contain exactly one file entry')
  for (const key of ['url', 'sha512', 'size']) {
    if (!file.has(key)) fail(`feed file missing ${key}`)
  }

  const releaseDateRaw = top.get('releaseDate')
  const quote = releaseDateRaw[0]
  const releaseDate =
    (quote === "'" || quote === '"') && releaseDateRaw.endsWith(quote)
      ? releaseDateRaw.slice(1, -1)
      : releaseDateRaw
  if (!Number.isFinite(Date.parse(releaseDate))) fail('feed releaseDate is not parseable')

  const size = file.get('size')
  if (!/^(0|[1-9]\d*)$/.test(size) || !Number.isSafeInteger(Number(size)) || Number(size) <= 0) {
    fail('feed file size must be a positive safe integer')
  }

  return {
    version: top.get('version'),
    path: top.get('path'),
    sha512: top.get('sha512'),
    releaseDate,
    file: { url: file.get('url'), sha512: file.get('sha512'), size: Number(size) }
  }
}

function decodeSha512(value) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) fail('feed SHA-512 is not valid base64')
  const bytes = Buffer.from(value, 'base64')
  if (bytes.length !== 64 || bytes.toString('base64') !== value) {
    fail('feed SHA-512 base64 must decode to exactly 64 bytes')
  }
}

async function readManifest(file) {
  const stat = await statFile(file, 'payload manifest')
  if (stat.size > MAX_MANIFEST) fail(`payload manifest exceeds ${MAX_MANIFEST} bytes`)
  const bytes = await fs.promises.readFile(file)
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    fail('payload manifest is not valid UTF-8')
  }
  let manifest
  try {
    manifest = JSON.parse(text)
  } catch (err) {
    fail(`payload manifest is not valid JSON: ${err.message}`)
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    fail('payload manifest must be an object')
  }
  return { bytes, manifest }
}

export async function verifyReleaseArtifacts(root, { requireNsis = false, unpacked } = {}) {
  const packageFile = path.join(root, 'package.json')
  let pkg
  try {
    pkg = JSON.parse(await fs.promises.readFile(packageFile, 'utf8'))
  } catch (err) {
    fail(`cannot read package version: ${err.message}`)
  }
  if (typeof pkg.version !== 'string' || pkg.version.trim() === '') {
    fail('package.json must contain a non-empty version')
  }
  const version = pkg.version
  const releaseDir = path.join(root, 'release')
  const payload = path.join(releaseDir, 'payload.zip')
  const installerName = `MeowStarMap-Installer-${version}.exe`
  const installer = path.join(releaseDir, installerName)
  const nsisName = `MeowStarMap-Setup-${version}.exe`
  const nsis = path.join(releaseDir, nsisName)

  const payloadStat = await statFile(payload, 'payload artifact')
  const installerStat = await statFile(installer, 'Tauri installer')
  const { bytes: manifestBytes, manifest } = await readManifest(`${payload}.json`)
  if (manifest.version !== version) fail('payload manifest version mismatch')
  if (manifest.file !== 'payload.zip') fail('payload manifest file mismatch')
  if (manifest.format !== 'zip') fail('payload manifest format mismatch')
  if (
    !Number.isSafeInteger(manifest.size) ||
    manifest.size <= 0 ||
    manifest.size !== payloadStat.size
  ) {
    fail('payload manifest size mismatch')
  }
  if (typeof manifest.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(manifest.sha256)) {
    fail('payload manifest SHA-256 must be 64 lowercase hex characters')
  }
  if (
    manifest.unpackedSize !== undefined &&
    (!Number.isSafeInteger(manifest.unpackedSize) || manifest.unpackedSize < 0)
  ) {
    fail('payload manifest unpackedSize must be a non-negative safe integer')
  }
  const payloadSha256 = await hashFile(payload, 'sha256')
  if (manifest.sha256 !== payloadSha256) fail('payload manifest SHA-256 mismatch')

  const unpackedRoot = unpacked ?? path.join(releaseDir, 'win-unpacked')
  let brandManifest
  try {
    brandManifest = await checkBrandIcons(root)
  } catch (err) {
    fail(`brand icons invalid: ${err.message}`)
  }
  for (const [relative, entry] of Object.entries(brandManifest.files)) {
    if (!relative.startsWith('resources/icons/')) continue
    const bundled = path.join(unpackedRoot, 'resources', 'icons', path.basename(relative))
    const bundledStat = await statFile(bundled, `win-unpacked icon ${relative}`)
    if (bundledStat.size !== entry.bytes) fail(`win-unpacked icon size mismatch: ${relative}`)
    if ((await hashFile(bundled, 'sha256')) !== entry.sha256) {
      fail(`win-unpacked icon stale: ${relative}`)
    }
  }
  const appAsar = path.join(unpackedRoot, 'resources', 'app.asar')
  const unpackedManifest = computeUnpackedManifest(unpackedRoot)
  if (
    typeof manifest.unpackedTreeSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(manifest.unpackedTreeSha256)
  ) {
    fail('payload manifest unpacked tree SHA-256 must be 64 lowercase hex characters')
  }
  if (
    !Number.isSafeInteger(manifest.unpackedFileCount) ||
    manifest.unpackedFileCount < 0 ||
    !Number.isSafeInteger(manifest.unpackedSize) ||
    manifest.unpackedSize < 0
  ) {
    fail('payload manifest unpacked tree counts must be non-negative safe integers')
  }
  if (
    manifest.unpackedTreeSha256 !== unpackedManifest.unpackedTreeSha256 ||
    manifest.unpackedFileCount !== unpackedManifest.unpackedFileCount ||
    manifest.unpackedSize !== unpackedManifest.unpackedSize
  ) {
    fail('payload manifest unpacked tree mismatch')
  }
  const appAsarStat = await statFile(appAsar, 'win-unpacked app.asar')
  const appAsarSha256 = await hashFile(appAsar, 'sha256')
  if (
    !Number.isSafeInteger(manifest.appAsarSize) ||
    manifest.appAsarSize <= 0 ||
    manifest.appAsarSize !== appAsarStat.size
  ) {
    fail('payload manifest app.asar size mismatch')
  }
  if (
    typeof manifest.appAsarSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(manifest.appAsarSha256)
  ) {
    fail('payload manifest app.asar SHA-256 must be 64 lowercase hex characters')
  }
  if (manifest.appAsarSha256 !== appAsarSha256) fail('payload manifest app.asar SHA-256 mismatch')
  let telemetryEndpoint
  try {
    telemetryEndpoint = verifyClientTelemetryEndpoint(appAsar)
  } catch (error) {
    fail(`client telemetry endpoint invalid: ${error instanceof Error ? error.message : String(error)}`)
  }

  const installerHandle = await fs.promises.open(installer, 'r')
  let footer
  let footerOffset
  try {
    const located = await locateFooter(installerHandle, installerStat.size)
    footer = located.footer
    footerOffset = located.offset
  } finally {
    await installerHandle.close()
  }
  const zipSizeBig = footer.readBigUInt64LE(0)
  const manifestSizeBig = footer.readBigUInt64LE(8)
  if (
    zipSizeBig > BigInt(Number.MAX_SAFE_INTEGER) ||
    manifestSizeBig > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    fail('installer footer size overflow')
  }
  const zipSize = Number(zipSizeBig)
  const manifestSize = Number(manifestSizeBig)
  if (zipSize <= 0 || zipSize !== payloadStat.size) fail('installer footer payload size mismatch')
  if (manifestSize <= 0 || manifestSize > MAX_MANIFEST)
    fail('installer footer manifest size is invalid')
  if (manifestSize !== manifestBytes.length) fail('installer footer manifest size mismatch')
  const offsetBig = BigInt(footerOffset) - zipSizeBig - manifestSizeBig
  if (offsetBig <= 0n || offsetBig > BigInt(Number.MAX_SAFE_INTEGER)) {
    fail('installer footer arithmetic overflow or invalid payload offset')
  }
  const zipOffset = Number(offsetBig)

  const embeddedManifest = Buffer.alloc(manifestSize)
  const embeddedHandle = await fs.promises.open(installer, 'r')
  try {
    await readExact(embeddedHandle, embeddedManifest, zipOffset + zipSize, 'embedded manifest')
  } finally {
    await embeddedHandle.close()
  }
  if (!embeddedManifest.equals(manifestBytes)) fail('embedded manifest mismatch')
  await compareRegions(installer, zipOffset, payload, zipSize)

  const latest = await fs.promises.readFile(path.join(releaseDir, 'latest.yml'))
  const legacyLatest = await fs.promises.readFile(path.join(releaseDir, 'latest-installer.yml'))
  if (!latest.equals(legacyLatest)) fail('latest.yml and latest-installer.yml differ')
  const feed = parseFeed(latest.toString('utf8'))
  if (feed.version !== version) fail('update feed version mismatch')
  if (feed.path !== installerName || feed.file.url !== installerName) {
    fail('update feed path or file URL mismatch')
  }
  if (feed.file.size !== installerStat.size) fail('update feed size mismatch')
  decodeSha512(feed.sha512)
  decodeSha512(feed.file.sha512)
  const installerSha512 = await hashFile(installer, 'sha512')
  if (feed.sha512 !== installerSha512 || feed.file.sha512 !== installerSha512) {
    fail('update feed SHA-512 mismatch')
  }

  let nsisReport = null
  let buildIdentityReport = null
  if (requireNsis) {
    const nsisStat = await statFile(nsis, 'required NSIS installer')
    const nsisSha256 = await hashFile(nsis, 'sha256')
    const identityFile = path.join(releaseDir, 'build-identity.json')
    let identity
    try {
      identity = JSON.parse(await fs.promises.readFile(identityFile, 'utf8'))
    } catch (err) {
      fail(`missing or invalid build identity: ${identityFile} (${err.message})`)
    }
    if (!identity || typeof identity !== 'object' || Array.isArray(identity)) {
      fail('build identity must be an object')
    }
    if (identity.version !== version) fail('build identity version mismatch')
    verifyPackagedInputs(root, identity)
    if (identity.appAsarSize !== appAsarStat.size) fail('build identity app.asar size mismatch')
    if (identity.appAsarSha256 !== appAsarSha256) fail('build identity app.asar SHA-256 mismatch')
    if (
      identity.unpackedTreeSha256 !== unpackedManifest.unpackedTreeSha256 ||
      identity.unpackedFileCount !== unpackedManifest.unpackedFileCount ||
      identity.unpackedSize !== unpackedManifest.unpackedSize
    ) {
      fail('build identity unpacked tree mismatch')
    }
    if (identity.nsisSize !== nsisStat.size) fail('build identity NSIS size mismatch')
    if (identity.nsisSha256 !== nsisSha256) fail('build identity NSIS SHA-256 mismatch')
    nsisReport = { file: nsisName, size: nsisStat.size, sha256: nsisSha256 }
    buildIdentityReport = {
      file: 'build-identity.json',
      appAsarSha256,
      unpackedTreeSha256: unpackedManifest.unpackedTreeSha256,
      nsisSha256
    }
  }

  return {
    version,
    payload: { file: 'payload.zip', size: payloadStat.size, sha256: payloadSha256 },
    installer: { file: installerName, size: installerStat.size, sha512: installerSha512 },
    client: { telemetryEndpoint },
    nsis: nsisReport,
    buildIdentity: buildIdentityReport,
    feed: { file: 'latest.yml', sha512: installerSha512, releaseDate: feed.releaseDate }
  }
}

async function main() {
  const args = process.argv.slice(2)
  const requireNsis = args.includes('--require-nsis')
  const json = args.includes('--json')
  const unpackedArg = args.find((arg) => arg.startsWith('--unpacked='))
  const unpacked = unpackedArg ? path.resolve(process.cwd(), unpackedArg.slice('--unpacked='.length)) : undefined
  const unknown = args.filter(
    (arg) => arg !== '--require-nsis' && arg !== '--json' && !arg.startsWith('--unpacked=')
  )
  try {
    if (unknown.length > 0) fail(`unknown arguments: ${unknown.join(' ')}`)
    const report = await verifyReleaseArtifacts(process.cwd(), { requireNsis, unpacked })
    if (json) {
      console.log(JSON.stringify(report, null, 2))
    } else {
      console.log(
        `release artifacts verified: ${report.version}, payload=${report.payload.size}, installer=${report.installer.size}, nsis=${report.nsis?.size ?? 'not-required'}, telemetry=${report.client.telemetryEndpoint}`
      )
    }
  } catch (err) {
    if (json) console.error(JSON.stringify({ ok: false, error: err.message }, null, 2))
    else console.error(`release artifact verification failed: ${err.message}`)
    process.exitCode = 1
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  main()
}
