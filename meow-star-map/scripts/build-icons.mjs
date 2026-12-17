#!/usr/bin/env node
/**
 * 从唯一真源 resources/icons/icon-master.png 生成全部应用图标派生资源。
 * 生成物禁止手工修改；--check 会校验源哈希、文件哈希与 ICO 帧表。
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import sharp from 'sharp'
import pngToIco from 'png-to-ico'

const CLIENT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE_RELATIVE = 'resources/icons/icon-master.png'
const MANIFEST_RELATIVE = 'resources/icons/icons-manifest.json'
const PNG_SIZES = [16, 24, 32, 48, 64, 128, 256, 512]
const ICO_FRAME_SIZES = [16, 24, 32, 48, 64, 128, 256]

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')

export function parseIcoFrames(buffer) {
  if (buffer.length < 6) throw new Error('ICO 文件过短')
  const reserved = buffer.readUInt16LE(0)
  const type = buffer.readUInt16LE(2)
  const count = buffer.readUInt16LE(4)
  if (reserved !== 0 || type !== 1 || count < 1) throw new Error('ICO 头无效')
  const frames = []
  for (let index = 0; index < count; index += 1) {
    const entry = 6 + index * 16
    if (entry + 16 > buffer.length) throw new Error('ICO 目录项越界')
    const width = buffer[entry] === 0 ? 256 : buffer[entry]
    const height = buffer[entry + 1] === 0 ? 256 : buffer[entry + 1]
    const bpp = buffer.readUInt16LE(entry + 6)
    const size = buffer.readUInt32LE(entry + 8)
    const offset = buffer.readUInt32LE(entry + 12)
    if (width !== height) throw new Error(`ICO 帧不是正方形：${width}x${height}`)
    if (offset + size > buffer.length || size <= 0) throw new Error('ICO 帧数据越界')
    if (
      size >= 24 &&
      buffer.subarray(offset, offset + 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ) {
      const pngWidth = buffer.readUInt32BE(offset + 16)
      const pngHeight = buffer.readUInt32BE(offset + 20)
      if (pngWidth !== width || pngHeight !== height) throw new Error('ICO PNG 帧尺寸与目录不符')
    }
    frames.push({ size: width, bpp, bytes: size, offset })
  }
  return frames
}

function expectedOutputs() {
  const outputs = new Map()
  for (const size of PNG_SIZES) {
    outputs.set(`resources/icons/app-${size}.png`, { kind: 'png', size })
  }
  outputs.set('resources/icons/icon.ico', { kind: 'ico', sizes: ICO_FRAME_SIZES })
  outputs.set('installer/src-tauri/icons/32x32.png', { kind: 'png', size: 32 })
  outputs.set('installer/src-tauri/icons/128x128.png', { kind: 'png', size: 128 })
  outputs.set('installer/src-tauri/icons/128x128@2x.png', { kind: 'png', size: 256 })
  outputs.set('installer/src-tauri/icons/icon.png', { kind: 'png', size: 512 })
  outputs.set('installer/src-tauri/icons/icon.ico', { kind: 'ico', sizes: ICO_FRAME_SIZES })
  outputs.set('installer/public/favicon.ico', { kind: 'ico', sizes: ICO_FRAME_SIZES })
  return outputs
}

async function validateSource(sourcePath) {
  if (!fs.existsSync(sourcePath)) throw new Error(`缺少图标真源：${sourcePath}`)
  let metadata
  try {
    metadata = await sharp(sourcePath, { failOn: 'error' }).metadata()
  } catch (error) {
    throw new Error(`图标真源无法解码：${error.message}`)
  }
  if (!metadata.width || !metadata.height) throw new Error('图标真源缺少宽高信息')
  if (metadata.width !== metadata.height) {
    throw new Error(`图标真源必须是正方形，当前为 ${metadata.width}x${metadata.height}`)
  }
  if (metadata.width < 512) {
    throw new Error(`图标真源边长不得小于 512，当前为 ${metadata.width}`)
  }
  const source = fs.readFileSync(sourcePath)
  return { metadata, sha256: sha256(source) }
}

async function renderPng(sourcePath, size) {
  return sharp(sourcePath, { failOn: 'error' })
    .resize(size, size, { fit: 'contain', kernel: 'lanczos3' })
    .ensureAlpha()
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer()
}

async function renderOutputs(root) {
  const sourcePath = path.join(root, SOURCE_RELATIVE)
  const { metadata, sha256: sourceSha256 } = await validateSource(sourcePath)
  const rendered = new Map()
  for (const size of PNG_SIZES) {
    rendered.set(`png:${size}`, await renderPng(sourcePath, size))
  }
  const icoInputs = ICO_FRAME_SIZES.map((size) => rendered.get(`png:${size}`))
  const ico = await pngToIco(icoInputs)
  const actualFrames = parseIcoFrames(ico).map((frame) => frame.size).sort((a, b) => a - b)
  if (actualFrames.join(',') !== ICO_FRAME_SIZES.join(',')) {
    throw new Error(`ICO 帧表异常：期望 ${ICO_FRAME_SIZES.join('/')}，实际 ${actualFrames.join('/')}`)
  }

  const files = new Map()
  for (const [relative, spec] of expectedOutputs()) {
    if (spec.kind === 'png') {
      files.set(relative, rendered.get(`png:${spec.size}`))
    } else {
      files.set(relative, ico)
    }
  }

  const manifest = {
    source: SOURCE_RELATIVE,
    sourceSha256,
    sourceSize: [metadata.width, metadata.height],
    icoFrames: ICO_FRAME_SIZES,
    files: Object.fromEntries(
      [...files.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([relative, buffer]) => [
          relative,
          { sha256: sha256(buffer), bytes: buffer.length }
        ])
    )
  }
  return { files, manifest }
}

function writeAtomic(target, buffer) {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const temporary = `${target}.tmp-${process.pid}`
  try {
    fs.writeFileSync(temporary, buffer)
    try {
      fs.renameSync(temporary, target)
    } catch (error) {
      if (error.code !== 'EEXIST' && error.code !== 'EPERM') throw error
      fs.rmSync(target, { force: true })
      fs.renameSync(temporary, target)
    }
  } finally {
    fs.rmSync(temporary, { force: true })
  }
}

export async function buildBrandIcons(root = CLIENT_ROOT) {
  const { files, manifest } = await renderOutputs(root)
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-brand-icons-'))
  try {
    const staged = new Map()
    for (const [relative, buffer] of files) {
      const target = path.join(staging, relative)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, buffer)
      staged.set(relative, target)
    }
    let manifestPath = ''
    for (const [relative, source] of staged) {
      const target = path.join(root, relative)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      const temporary = `${target}.tmp-${process.pid}`
      try {
        fs.copyFileSync(source, temporary)
        try {
          fs.renameSync(temporary, target)
        } catch (error) {
          if (error.code !== 'EEXIST' && error.code !== 'EPERM') throw error
          fs.rmSync(target, { force: true })
          fs.renameSync(temporary, target)
        }
      } finally {
        fs.rmSync(temporary, { force: true })
      }
    }
    manifestPath = path.join(root, MANIFEST_RELATIVE)
    writeAtomic(manifestPath, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'))
    return manifest
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
}

export async function checkBrandIcons(root = CLIENT_ROOT) {
  const manifestPath = path.join(root, MANIFEST_RELATIVE)
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`缺少图标清单：${MANIFEST_RELATIVE}；请先执行 npm run icons:build`)
  }
  let manifest
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    throw new Error(`图标清单无法解析：${error.message}`)
  }
  const sourcePath = path.join(root, SOURCE_RELATIVE)
  const { sha256: sourceSha256 } = await validateSource(sourcePath)
  if (manifest.source !== SOURCE_RELATIVE || manifest.sourceSha256 !== sourceSha256) {
    throw new Error('图标真源与清单不一致；请执行 npm run icons:build')
  }

  const outputs = expectedOutputs()
  const listed = Object.keys(manifest.files ?? {})
  const expectedKeys = [...outputs.keys()].sort()
  if (
    listed.length !== expectedKeys.length ||
    [...listed].sort().some((key, index) => key !== expectedKeys[index])
  ) {
    throw new Error('图标清单输出列表与当前规格不一致；请执行 npm run icons:build')
  }

  for (const [relative, spec] of outputs) {
    const target = path.join(root, relative)
    if (!fs.existsSync(target)) throw new Error(`缺少图标生成物：${relative}`)
    const buffer = fs.readFileSync(target)
    const expectedHash = manifest.files[relative]?.sha256
    if (sha256(buffer) !== expectedHash) {
      throw new Error(`图标生成物已被修改或已陈旧：${relative}`)
    }
    if (spec.kind === 'ico') {
      const frames = parseIcoFrames(buffer).map((frame) => frame.size).sort((a, b) => a - b)
      if (frames.join(',') !== spec.sizes.join(',')) {
        throw new Error(`ICO 帧表不符合规格：${relative}`)
      }
    }
  }

  if (manifest.files['resources/icons/icon.ico'].sha256 !== manifest.files['installer/src-tauri/icons/icon.ico'].sha256) {
    throw new Error('安装器 ICO 与客户端 ICO 不一致')
  }
  if (manifest.files['resources/icons/icon.ico'].sha256 !== manifest.files['installer/public/favicon.ico'].sha256) {
    throw new Error('favicon.ico 与客户端 ICO 不一致')
  }
  return manifest
}

async function main(argv) {
  const action = argv[0] ?? '--build'
  if (action !== '--build' && action !== '--check') {
    throw new Error(`未知参数：${action}；仅支持 --build 或 --check`)
  }
  if (argv.length > 1) throw new Error('不接受多余参数')
  if (action === '--check') {
    await checkBrandIcons(CLIENT_ROOT)
    console.log('[brand-icons] ✓ 图标资源与清单一致')
    return
  }
  const manifest = await buildBrandIcons(CLIENT_ROOT)
  console.log(`[brand-icons] ✓ 已生成 ${Object.keys(manifest.files).length} 个图标文件`)
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url

if (invokedDirectly) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`[brand-icons] ✗ ${error.message}`)
    process.exitCode = 1
  })
}