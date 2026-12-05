import { afterEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { verifyReleaseArtifacts } from '../verify-release-artifacts.mjs'

const roots = []
const version = '2.5.7'
const installerName = `MeowStarMap-Installer-${version}.exe`
const nsisName = `MeowStarMap-Setup-${version}.exe`

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function sha512(buffer) {
  return createHash('sha512').update(buffer).digest('base64')
}

function unpackedTreeManifest(dir) {
  const hash = createHash('sha256')
  let fileCount = 0
  let totalSize = 0
  const walk = (current, prefix = '') => {
    for (const entry of fs
      .readdirSync(current, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      const full = path.join(current, entry.name)
      hash.update(relative)
      hash.update('\0')
      if (entry.isDirectory()) {
        walk(full, relative)
      } else if (entry.isFile()) {
        const bytes = fs.readFileSync(full)
        hash.update(String(bytes.length))
        hash.update('\0')
        hash.update(bytes)
        fileCount += 1
        totalSize += bytes.length
      }
    }
  }
  walk(dir)
  return {
    unpackedTreeSha256: hash.digest('hex'),
    unpackedFileCount: fileCount,
    unpackedSize: totalSize
  }
}

function feedFor(installer, releaseDate = '2026-11-28T00:00:00.000Z') {
  const hash = sha512(installer)
  return [
    `version: ${version}`,
    'files:',
    `  - url: ${installerName}`,
    `    sha512: ${hash}`,
    `    size: ${installer.length}`,
    `path: ${installerName}`,
    `sha512: ${hash}`,
    `releaseDate: '${releaseDate}'`,
    ''
  ].join('\n')
}

function createFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-release-artifacts-'))
  roots.push(root)
  const release = path.join(root, 'release')
  fs.mkdirSync(release, { recursive: true })
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version }))
  for (const args of [
    ['init'],
    ['add', 'package.json'],
    ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'fixture']
  ]) {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
    if (result.status !== 0) throw new Error(result.stderr)
  }
  const packagedInputsHead = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8'
  }).stdout.trim()

  const appAsar = Buffer.from('app.asar fixture')
  fs.mkdirSync(path.join(release, 'win-unpacked', 'resources'), { recursive: true })
  fs.writeFileSync(path.join(release, 'win-unpacked', 'resources', 'app.asar'), appAsar)
  fs.writeFileSync(path.join(release, 'win-unpacked', 'runtime-extra.bin'), Buffer.from('runtime'))
  const tree = unpackedTreeManifest(path.join(release, 'win-unpacked'))
  const nsis = Buffer.from('NSIS fixture')
  const buildIdentity = {
    version,
    packagedInputsHead,
    worktreeDirty: false,
    appAsarSize: appAsar.length,
    appAsarSha256: sha256(appAsar),
    ...tree,
    nsisSize: nsis.length,
    nsisSha256: sha256(nsis),
    recordedAt: '2026-11-28T00:00:00.000Z'
  }

  const payload = Buffer.alloc(256 * 1024 + 17)
  for (let index = 0; index < payload.length; index++) payload[index] = index % 251
  const manifest = {
    version,
    file: 'payload.zip',
    format: 'zip',
    size: payload.length,
    ...tree,
    sha256: sha256(payload),
    appAsarSize: appAsar.length,
    appAsarSha256: sha256(appAsar),
    createdAt: '2026-11-28T00:00:00.000Z'
  }
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2))
  const base = Buffer.alloc(4096, 0x4d)
  const footer = Buffer.alloc(24)
  footer.writeBigUInt64LE(BigInt(payload.length), 0)
  footer.writeBigUInt64LE(BigInt(manifestBytes.length), 8)
  footer.write('MEOWPAY1', 16, 'ascii')
  const installer = Buffer.concat([base, payload, manifestBytes, footer])

  fs.writeFileSync(path.join(release, 'payload.zip'), payload)
  fs.writeFileSync(path.join(release, 'payload.zip.json'), manifestBytes)
  fs.writeFileSync(path.join(release, installerName), installer)
  fs.writeFileSync(path.join(release, nsisName), nsis)
  fs.writeFileSync(
    path.join(release, 'build-identity.json'),
    JSON.stringify(buildIdentity, null, 2)
  )
  fs.writeFileSync(path.join(release, 'latest.yml'), feedFor(installer))
  fs.writeFileSync(path.join(release, 'latest-installer.yml'), feedFor(installer))

  return {
    root,
    release,
    payload,
    manifest,
    manifestBytes,
    installer,
    nsis,
    appAsar,
    buildIdentity
  }
}

