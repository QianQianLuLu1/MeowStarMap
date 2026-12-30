export const CONTRACT_VERSION = 1
export const DECODER_VERSION = '1.2.0'
export const UPSTREAM_COMMIT = '0abcca1136a104a5134313be5d8f15ddbdd0b4c1'

export const CAPABILITIES = [
  'photo-decode',
  'photo-decode-many',
  'photo-decode-cached',
  'share-code-parse',
  'params-export',
  'params-import',
  'cache-clear',
  'camera-params-parse',
  'share-payload-parse',
  'share-history-parse',
  'share-qr-parse',
  'result-read'
] as const

export const NATIVE_CAPABILITIES = [
  'photo-details',
  'qr-image',
  'parambox-import',
  'parambox-export',
  'outfit-details'
] as const

export const SUPPORTED_FORMATS = {
  cameraParams: ['v1', 'v2', 'v3'],
  shareCode: ['cloth-diy', 'home-build', 'camera'],
  archive: 1,
  archives: [1, 2],
  photos: ['nikki-photo', 'clock-in', 'collage', 'diy'],
  qrImages: ['png', 'jpeg', 'webp'],
  parambox: 'msgpack'
} as const
