import { createHash } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import type { LibraryItem, PluginContext } from './context'
import {
  buildPhotoMetadata,
  buildSourceResource,
  buildThumbnailResource,
  decodeCursor,
  encodeCursor,
  mapToAssetSummary,
  mapToNikkiAsset,
  parseResourceId,
  type SyncMediaRow
} from './row-mappers'
import type {
  AssetDetailResponse,
  AssetListQuery,
  AssetListResponse,
  ChangesResponse,
  MediaResource,
  Revision
} from '../shared/protocol'

const PAGE_LIMIT = 500
const REVISION_ID_SPACE = 1000

export interface LibraryChange {
  assetId: string
  revision: Revision
  created: boolean
  deleted: boolean
}

function effectiveTime(item: LibraryItem): number {
  const updated = Date.parse(item.updatedAt)
  if (Number.isFinite(updated)) return updated
  const modified = Date.parse(item.modifiedAt)
  return Number.isFinite(modified) ? modified : 0
}

export function revisionOf(item: LibraryItem): Revision {
  return effectiveTime(item) * REVISION_ID_SPACE + (item.id % REVISION_ID_SPACE)
}

function toSyncRow(item: LibraryItem): SyncMediaRow {
  return {
    id: item.id,
    file_path: item.filePath,
    file_name: item.fileName,
    file_type: item.fileType,
    file_ext: item.fileExt,
    file_size: item.fileSize,
    width: item.width,
    height: item.height,
    duration: item.duration,
    created_at: item.createdAt,
    modified_at: item.modifiedAt,
    thumbnail: item.thumbnail,
    account_uid: item.accountUid,
    indexed_at: item.indexedAt,
    is_deleted: item.deleted ? 1 : 0,
    deleted_at: item.deletedAt,
    is_missing: item.isMissing ? 1 : 0,
    is_corrupted: item.isCorrupted ? 1 : 0,
    editor_metadata: item.editorMetadata,
    sha256: item.sha256
  }
}

function assetTypeOf(item: LibraryItem): 'photo' | 'video' | 'unknown' {
  if (item.fileType === 'image') return 'photo'
  if (item.fileType === 'video') return 'video'
  return 'unknown'
}

function sortKeyOf(item: LibraryItem): string {
  return item.modifiedAt || item.createdAt
}

export class LibraryCache {
  private items = new Map<number, LibraryItem>()
  private revision: Revision = 0
  private hashes = new Map<string, string>()

  constructor(private readonly ctx: PluginContext) {}

  get libraryRevision(): Revision {
    return this.revision
  }

  get count(): number {
    return this.items.size
  }

  async refreshAll(): Promise<LibraryChange[]> {
    const previous = this.items
    const next = new Map<number, LibraryItem>()
    let cursor: { updatedAt: string; id: number } | undefined
    for (;;) {
      const page = await this.ctx.library.list({
        limit: PAGE_LIMIT,
        includeDeleted: true,
        ...(cursor ? { cursor } : {})
      })
      for (const item of page.items) next.set(item.id, item)
      if (!page.nextCursor) break
      cursor = page.nextCursor
    }
    this.items = next
    let max = 0
    for (const item of next.values()) max = Math.max(max, revisionOf(item))
    this.revision = max

    const changes: LibraryChange[] = []
    for (const [id, item] of next) {
      const before = previous.get(id)
      if (before && revisionOf(before) === revisionOf(item)) continue
      changes.push({
        assetId: String(id),
        revision: revisionOf(item),
        created: !before,
        deleted: item.deleted
      })
    }
    for (const [id, item] of previous) {
      if (next.has(id)) continue
      changes.push({
        assetId: String(id),
        revision: this.revision,
        created: false,
        deleted: item.deleted
      })
    }
    return changes
  }

  get(id: number): LibraryItem | null {
    return this.items.get(id) ?? null
  }