function rewriteManifestBytes(fixture, bytes) {
  fs.writeFileSync(path.join(fixture.release, 'payload.zip.json'), bytes)
  const installer = fs.readFileSync(path.join(fixture.release, installerName))
  const oldFooter = installer.subarray(installer.length - 24)
  const zipSize = oldFooter.readBigUInt64LE(0)
  const zipOffset = installer.length - 24 - Number(zipSize) - fixture.manifestBytes.length
  const footer = Buffer.alloc(24)
  footer.writeBigUInt64LE(zipSize, 0)
  footer.writeBigUInt64LE(BigInt(bytes.length), 8)
  footer.write('MEOWPAY1', 16, 'ascii')
  const nextInstaller = Buffer.concat([
    installer.subarray(0, zipOffset),
    installer.subarray(zipOffset, zipOffset + Number(zipSize)),
    bytes,
    footer
  ])
  fs.writeFileSync(path.join(fixture.release, installerName), nextInstaller)
  rewriteFeeds(fixture, () => feedFor(nextInstaller))
  return { ...fixture, manifestBytes: bytes }
}

function rewriteManifest(fixture, mutate) {
  const next = { ...fixture.manifest, ...mutate(fixture.manifest) }
  const bytes = Buffer.from(JSON.stringify(next, null, 2))
  rewriteManifestBytes(fixture, bytes)
  return { ...fixture, manifest: next, manifestBytes: bytes }
}

