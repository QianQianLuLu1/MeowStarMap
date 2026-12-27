import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CODES, LIMITS } from './contract'

/**
 * DLL 适配层：唯一触碰 koffi 的模块。
 * 只绑定本地计算导出；明确不绑定 cloth_diy_decode_network / home_build_decode_network。
 */
const require = createRequire(import.meta.url)

interface KoffiFunction {
  (...args: unknown[]): unknown
}

interface KoffiLibrary {
  func(name: string, result?: unknown, args?: unknown[]): KoffiFunction
  unload(): void
}

interface KoffiApi {
  load(file: string): KoffiLibrary
  struct(name: string, members: Record<string, unknown>): unknown
  pointer(type: string): unknown
  decode(pointer: unknown, type: string, length: number): unknown
}

const koffi = require('koffi') as KoffiApi

export const EXPECTED_ABI_VERSION = 1
const FAILURE_RETRY_MS = 30_000

export interface CBytes {
  data: unknown
  len: number
  cap: number
}

export interface DllStatusResult {
  status: number
  bytes: CBytes
}

export interface DllApi {
  readonly abi: number
  /** Step 1：按 UID key 解出照片参数文本；内部完成 free_c_bytes */
  decodeFileBytes(data: Buffer, key: unknown): { status: number; body: Buffer }
  /** Step 3：用相机 key 解密 CameraParams Base64；内部完成 free_c_bytes */
  decryptBase64(b64: Buffer, key: unknown): { status: number; text: string | null }
  mediaKeyCameraParam(): unknown
  mediaKeyFromStr(value: string): unknown
  freeMediaKey(key: unknown): void
  clothDiyFromCodeStr(code: string): unknown
  clothDiyTimestamp(handle: unknown): number
  clothDiyUidBytes(handle: unknown): { status: number; bytes: Buffer }
  freeClothDiy(handle: unknown): void
  homeBuildFromCodeStr(code: string): unknown
  homeBuildServer(handle: unknown): number
  freeHomeBuild(handle: unknown): void
}

export type DllLoadFailureCode =
  | typeof CODES.dllMissing
  | typeof CODES.abiMismatch
  | typeof CODES.dllLoadFailed

export type DllAccess =
  | { ok: true; api: DllApi }
  | { ok: false; code: DllLoadFailureCode; message: string }

function readBytes(bytes: CBytes | null | undefined): Buffer {
  if (!bytes || !bytes.data || bytes.len === 0) return Buffer.alloc(0)
  return Buffer.from(koffi.decode(bytes.data, 'uint8_t', bytes.len) as number[])
}

