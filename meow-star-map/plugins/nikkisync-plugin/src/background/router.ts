import { createHash } from 'node:crypto'
import { open, stat } from 'node:fs/promises'
import type { HttpRequest, HttpResponse } from './context'
import type { AuthService } from './auth'
import type { ServerIdentity } from './identity'
import type { LibraryCache } from './library'
import type { PairingError, PairingStore } from './pairing'
import { exportJpeg } from './jpeg-export'
import {
  API_ROUTES,
  PROTOCOL_VERSION,
  isAssetType,
  type ApiErrorCode,
  type AssetListQuery,
  type PairRequest
} from '../shared/protocol'

const MAX_JSON_BODY = 1024 * 1024
const MAX_EXPORT_BYTES = 128 * 1024 * 1024
const ASSET_ID = /^\d+$/
const AUTH_FAILURE = 'Request signature is missing or invalid'

export interface RouterDeps {
  identity: ServerIdentity
  auth: AuthService
  pairing: PairingStore
  library: LibraryCache
  getAddresses: () => string[]
  fingerprintSha256: string
  log: (level: 'info' | 'warn', message: string) => void
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
  return {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers
    },
    body: JSON.stringify(body)
  }
}

function apiError(status: number, code: ApiErrorCode, message: string): HttpResponse {
  return json(status, { error: { code, message } })
}

function bodyOf(request: HttpRequest): Buffer {
  if (!request.bodyBase64) return Buffer.alloc(0)
  return Buffer.from(request.bodyBase64, 'base64')
}

function nonNegativeInt(value: string): number | undefined {
  if (!/^\d+$/.test(value)) return undefined
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : undefined
}

function isValidCursor(value: string): boolean {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as {
      t?: unknown
      id?: unknown
    }
    return typeof parsed.t === 'string' && typeof parsed.id === 'number'
  } catch {
    return false
  }
}