function rewriteFeeds(fixture, mutate) {
  for (const name of ['latest.yml', 'latest-installer.yml']) {
    const file = path.join(fixture.release, name)
    fs.writeFileSync(file, mutate(fs.readFileSync(file, 'utf8')))
  }
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('verifyReleaseArtifacts', () => {
  it('接受同源 NSIS、Tauri、payload、footer 与双 feed', async () => {
    const fixture = createFixture()

    const report = await verifyReleaseArtifacts(fixture.root, { requireNsis: true })

    expect(report.version).toBe(version)
    expect(report.payload).toEqual({
      file: 'payload.zip',
      size: fixture.payload.length,
      sha256: sha256(fixture.payload)
    })
    expect(report.installer).toEqual({
      file: installerName,
      size: fixture.installer.length,
      sha512: sha512(fixture.installer)
    })
    expect(report.nsis).toEqual({
      file: nsisName,
      size: fixture.nsis.length,
      sha256: sha256(fixture.nsis)
    })
    expect(report.feed).toEqual({
      file: 'latest.yml',
      sha512: sha512(fixture.installer),
      releaseDate: '2026-11-28T00:00:00.000Z'
    })
  })

  it('payload-only 构建不要求 NSIS，显式要求时失败', async () => {
    const fixture = createFixture()
    fs.rmSync(path.join(fixture.release, nsisName))

    const report = await verifyReleaseArtifacts(fixture.root, { requireNsis: false })
    expect(report.nsis).toBeNull()
    await expect(verifyReleaseArtifacts(fixture.root, { requireNsis: true })).rejects.toThrow(
      /NSIS/
    )
  })

  it('拒绝构建标识的打包输入 HEAD 漂移', async () => {
    const fixture = createFixture()
    const file = path.join(fixture.release, 'build-identity.json')
    const identity = JSON.parse(fs.readFileSync(file, 'utf8'))
    identity.packagedInputsHead = '0'.repeat(40)
    fs.writeFileSync(file, JSON.stringify(identity))
    await expect(verifyReleaseArtifacts(fixture.root, { requireNsis: true })).rejects.toThrow(
      /packaged inputs HEAD/
    )
  })

  it('拒绝构建时工作区不干净的标识', async () => {
    const fixture = createFixture()
    const file = path.join(fixture.release, 'build-identity.json')
    const identity = JSON.parse(fs.readFileSync(file, 'utf8'))
    identity.worktreeDirty = true
    fs.writeFileSync(file, JSON.stringify(identity))
    await expect(verifyReleaseArtifacts(fixture.root, { requireNsis: true })).rejects.toThrow(
      /worktree dirty/
    )
  })

  it('拒绝缺失的双包同源构建标识', async () => {
    const fixture = createFixture()
    fs.rmSync(path.join(fixture.release, 'build-identity.json'))

    await expect(verifyReleaseArtifacts(fixture.root, { requireNsis: true })).rejects.toThrow(
      /build identity|build-identity/i
    )
  })

  it('拒绝 NSIS 与构建标识中的哈希不一致', async () => {
    const fixture = createFixture()
    fs.writeFileSync(path.join(fixture.release, nsisName), Buffer.from('stale NSIS fixture'))

    await expect(verifyReleaseArtifacts(fixture.root, { requireNsis: true })).rejects.toThrow(
      /NSIS.*SHA-256|build identity/i
    )
  })

  it('拒绝 app.asar 与 payload 清单及构建标识不一致', async () => {
    const fixture = createFixture()
    fs.writeFileSync(
      path.join(fixture.release, 'win-unpacked', 'resources', 'app.asar'),
      Buffer.from('newer app.asar')
    )

    await expect(verifyReleaseArtifacts(fixture.root, { requireNsis: true })).rejects.toThrow(
      /app\.asar|unpacked tree|build identity/i
    )
  })

  it('拒绝 app.asar 之外的 unpacked 文件发生变化', async () => {
    const fixture = createFixture()
    fs.writeFileSync(
      path.join(fixture.release, 'win-unpacked', 'runtime-extra.bin'),
      Buffer.from('stale runtime')
    )

    await expect(verifyReleaseArtifacts(fixture.root, { requireNsis: true })).rejects.toThrow(
      /unpacked tree|unpackedFileCount|unpackedSize/i
    )
  })

  it('拒绝 payload 清单伪造 app.asar 哈希', async () => {
    const fixture = createFixture()
    rewriteManifest(fixture, () => ({ appAsarSha256: '0'.repeat(64) }))

    await expect(verifyReleaseArtifacts(fixture.root, { requireNsis: true })).rejects.toThrow(
      /app\.asar.*SHA-256|SHA-256.*app\.asar/i
    )
  })

  it.each([
    [
      'magic',
      (fixture) => {
        const file = path.join(fixture.release, installerName)
        const bytes = fs.readFileSync(file)
        bytes.write('BADMAGIC', bytes.length - 8, 'ascii')
        fs.writeFileSync(file, bytes)
      },
      /MEOWPAY1/
    ],
    [
      'payload length',
      (fixture) => {
        const file = path.join(fixture.release, installerName)
        const bytes = fs.readFileSync(file)
        bytes.writeBigUInt64LE(BigInt(fixture.payload.length + 1), bytes.length - 24)
        fs.writeFileSync(file, bytes)
      },
      /payload size/i
    ],
    [
      'manifest version',
      (fixture) => rewriteManifest(fixture, () => ({ version: '2.5.6' })),
      /version/i
    ],
    [
      'manifest file',
      (fixture) => rewriteManifest(fixture, () => ({ file: 'other.zip' })),
      /file/i
    ],
    [
      'manifest format',
      (fixture) => rewriteManifest(fixture, () => ({ format: 'tar' })),
      /format/i
    ],
    [
      'manifest size',
      (fixture) => rewriteManifest(fixture, () => ({ size: fixture.payload.length + 1 })),
      /size/i
    ],
    [
      'manifest SHA-256',
      (fixture) => rewriteManifest(fixture, () => ({ sha256: '0'.repeat(64) })),
      /SHA-256/i
    ],
    [
      'feed path',
      (fixture) => {
        rewriteFeeds(fixture, (text) => text.replace(`path: ${installerName}`, 'path: other.exe'))
      },
      /path/i
    ],
    [
      'feed size',
      (fixture) => {
        rewriteFeeds(fixture, (text) =>
          text.replace(
            `    size: ${fixture.installer.length}`,
            `    size: ${fixture.installer.length + 1}`
          )
        )
      },
      /size/i
    ],
    [
      'feed SHA-512',
      (fixture) => {
        rewriteFeeds(fixture, (text) =>
          text.replaceAll(sha512(fixture.installer), Buffer.alloc(64, 0x41).toString('base64'))
        )
      },
      /SHA-512/i
    ],
    [
      'dual feed',
      (fixture) => {
        fs.writeFileSync(
          path.join(fixture.release, 'latest-installer.yml'),
          `${feedFor(fixture.installer)}\n`
        )
      },
      /latest-installer/i
    ]
  ])('拒绝 %s 不一致', async (_label, mutate, pattern) => {
    const fixture = createFixture()
    mutate(fixture)
    await expect(verifyReleaseArtifacts(fixture.root, { requireNsis: true })).rejects.toThrow(
      pattern
    )
  })

  it('逐字节拒绝 footer magic 的高位损坏', async () => {
    const fixture = createFixture()
    const file = path.join(fixture.release, installerName)
    const bytes = fs.readFileSync(file)
    bytes[bytes.length - 8] = 0xc4
    fs.writeFileSync(file, bytes)
    rewriteFeeds(fixture, () => feedFor(bytes))

    await expect(verifyReleaseArtifacts(fixture.root, { requireNsis: true })).rejects.toThrow(
      /MEOWPAY1/
    )
  })

  it('拒绝 files 条目被顶层键打断后的继续缩进字段', async () => {
    const fixture = createFixture()
    rewriteFeeds(fixture, (text) => {
      const lines = text.trimEnd().split('\n')
      const releaseDate = lines.pop()
      lines.splice(3, 0, releaseDate)
      return `${lines.join('\n')}\n`
    })

    await expect(verifyReleaseArtifacts(fixture.root, { requireNsis: true })).rejects.toThrow(
      /feed|file|sha512/i
    )
  })

  it('拒绝 sidecar 与内嵌 manifest 中同步的非法 UTF-8', async () => {
    const fixture = createFixture()
    const bytes = Buffer.from(fixture.manifestBytes)
    bytes[bytes.indexOf(Buffer.from('2026-11-28'))] = 0xff
    rewriteManifestBytes(fixture, bytes)

    await expect(verifyReleaseArtifacts(fixture.root, { requireNsis: true })).rejects.toThrow(
      /UTF-8|JSON/i
    )
  })

  it.each([-1, 1.5, '2', Number.MAX_SAFE_INTEGER + 1])(
    '拒绝非法 unpackedSize=%s',
    async (unpackedSize) => {
      const fixture = createFixture()
      rewriteManifest(fixture, () => ({ unpackedSize }))

      await expect(verifyReleaseArtifacts(fixture.root, { requireNsis: true })).rejects.toThrow(
        /unpackedSize/
      )
    }
  )

  it('拒绝零长度 payload 与溢出 footer', async () => {
    const zero = createFixture()
    fs.writeFileSync(path.join(zero.release, 'payload.zip'), Buffer.alloc(0))
    await expect(verifyReleaseArtifacts(zero.root, { requireNsis: true })).rejects.toThrow(
      /payload/i
    )

    const overflow = createFixture()
    const file = path.join(overflow.release, installerName)
    const bytes = fs.readFileSync(file)
    bytes.writeBigUInt64LE((1n << 64n) - 1n, bytes.length - 24)
    fs.writeFileSync(file, bytes)
    await expect(verifyReleaseArtifacts(overflow.root, { requireNsis: true })).rejects.toThrow(
      /overflow|safe/i
    )
  })

  it('拒绝超过 1 MiB 的 manifest 与重复 feed 键', async () => {
    const oversized = createFixture()
    fs.writeFileSync(
      path.join(oversized.release, 'payload.zip.json'),
      Buffer.alloc(1024 * 1024 + 1, 0x20)
    )
    await expect(verifyReleaseArtifacts(oversized.root, { requireNsis: true })).rejects.toThrow(
      /manifest/i
    )

    const duplicate = createFixture()
    rewriteFeeds(duplicate, (text) => `${text}version: ${version}\n`)
    await expect(verifyReleaseArtifacts(duplicate.root, { requireNsis: true })).rejects.toThrow(
      /duplicate|version/i
    )
  })

  it('拒绝多个 file 条目、非法 base64 与不可解析 releaseDate', async () => {
    const multiple = createFixture()
    rewriteFeeds(multiple, (text) =>
      text.replace(
        '    size:',
        `  - url: other.exe\n    sha512: ${sha512(multiple.installer)}\n    size:`
      )
    )
    await expect(verifyReleaseArtifacts(multiple.root, { requireNsis: true })).rejects.toThrow(
      /file|url/i
    )

    const base64 = createFixture()
    rewriteFeeds(base64, (text) => text.replaceAll(sha512(base64.installer), 'not-base64!'))
    await expect(verifyReleaseArtifacts(base64.root, { requireNsis: true })).rejects.toThrow(
      /base64|SHA-512/i
    )

    const date = createFixture()
    rewriteFeeds(date, (text) => text.replace('2026-11-28T00:00:00.000Z', 'not-a-date'))
    await expect(verifyReleaseArtifacts(date.root, { requireNsis: true })).rejects.toThrow(
      /releaseDate/i
    )
  })

  it('逐字节拒绝内嵌 payload 与 manifest 损坏', async () => {
    const payload = createFixture()
    const payloadFile = path.join(payload.release, installerName)
    const payloadBytes = fs.readFileSync(payloadFile)
    payloadBytes[4096 + 128 * 1024] ^= 0xff
    fs.writeFileSync(payloadFile, payloadBytes)
    await expect(verifyReleaseArtifacts(payload.root, { requireNsis: true })).rejects.toThrow(
      /embedded payload/i
    )

    const manifest = createFixture()
    const manifestFile = path.join(manifest.release, installerName)
    const manifestBytes = fs.readFileSync(manifestFile)
    manifestBytes[manifestBytes.length - 24 - manifest.manifestBytes.length + 2] ^= 0xff
    fs.writeFileSync(manifestFile, manifestBytes)
    await expect(verifyReleaseArtifacts(manifest.root, { requireNsis: true })).rejects.toThrow(
      /embedded manifest/i
    )
  })
})
