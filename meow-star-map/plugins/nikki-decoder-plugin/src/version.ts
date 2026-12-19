export const CONTRACT_VERSION = 1
export const DECODER_VERSION = '1.1.0'

export const CAPABILITIES = [
  'photo-decode',
  'photo-decode-many',
  'share-code-parse',
  'params-export',
  'params-import',
  'cache-clear'
] as const

export const SUPPORTED_FORMATS = {
  cameraParams: ['v1', 'v2', 'v3'],
  shareCode: ['cloth-diy', 'home-build'],
  archive: 1
} as const