import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { DecoderCache } from './cache'
import { CODES, LIMITS, STATUS, type Warning } from './contract'
import type { BackgroundContext } from './context'
import { isObject, parseDocument } from './document'
import { getDll } from './dll'
import { baseFields, failureEnvelope, PluginError } from './errors'
import { cameraReader, parseCameraInput } from './image/camera'
import { projectPhoto } from './image/details'
import { createImageHandlers } from './image/handlers'
import { transferBox } from './io/box-folder'
import { readManifest } from './io/parambox'
import { exportArchive, importArchivePayload } from './io/params-archive'
import { createSafeLogger } from './log'
import { createShareHandlers } from './share/handlers'
import {
  decodeSharePayload,
  parsePayloadInput,
  parseShareHistory,
  parseShareQr,
  qrFromBytes
} from './share/import'

const usage = [
  'node dist/offline.js info',
  'node dist/offline.js photo <图片> [UID]',
  'node dist/offline.js photo-json <照片参数文件>',
  'node dist/offline.js camera <相机码文本文件>',
  'node dist/offline.js share <分享码文本文件> [原始参数文件]',
  'node dist/offline.js cloth|home|history <JSON 文件>',
  'node dist/offline.js qr <PNG/JPEG/WebP 图片或二维码 JSON 文件>',
  'node dist/offline.js archive-import|archive-export <JSON 文件>',
  'node dist/offline.js box-list <manifest 文件>',
  'node dist/offline.js box-unpack <ParamBox 目录> <新目录>',
  'node dist/offline.js box-pack <展开目录> <新 ParamBox 目录>',
  'node dist/offline.js box-merge <目录 A> <目录 B> <新 ParamBox 目录>',
  '文本文件可用 - 代表标准输入。查看结果默认隐藏账号，可加 --sensitive。目录备份始终保留原始清单字段。'
].join('\n')

async function bytes(file: string, maxBytes: number) {
  if (file === '-') {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of process.stdin) {
      size += chunk.length
      if (size > maxBytes)
        throw new PluginError(CODES.fileTooLarge, STATUS.limitExceeded, '输入过大')
      chunks.push(chunk)
    }
    return Buffer.concat(chunks)
  }
  const entry = await stat(file)
  if (!entry.isFile())
    throw new PluginError(CODES.fileUnreadable, STATUS.invalidInput, '请输入普通文件')
  if (entry.size > maxBytes)
    throw new PluginError(CODES.fileTooLarge, STATUS.limitExceeded, '输入文件过大')
  return readFile(file)
}

async function text(file: string) {
  return (await bytes(file, LIMITS.maxManifestBytes))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trim()
}

function documentPhoto(source: string) {
  const access = getDll()
  const key = access.ok ? access.api.mediaKeyCameraParam() : null
  try {
    const decode = key && access.ok ? cameraReader(access.api, key) : () => null
    const result = projectPhoto('', source, decode, true)
    if (result.photo.format === 'unknown')
      throw new PluginError(CODES.payloadInvalid, STATUS.corruptedFormat, '照片参数无效')
    return {
      ok: true,
      status: result.warnings.length ? STATUS.partial : STATUS.ok,
      ...result,
      ...baseFields()
    }
  } finally {
    if (key && access.ok) access.api.freeMediaKey(key)
  }
}

async function run(args: string[], sensitive: boolean): Promise<unknown> {
  const [action, file, extra, last] = args
  if (action === 'box-unpack' || action === 'box-pack' || action === 'box-merge') {
    const merge = action === 'box-merge'
    if (args.length !== (merge ? 4 : 3))
      throw new PluginError(CODES.invalidInput, STATUS.invalidInput, '备份命令参数数量不正确')
    return {
      ok: true,
      ...(await transferBox(action, merge ? [file, extra] : [file], merge ? last : extra))
    }
  }
  if (action !== 'info' && !file)
    throw new PluginError(CODES.invalidInput, STATUS.invalidInput, '缺少文件参数')
  const ctx: BackgroundContext = {
    manifest: { name: 'nikki.decoder' },
    log() {},
    handlers: { register() {} },
    library: {
      get: async (id) =>
        id === 1 && action === 'photo'
          ? { id, filePath: path.resolve(file), fileType: 'image', modifiedAt: 'local' }
          : null
    }
  }
  const cache = new DecoderCache()
  const logger = createSafeLogger(() => {})
  const images = createImageHandlers(ctx, cache, logger, { findHighQualityCopy: async () => null })
  switch (action) {
    case 'info':
      return images.info()
    case 'photo':
      return images.decode({ id: 1, uid: extra })
    case 'photo-json':
      return documentPhoto(await text(file))
    case 'camera':
      return parseCameraInput({ text: await text(file) })
    case 'share': {
      const result = await createShareHandlers(ctx, cache, logger).shareCodeParse({
        text: await text(file)
      })
      if (
        isObject(result) &&
        result.ok &&
        isObject(result.result) &&
        extra &&
        (result.type === 'cloth-diy' || result.type === 'home-build')
      ) {
        const warnings: Warning[] = Array.isArray(result.warnings) ? result.warnings : []
        Object.assign(result.result, decodeSharePayload(result.type, await text(extra), warnings))
        if (warnings.length) {
          result.status = STATUS.partial
          result.warnings = warnings
        }
      }
      return result
    }
    case 'cloth':
    case 'home':
      return parsePayloadInput(
        { text: await text(file), type: action === 'cloth' ? 'cloth-diy' : 'home-build' },
        LIMITS.maxManifestBytes
      )
    case 'history':
      return parseShareHistory({ text: await text(file) }, LIMITS.maxManifestBytes)
    case 'qr': {
      const raw = await bytes(file, LIMITS.maxQrBytes)
      if (/^\s*\{/u.test(raw.subarray(0, 32).toString('utf8')))
        return parseShareQr(ctx, { text: raw.toString('utf8') })
      return {
        ok: true,
        status: STATUS.ok,
        type: 'cloth-diy',
        shareCode: qrFromBytes(raw),
        ...baseFields()
      }
    }
    case 'archive-import':
      return importArchivePayload({ archive: await text(file) })
    case 'archive-export': {
      const request = parseDocument(await text(file))
      if (!isObject(request))
        throw new PluginError(CODES.invalidInput, STATUS.invalidInput, '需要包含 items 的对象')
      return exportArchive({ ...request, includeSensitive: sensitive })
    }
    case 'box-list':
      return readManifest(await bytes(file, LIMITS.maxManifestBytes), sensitive)
    default:
      throw new PluginError(
        CODES.invalidInput,
        STATUS.invalidInput,
        '未知命令，运行 --help 查看用法'
      )
  }
}

const argv = process.argv.slice(2)
const sensitive = argv.includes('--sensitive')
const args = argv.filter((v) => v !== '--sensitive')
if (!args.length || args[0] === '--help') {
  console.log(usage)
} else {
  try {
    const data = await run(args, sensitive)
    const redact =
      sensitive || args[0] === 'archive-export'
        ? undefined
        : (key: string, value: unknown) =>
            /^(uid|roleId|uidBytesHex|originImagePath)$/i.test(key) ? undefined : value
    console.log(JSON.stringify(data, redact, 2))
    if (isObject(data) && data.ok === false) process.exitCode = 1
  } catch (error) {
    const failure =
      error instanceof PluginError
        ? error
        : new PluginError(
            CODES.invalidInput,
            STATUS.invalidInput,
            '请检查输入内容、读写权限及输出目录是否为新目录'
          )
    console.error(JSON.stringify(failureEnvelope(failure)))
    process.exitCode = 1
  }
}