function resolveDllPath(file = 'nuan5_decryption.dll'): string | null {
  const baseDir = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.join(baseDir, 'lib', file),
    path.join(baseDir, '..', 'lib', file),
    path.join(baseDir, '..', '..', 'lib', file)
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

function loadApi(): DllAccess {
  const dllPath = resolveDllPath()
  if (!dllPath) {
    return { ok: false, code: CODES.dllMissing, message: '未找到 nuan5_decryption.dll' }
  }
  let loaded: KoffiLibrary | null = null
  try {
    loaded = koffi.load(dllPath)
    const abiFn = loaded.func('abi_version', 'uint32_t', []) as KoffiFunction
    const abi = abiFn() as number
    if (abi !== EXPECTED_ABI_VERSION) {
      const actual = abi
      try {
        loaded.unload()
      } catch {
        /* ignore */
      }
      return {
        ok: false,
        code: CODES.abiMismatch,
        message: `解码库 ABI 不匹配：${actual}（需要 ${EXPECTED_ABI_VERSION}）`
      }
    }

    const CBytesStruct = koffi.struct('MsmNikCBytes', {
      data: koffi.pointer('uint8_t'),
      len: 'size_t',
      cap: 'size_t'
    })
    const MediaStruct = koffi.struct('MsmNikResult', { status: 'uint32_t', bytes: CBytesStruct })
    const U8Ptr = koffi.pointer('uint8_t')
    const VoidPtr = koffi.pointer('void')

    const mediaDecrypt = loaded.func('media_decrypt', MediaStruct, [U8Ptr, 'size_t', VoidPtr])
    const mediaDecodeFile = loaded.func('media_decode_file_bytes_unchecked', MediaStruct, [
      U8Ptr,
      'size_t',
      U8Ptr,
      'size_t',
      VoidPtr
    ])
    const mediaKeyCameraParam = loaded.func('media_key_camera_param', VoidPtr, [])
    const mediaKeyFromStr = loaded.func('media_key_from_str', VoidPtr, ['string'])
    const freeMediaKey = loaded.func('free_media_key', 'void', [VoidPtr])
    const freeCBytes = loaded.func('free_c_bytes', 'void', [CBytesStruct])
    const clothDiyFrom = loaded.func('cloth_diy_share_code_from_code_str', VoidPtr, ['string'])
    const clothDiyTimestamp = loaded.func('cloth_diy_share_code_timestamp', 'int64_t', [VoidPtr])
    const clothDiyUidBytes = loaded.func('cloth_diy_share_code_uid_bytes', MediaStruct, [VoidPtr])
    const freeClothDiy = loaded.func('free_cloth_diy_share_code', 'void', [VoidPtr])
    const homeBuildFrom = loaded.func('home_build_share_code_from_code_str', VoidPtr, ['string'])
    const homeBuildServer = loaded.func('home_build_share_code_server', 'int64_t', [VoidPtr])
    const freeHomeBuild = loaded.func('free_home_build_share_code', 'void', [VoidPtr])

    const lib = loaded
    const safeFreeCBytes = (bytes: CBytes): void => {
      try {
        freeCBytes(bytes)
      } catch {
        /* 释放失败不覆盖主结果 */
      }
    }

    const api: DllApi = {
      abi,
      decodeFileBytes(data, key) {
        const flag = Buffer.from([0xff, 0xd9])
        const result = mediaDecodeFile(flag, flag.length, data, data.length, key) as DllStatusResult
        try {
          return {
            status: result.status,
            body: result.status === 0 ? readBytes(result.bytes) : Buffer.alloc(0)
          }
        } finally {
          safeFreeCBytes(result.bytes)
        }
      },
      decryptBase64(b64, key) {
        const result = mediaDecrypt(b64, b64.length, key) as DllStatusResult
        try {
          return {
            status: result.status,
            text: result.status === 0 ? readBytes(result.bytes).toString('utf-8') : null
          }
        } finally {
          safeFreeCBytes(result.bytes)
        }
      },
      mediaKeyCameraParam() {
        return mediaKeyCameraParam()
      },
      mediaKeyFromStr(value) {
        return mediaKeyFromStr(value)
      },
      freeMediaKey(key) {
        try {
          freeMediaKey(key)
        } catch {
          /* ignore */
        }
      },
      clothDiyFromCodeStr(code) {
        return clothDiyFrom(code)
      },
      clothDiyTimestamp(handle) {
        return Number(clothDiyTimestamp(handle) as bigint | number)
      },
      clothDiyUidBytes(handle) {
        const result = clothDiyUidBytes(handle) as DllStatusResult
        try {
          return {
            status: result.status,
            bytes: result.status === 0 ? readBytes(result.bytes) : Buffer.alloc(0)
          }
        } finally {
          safeFreeCBytes(result.bytes)
        }
      },
      freeClothDiy(handle) {
        try {
          freeClothDiy(handle)
        } catch {
          /* ignore */
        }
      },
      homeBuildFromCodeStr(code) {
        return homeBuildFrom(code)
      },
      homeBuildServer(handle) {
        return Number(homeBuildServer(handle) as bigint | number)
      },
      freeHomeBuild(handle) {
        try {
          freeHomeBuild(handle)
        } catch {
          /* ignore */
        }
      }
    }
    // 防止未使用告警：lib 仅用于生命周期持有
    void lib
    return { ok: true, api }
  } catch {
    try {
      loaded?.unload()
    } catch {
      /* ignore */
    }
    return {
      ok: false,
      code: CODES.dllLoadFailed,
      message: '解码库加载失败'
    }
  }
}

let cachedApi: DllApi | null = null
let cachedFailure: { at: number; result: Extract<DllAccess, { ok: false }> } | null = null

export function getDll(): DllAccess {
  if (cachedApi) return { ok: true, api: cachedApi }
  const now = Date.now()
  if (cachedFailure && now - cachedFailure.at < FAILURE_RETRY_MS) {
    return cachedFailure.result
  }
  const result = loadApi()
  if (result.ok) {
    cachedApi = result.api
    cachedFailure = null
  } else {
    cachedFailure = { at: now, result }
  }
  return result
}

export function resetDllStateForTest(): void {
  cachedApi = null
  cachedFailure = null
}

let mutexChain: Promise<unknown> = Promise.resolve()

/** 串行化所有 DLL 调用，避免并发操作 C 内存 */
export function withDllMutex<T>(task: () => T | Promise<T>): Promise<T> {
  const next = mutexChain.then(task)
  mutexChain = next.catch(() => {})
  return next
}

const operations = {
  document: 1,
  camera: 2,
  photo: 3,
  cloth: 4,
  home: 5,
  history: 6,
  qrText: 7,
  qrImage: 8,
  boxRead: 9,
  boxWrite: 10
} as const

export interface ParamsBridge {
  readonly abi: number
  convert(operation: keyof typeof operations, input: Buffer | string): Buffer | null
}

let bridge: ParamsBridge | null = null
let bridgeRetryAt = 0

/** Rust 返回的字节仅在本调用内有效，复制后必须由同一动态库释放。 */
export function getBridge(): ParamsBridge | null {
  if (bridge || Date.now() < bridgeRetryAt) return bridge
  bridgeRetryAt = Date.now() + FAILURE_RETRY_MS
  const file = resolveDllPath('nikki_params_bridge.dll')
  if (!file) return null
  let lib: KoffiLibrary | undefined
  try {
    lib = koffi.load(file)
    const abi = lib.func('nikki_params_abi', 'uint32_t', [])()
    if (abi !== 1) throw new Error('ABI')
    const parse = lib.func('nikki_params_parse', 'void *', [
      'uint32_t',
      'uint8_t *',
      'uint32_t',
      'uint32_t *'
    ])
    const release = lib.func('nikki_params_free', 'void', ['void *', 'uint32_t'])
    bridge = {
      abi,
      convert(operation, input) {
        const bytes = typeof input === 'string' ? Buffer.from(input, 'utf8') : input
        if (bytes.length === 0 || bytes.length > LIMITS.maxNativeBytes) return null
        const size = Buffer.alloc(4)
        const ptr = parse(operations[operation], bytes, bytes.length, size)
        if (!ptr) return null
        const len = size.readUInt32LE()
        try {
          if (!len || len > LIMITS.maxNativeBytes) return null
          return Buffer.from(koffi.decode(ptr, 'uint8_t', len) as Uint8Array)
        } finally {
          release(ptr, len)
        }
      }
    }
    return bridge
  } catch {
    try {
      lib?.unload()
    } catch {
      /* 库尚未就绪 */
    }
    return null
  }
}

export function convertJson<T>(
  operation: Exclude<keyof typeof operations, 'boxWrite'>,
  input: string | Buffer,
  parser = getBridge()
): T | null {
  try {
    const result = parser?.convert(operation, input)
    return result ? (JSON.parse(result.toString('utf8')) as T) : null
  } catch {
    return null
  }
}