  listAssets(query: AssetListQuery = {}): AssetListResponse {
    const limit = Math.min(Math.max(query.limit ?? 100, 1), 500)
    let items = [...this.items.values()]
    if (query.includeDeleted !== true) items = items.filter((item) => !item.deleted)
    if (query.type) items = items.filter((item) => assetTypeOf(item) === query.type)
    if (query.afterRevision !== undefined) {
      items = items.filter((item) => revisionOf(item) > query.afterRevision!)
    }
    items.sort((a, b) => {
      const key = sortKeyOf(b).localeCompare(sortKeyOf(a))
      return key !== 0 ? key : b.id - a.id
    })
    let start = 0
    if (query.cursor) {
      const cursor = decodeCursor(query.cursor)
      start = items.findIndex((item) => {
        const key = sortKeyOf(item)
        return key < cursor.sortKey || (key === cursor.sortKey && item.id < cursor.id)
      })
      if (start < 0) start = items.length
    }
    const page = items.slice(start, start + limit)
    const hasMore = start + limit < items.length
    const last = page[page.length - 1]
    return {
      items: page.map((item) =>
        mapToAssetSummary({
          row: toSyncRow(item),
          hasMotionLink: false,
          revision: revisionOf(item)
        })
      ),
      ...(hasMore && last
        ? { nextCursor: encodeCursor({ sortKey: sortKeyOf(last), id: last.id }) }
        : {}),
      libraryRevision: this.revision
    }
  }

  changesAfter(after: Revision, limit = 1000): ChangesResponse {
    const candidates = [...this.items.values()]
      .filter((item) => revisionOf(item) > after)
      .sort((a, b) => revisionOf(a) - revisionOf(b))
      .slice(0, limit)
    return {
      changes: candidates.map((item) => {
        const revision = revisionOf(item)
        const created = item.createdAt === item.updatedAt || item.createdAt === item.modifiedAt
        return {
          revision,
          type: item.deleted ? 'asset.deleted' : created ? 'asset.created' : 'asset.updated',
          assetId: String(item.id),
          occurredAt: item.updatedAt
        }
      }),
      libraryRevision: this.revision,
      fullResyncRequired: false
    }
  }

  async detail(assetId: string): Promise<AssetDetailResponse | null> {
    const id = parseAssetId(assetId)
    if (id === null) return null
    const item = this.items.get(id)
    if (!item) return null
    const row = toSyncRow(item)
    const resources: MediaResource[] = [
      buildSourceResource(row, await this.sha256Of(item.filePath, item.sha256))
    ]
    if (item.thumbnail) {
      try {
        const size = statSync(item.thumbnail).size
        const thumbnail = buildThumbnailResource(
          row,
          await this.sha256Of(item.thumbnail, null),
          size
        )
        if (thumbnail) resources.push(thumbnail)
      } catch {
        // 缩略图缺失时只提供源资源
      }
    }
    return {
      asset: mapToNikkiAsset({
        row,
        resources,
        metadata: buildPhotoMetadata(row),
        revision: revisionOf(item)
      })
    }
  }

  async resource(
    assetId: string,
    resourceId: string
  ): Promise<{ resource: MediaResource; absolutePath: string } | null> {
    const id = parseAssetId(assetId)
    if (id === null) return null
    const parsed = parseResourceId(resourceId)
    if (!parsed) return null
    const item = this.items.get(parsed.mediaId)
    if (!item || parsed.mediaId !== id) return null
    const row = toSyncRow(item)
    if (parsed.kind === 'primary') {
      return {
        resource: buildSourceResource(row, await this.sha256Of(item.filePath, item.sha256)),
        absolutePath: item.filePath
      }
    }
    if (parsed.kind === 'thumbnail' && item.thumbnail) {
      let size = 0
      try {
        size = statSync(item.thumbnail).size
      } catch {
        return null
      }
      const thumbnail = buildThumbnailResource(row, await this.sha256Of(item.thumbnail, null), size)
      return thumbnail ? { resource: thumbnail, absolutePath: item.thumbnail } : null
    }
    return null
  }

  private async sha256Of(filePath: string, known: string | null): Promise<string> {
    if (known && /^[a-f0-9]{64}$/i.test(known)) return known.toLowerCase()
    const cached = this.hashes.get(filePath)
    if (cached) return cached
    const hash = await hashFile(filePath)
    this.hashes.set(filePath, hash)
    return hash
  }
}

function parseAssetId(value: string): number | null {
  if (!/^\d+$/.test(value)) return null
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

function hashFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}
