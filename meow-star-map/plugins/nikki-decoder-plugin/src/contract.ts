export const STATUS = {
  ok: 'ok',
  partial: 'partial',
  invalidInput: 'invalid-input',
  limitExceeded: 'limit-exceeded',
  notFound: 'not-found',
  unsupportedType: 'unsupported-type',
  corruptedFormat: 'corrupted-format',
  versionUnknown: 'version-unknown',
  decoderUnavailable: 'decoder-unavailable',
  decoderError: 'decoder-error',
  cancelled: 'cancelled'
} as const

export type Status = (typeof STATUS)[keyof typeof STATUS]

export const CODES = {
  invalidInput: 'INVALID_INPUT',
  invalidMediaId: 'INVALID_MEDIA_ID',
  mediaNotFound: 'MEDIA_NOT_FOUND',
  unsupportedMediaType: 'UNSUPPORTED_MEDIA_TYPE',
  fileUnreadable: 'FILE_UNREADABLE',
  fileTooLarge: 'FILE_TOO_LARGE',
  fileTooSmall: 'FILE_TOO_SMALL',
  uidNotFound: 'UID_NOT_FOUND',
  cameraKeyFailed: 'CAMERA_KEY_FAILED',
  paramsNotContained: 'PARAMS_NOT_CONTAINED',
  cameraVersionUnknown: 'CAMERA_VERSION_UNKNOWN',
  photoJsonInvalid: 'PHOTO_JSON_INVALID',
  dllMissing: 'DLL_MISSING',
  abiMismatch: 'ABI_MISMATCH',
  dllLoadFailed: 'DLL_LOAD_FAILED',
  dllNullPointer: 'DLL_NULL_POINTER',
  dllBadPayload: 'DLL_BAD_PAYLOAD',
  dllIo: 'DLL_IO',
  invalidShareCode: 'INVALID_SHARE_CODE',
  invalidUid: 'INVALID_UID',
  networkDisabled: 'NETWORK_DISABLED',
  bridgeUnavailable: 'BRIDGE_UNAVAILABLE',
  invalidCamera: 'INVALID_CAMERA_PARAMS',
  invalidHistory: 'INVALID_SHARE_HISTORY',
  invalidQr: 'INVALID_QR_CODE',
  invalidBox: 'INVALID_PARAMBOX',
  resultExpired: 'RESULT_EXPIRED',
  resultTooLarge: 'RESULT_TOO_LARGE',
  resultChunked: 'RESULT_CHUNKED',
  shareCodeEmpty: 'SHARE_CODE_EMPTY',
  shareCodeUnrecognized: 'SHARE_CODE_UNRECOGNIZED',
  shareCodeAmbiguous: 'SHARE_CODE_AMBIGUOUS',
  payloadInvalid: 'PAYLOAD_INVALID',
  archiveInvalidFormat: 'ARCHIVE_INVALID_FORMAT',
  archiveVersionUnsupported: 'ARCHIVE_VERSION_UNSUPPORTED',
  archiveIntegrityFailed: 'ARCHIVE_INTEGRITY_FAILED',
  archiveTooLarge: 'ARCHIVE_TOO_LARGE',
  archiveItemInvalid: 'ARCHIVE_ITEM_INVALID',
  itemRejected: 'ITEM_REJECTED',
  timeBudgetExceeded: 'TIME_BUDGET_EXCEEDED',
  cancelled: 'CANCELLED',
  internalError: 'INTERNAL_ERROR'
} as const

export type ErrorCode = (typeof CODES)[keyof typeof CODES]

export const WARN = {
  uidIgnored: 'UID_IGNORED',
  cameraVersionUnknown: 'CAMERA_VERSION_UNKNOWN',
  photoJsonInvalid: 'PHOTO_JSON_INVALID',
  payloadInvalid: 'PAYLOAD_INVALID',
  partialFields: 'PARTIAL_FIELDS',
  inputTruncated: 'INPUT_TRUNCATED',
  duplicateIds: 'DUPLICATE_IDS'
} as const

export interface Warning {
  code: string
  field?: string
}

export interface ResultBase {
  ok: boolean
  status: Status
  contractVersion: number
  decoderVersion: string
  code?: string
  error?: string
  warnings?: Warning[]
}

export const LIMITS = {
  maxFileSize: 10 * 1024 * 1024,
  minFileSize: 4,
  maxBatchIds: 200,
  maxInputTextLength: 256 * 1024,
  maxPayloadLength: 256 * 1024,
  maxCandidates: 64,
  maxCandidateLength: 4096,
  maxExportItems: 200,
  maxArchiveItems: 500,
  maxArchiveBytes: 512 * 1024,
  maxRpcBytes: 1024 * 1024,
  maxNativeBytes: 32 * 1024 * 1024,
  maxManifestBytes: 16 * 1024 * 1024,
  maxQrBytes: 10 * 1024 * 1024,
  timeBudgetMs: 25_000,
  mediaCacheSize: 6000,
  shareCodeCacheSize: 200
} as const

/** 仅这些字段允许进入上层筛选索引；其余字段只做展示，不承诺稳定 */
export const STABLE_FIELDS = {
  photo: [
    'worldId',
    'place',
    'city',
    'weather',
    'photoMode',
    'taken.day',
    'taken.hour',
    'taken.minute',
    'taken.second',
    'camera.filterId',
    'camera.lightId',
    'camera.focalLength'
  ],
  clothDiy: [
    'type',
    'timestamp',
    'clothes[].id',
    'clothes[].clothType',
    'clothes[].state',
    'clothes[].species',
    'clothes[].outfitFeature'
  ],
  homeBuild: ['type', 'server']
} as const
