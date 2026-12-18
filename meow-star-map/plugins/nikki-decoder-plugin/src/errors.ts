import { CODES, type ErrorCode, STATUS, type Status, type Warning } from './contract'
import { CONTRACT_VERSION, DECODER_VERSION } from './version'

export class PluginError extends Error {
  readonly code: ErrorCode
  readonly status: Status

  constructor(code: ErrorCode, status: Status, message: string) {
    super(message)
    this.name = 'PluginError'
    this.code = code
    this.status = status
  }
}

export interface MappedError {
  code: ErrorCode
  status: Status
  message: string
}

const STATUS_MESSAGES: Record<number, string> = {
  1: '解码库内部错误（空指针）',
  2: '参数数据长度不是 16 的倍数',
  3: 'Base64 解码失败',
  4: '未找到数据起始标记',
  5: '未找到数据结束标记',
  6: '解码库读写失败',
  7: '数据不是合法 UTF-8',
  8: '搭配码无效',
  9: 'UID 不是数字串',
  10: '离线模式不提供联网解码',
  11: '家园码无效',
  12: '参数反序列化失败'
}

/** DLL status 的唯一映射真源；对未知状态保守回落 decoder-error */
export function mapDllStatus(status: number): MappedError {
  const message = STATUS_MESSAGES[status]
  switch (status) {
    case 1:
      return { code: CODES.dllNullPointer, status: STATUS.decoderError, message: message }
    case 2:
    case 3:
    case 4:
    case 5:
    case 7:
    case 12:
      return { code: CODES.dllBadPayload, status: STATUS.corruptedFormat, message: message }
    case 6:
      return { code: CODES.dllIo, status: STATUS.decoderError, message: message }
    case 8:
    case 11:
      return { code: CODES.invalidShareCode, status: STATUS.invalidInput, message: message }
    case 9:
      return { code: CODES.invalidUid, status: STATUS.invalidInput, message: message }
    case 10:
      return { code: CODES.networkDisabled, status: STATUS.decoderError, message: message }
    default:
      return {
        code: CODES.dllBadPayload,
        status: STATUS.decoderError,
        message: `解码失败（状态 ${status}）`
      }
  }
}

export function normalizeError(error: unknown): MappedError {
  if (error instanceof PluginError) {
    return { code: error.code, status: error.status, message: error.message }
  }
  return { code: CODES.internalError, status: STATUS.decoderError, message: '解码器内部错误' }
}

export function baseFields(extra?: { warnings?: Warning[] }): {
  contractVersion: number
  decoderVersion: string
  warnings?: Warning[]
} {
  return {
    contractVersion: CONTRACT_VERSION,
    decoderVersion: DECODER_VERSION,
    ...(extra?.warnings && extra.warnings.length > 0 ? { warnings: extra.warnings } : {})
  }
}

export function failureEnvelope(error: unknown, extra?: { warnings?: Warning[] }): {
  ok: false
  status: Status
  code: ErrorCode
  error: string
  contractVersion: number
  decoderVersion: string
  warnings?: Warning[]
} {
  const mapped = normalizeError(error)
  return {
    ok: false,
    status: mapped.status,
    code: mapped.code,
    error: mapped.message,
    ...baseFields(extra)
  }
}