export function createRouter(deps: RouterDeps): (request: HttpRequest) => Promise<HttpResponse> {
  let exportBusy = false

  const verify = (request: HttpRequest, body?: Uint8Array): ReturnType<AuthService['verifyRequest']> =>
    deps.auth.verifyRequest({
      method: request.method,
      url: request.url,
      headers: request.headers,
      ...(body === undefined ? {} : { body })
    })

  async function pair(request: HttpRequest): Promise<HttpResponse> {
    const body = bodyOf(request)
    if (body.length > MAX_JSON_BODY) return apiError(400, 'bad_request', 'Request body too large')
    let parsed: PairRequest
    try {
      parsed = JSON.parse(body.toString('utf8')) as PairRequest
    } catch {
      return apiError(400, 'bad_request', 'Pair request must be valid JSON')
    }
    if (!parsed?.pairingToken || !parsed.device?.deviceId || !parsed.device?.publicKey) {
      return apiError(400, 'bad_request', 'Pair request is missing required fields')
    }
    try {
      return json(200, await deps.pairing.redeem(parsed))
    } catch (error) {
      const code = (error as PairingError).code
      if (code === 'pairing_expired') return apiError(410, code, 'Pairing token expired')
      if (code === 'pairing_invalid') return apiError(401, code, 'Pairing token is invalid')
      if (code === 'bad_request') return apiError(400, code, 'Pair request is invalid')
      deps.log('warn', `pair failed: ${String(error)}`)
      return apiError(500, 'internal_error', 'Pairing failed')
    }
  }

  function listAssets(url: URL): HttpResponse {
    const query: AssetListQuery = {}
    const limit = url.searchParams.get('limit')
    if (limit !== null) {
      const parsed = nonNegativeInt(limit)
      if (parsed === undefined || parsed < 1 || parsed > 500) {
        return apiError(400, 'bad_request', 'limit must be 1..500')
      }
      query.limit = parsed
    }
    const cursor = url.searchParams.get('cursor')
    if (cursor !== null && cursor !== '') {
      if (!isValidCursor(cursor)) return apiError(400, 'bad_request', 'cursor is invalid')
      query.cursor = cursor
    }
    const type = url.searchParams.get('type')
    if (type !== null) {
      if (!isAssetType(type)) return apiError(400, 'bad_request', 'type is invalid')
      query.type = type
    }
    const after = url.searchParams.get('afterRevision')
    if (after !== null) {
      const parsed = nonNegativeInt(after)
      if (parsed === undefined) return apiError(400, 'bad_request', 'afterRevision is invalid')
      query.afterRevision = parsed
    }
    if (url.searchParams.get('includeDeleted') === 'true') query.includeDeleted = true
    return json(200, deps.library.listAssets(query))
  }

  function assetDetail(assetId: string): Promise<HttpResponse> {
    if (!ASSET_ID.test(assetId)) return Promise.resolve(apiError(404, 'not_found', 'Asset not found'))
    return deps.library.detail(assetId).then((detail) =>
      detail ? json(200, detail) : apiError(404, 'not_found', 'Asset not found')
    )
  }

  async function patchMetadata(assetId: string, body: Buffer): Promise<HttpResponse> {
    if (!ASSET_ID.test(assetId)) return apiError(404, 'not_found', 'Asset not found')
    const detail = await deps.library.detail(assetId)
    if (!detail) return apiError(404, 'not_found', 'Asset not found')
    let parsed: unknown
    try {
      parsed = JSON.parse(body.toString('utf8'))
    } catch {
      return apiError(400, 'bad_request', 'Metadata patch must be valid JSON')
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return apiError(400, 'bad_request', 'Metadata patch must be a JSON object')
    }
    const keys = Object.keys(parsed as Record<string, unknown>)
    if (keys.length > 0) {
      return apiError(
        400,
        'bad_request',
        `Metadata field is read-only or unsupported: ${keys[0]}`
      )
    }
    return json(200, { ...detail, revision: deps.library.libraryRevision })
  }

  async function resource(assetId: string, resourceId: string): Promise<HttpResponse> {
    if (!ASSET_ID.test(assetId)) {
      return apiError(404, 'resource_not_ready', 'Resource not found or not ready')
    }
    const location = await deps.library.resource(assetId, resourceId)
    if (!location) return apiError(404, 'resource_not_ready', 'Resource not found or not ready')
    try {
      await stat(location.absolutePath)
    } catch {
      return apiError(404, 'resource_not_ready', 'Source file is unavailable')
    }
    return {
      status: 200,
      headers: {
        'content-type': location.resource.mimeType,
        'cache-control': 'private, max-age=31536000, immutable',
        'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(location.resource.fileName)}`,
        etag: `"sha256:${location.resource.sha256}"`,
        'x-nikkisync-sha256': location.resource.sha256
      },
      file: location.absolutePath
    }
  }

  async function exportStill(
    request: HttpRequest,
    url: URL,
    assetId: string,
    resourceId: string
  ): Promise<HttpResponse> {
    const exifParam = url.searchParams.get('exif')
    const rotationParam = url.searchParams.get('rotation')
    const invalid =
      Array.from(url.searchParams.keys()).some((key) => !['exif', 'rotation'].includes(key)) ||
      url.searchParams.getAll('exif').length !== 1 ||
      url.searchParams.getAll('rotation').length !== 1 ||
      !['true', 'false'].includes(exifParam ?? '') ||
      !['0', '90', '180', '270'].includes(rotationParam ?? '') ||
      request.headers.range !== undefined
    if (invalid) return apiError(400, 'bad_request', 'Invalid JPEG export options')
    const unavailable = apiError(404, 'resource_not_ready', 'Ordinary JPEG resource unavailable')
    if (!ASSET_ID.test(assetId)) return unavailable
    const [location, detail] = await Promise.all([
      deps.library.resource(assetId, resourceId),
      deps.library.detail(assetId)
    ])
    if (
      !location ||
      !detail ||
      detail.asset.type !== 'photo' ||
      detail.asset.state !== 'ready' ||
      location.resource.role !== 'source_primary' ||
      location.resource.mimeType !== 'image/jpeg'
    ) {
      return unavailable
    }
    if (exportBusy) {
      return apiError(429, 'resource_not_ready', 'Please retry after the current export')
    }
    exportBusy = true
    try {
      const size = location.resource.sizeBytes
      const hash = location.resource.sha256.toLowerCase()
      if (!Number.isSafeInteger(size) || size < 4 || size > MAX_EXPORT_BYTES) {
        return apiError(409, 'resource_not_ready', 'Source changed or export unsupported')
      }
      const handle = await open(location.absolutePath, 'r')
      let bytes: Buffer
      try {
        const before = await handle.stat()
        if (!before.isFile() || before.size !== size) throw new Error('Source changed')
        bytes = Buffer.alloc(size)
        let offset = 0
        while (offset < size) {
          const part = await handle.read(bytes, offset, size - offset, offset)
          if (!part.bytesRead) throw new Error('Truncated')
          offset += part.bytesRead
        }
        const after = await handle.stat()
        if (
          after.size !== before.size ||
          after.mtimeMs !== before.mtimeMs ||
          createHash('sha256').update(bytes).digest('hex') !== hash
        ) {
          throw new Error('Source changed')
        }
      } finally {
        await handle.close()
      }
      const output = exportJpeg(
        bytes,
        detail.asset.metadata,
        { exif: exifParam === 'true', rotation: Number(rotationParam) as 0 | 90 | 180 | 270 },
        MAX_EXPORT_BYTES
      )
      bytes.fill(0)
      const exportedHash = createHash('sha256').update(output).digest('hex')
      return {
        status: 200,
        headers: {
          'content-type': 'image/jpeg',
          'x-nikkisync-sha256': exportedHash,
          'x-nikkisync-exif': exifParam === 'true' ? '1' : '0',
          'x-nikkisync-rotation': rotationParam!,
          'x-nikkisync-export': 'jpeg-exif-v1',
          'cache-control': 'private, no-store'
        },
        body: output.toString('base64'),
        bodyEncoding: 'base64'
      }
    } catch (error) {
      deps.log('warn', `export failed: ${String(error)}`)
      return apiError(409, 'resource_not_ready', 'Source changed or JPEG metadata cannot be exported')
    } finally {
      exportBusy = false
    }
  }

  return async function route(request: HttpRequest): Promise<HttpResponse> {
    const url = new URL(request.url, 'https://wxnn.local')
    const method = request.method
    const body = bodyOf(request)

    if (method === 'GET' && url.pathname === API_ROUTES.serverInfo) {
      return json(200, {
        protocolVersion: PROTOCOL_VERSION,
        serverId: deps.identity.serverId,
        name: deps.identity.serverName,
        libraryRevision: deps.library.libraryRevision,
        connectionHosts: deps.getAddresses(),
        capabilities: {
          websocketEvents: true,
          rangeRequests: true,
          metadataV1: true,
          motionAssets: false
        }
      })
    }

    if (method === 'POST' && url.pathname === API_ROUTES.pair) return pair(request)

    const metadataMatch = url.pathname.match(/^\/v1\/assets\/([^/]+)\/metadata$/)
    if (method === 'PATCH' && metadataMatch) {
      const auth = await verify(request, body)
      if (!auth.ok) return apiError(401, 'unauthorized', AUTH_FAILURE)
      return patchMetadata(decodeURIComponent(metadataMatch[1]!), body)
    }

    const auth = await verify(request)
    if (!auth.ok) return apiError(401, 'unauthorized', AUTH_FAILURE)

    if (method === 'GET' && url.pathname === API_ROUTES.assets) return listAssets(url)
    if (
      method === 'GET' &&
      (url.pathname === API_ROUTES.suitSearch || url.pathname === API_ROUTES.clothingSearch)
    ) {
      const query = (url.searchParams.get('q') ?? '').trim()
      if (!query) return apiError(400, 'bad_request', 'q is required')
      if (query.length > 80) return apiError(400, 'bad_request', 'q is too long')
      return json(200, { query, items: [] })
    }
    if (method === 'GET' && url.pathname === API_ROUTES.profileStats) {
      return json(200, {
        libraryRevision: deps.library.libraryRevision,
        topSuits: [],
        topClothing: []
      })
    }
    if (method === 'GET' && url.pathname === API_ROUTES.changes) {
      const after = nonNegativeInt(url.searchParams.get('after') ?? '')
      if (after === undefined) return apiError(400, 'bad_request', 'after revision is required')
      return json(200, deps.library.changesAfter(after))
    }
    const clothingMatch = url.pathname.match(/^\/v1\/assets\/([^/]+)\/clothing\/([^/]+)\/thumbnail$/)
    if ((method === 'GET' || method === 'HEAD') && clothingMatch) {
      return apiError(404, 'resource_not_ready', 'Clothing thumbnail is unavailable')
    }
    const exportMatch = url.pathname.match(/^\/v1\/assets\/([^/]+)\/resources\/([^/]+)\/export$/)
    if ((method === 'GET' || method === 'HEAD') && exportMatch) {
      return exportStill(
        request,
        url,
        decodeURIComponent(exportMatch[1]!),
        decodeURIComponent(exportMatch[2]!)
      )
    }
    const resourceMatch = url.pathname.match(/^\/v1\/assets\/([^/]+)\/resources\/([^/]+)$/)
    if ((method === 'GET' || method === 'HEAD') && resourceMatch) {
      return resource(
        decodeURIComponent(resourceMatch[1]!),
        decodeURIComponent(resourceMatch[2]!)
      )
    }
    const assetMatch = url.pathname.match(/^\/v1\/assets\/([^/]+)$/)
    if (method === 'GET' && assetMatch) {
      return assetDetail(decodeURIComponent(assetMatch[1]!))
    }
    return apiError(404, 'not_found', 'Route not found')
  }
}
