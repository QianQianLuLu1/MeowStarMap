import { useCallback, useEffect, useRef, useState } from 'react'
import type { MediaCursor, MediaFileDto } from '@shared/contracts/domains/media'
import { invoke } from '@shared/plugin-sdk'

export interface GalleryQuery {
  mediaSource: 'gallery' | 'all' | 'game' | 'launcher' | 'cloud' | 'local_screenshot'
  albumKey: string
  /** 关键字：文件名 / 路径 / 标签 / 备注 */
  keyword: string
  accountUid: string
  sceneCategory: string
  outfit: string
  minRating: number
  sortBy: 'createdAt' | 'modifiedAt' | 'fileName' | 'fileSize' | 'rating' | 'deletedAt'
  sortOrder: 'asc' | 'desc'
  /** all = 图库，trash = 回收站 */
  scope?: 'all' | 'trash'
  /** 回收站来源分区（仅 scope='trash' 生效） */
  trashOrigin?: 'all' | 'user' | 'root'
  /** 只看收藏 */
  favoriteOnly?: boolean
  /** 只看指定用户分类；null = 不筛选 */
  categoryId?: number | null
}

const PAGE_SIZE = 200

/** 图库默认查询：全部来源、按时间倒序（首页与画廊页共用） */
export const DEFAULT_GALLERY_QUERY: GalleryQuery = {
  mediaSource: 'gallery',
  albumKey: 'all',
  keyword: '',
  accountUid: 'all',
  sceneCategory: 'all',
  outfit: 'all',
  minRating: 0,
  sortBy: 'createdAt',
  sortOrder: 'desc',
  favoriteOnly: false,
  categoryId: null
}

export interface GalleryMediaState {
  files: MediaFileDto[]
  total: number | null
  typeCounts: { image: number; video: number } | null
  hasMore: boolean
  loading: boolean
  loadingMore: boolean
  error: string | null
  loadMore(): void
  reload(): void
  toggleFavorite(file: MediaFileDto): void
  /** 局部替换单条记录（分类等即时生效场景，避免整页重载丢滚动位置） */
  patchFile(id: number, patch: Partial<MediaFileDto>): void
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 每次查询变化开启新一代请求，旧首屏/翻页响应不得再写回状态。 */
export class RequestEpoch {
  private value = 0

  begin(): number {
    return ++this.value
  }

  current(): number {
    return this.value
  }

  isCurrent(token: number): boolean {
    return token === this.value
  }

  invalidate(token: number): void {
    if (token === this.value) this.value += 1
  }
}

export function useGalleryMedia(query: GalleryQuery): GalleryMediaState {
  const [files, setFiles] = useState<MediaFileDto[]>([])
  const [total, setTotal] = useState<number | null>(null)
  const [typeCounts, setTypeCounts] = useState<{ image: number; video: number } | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  const cursorRef = useRef<MediaCursor | null>(null)
  const hasMoreRef = useRef(false)
  const loadingRef = useRef(false)
  const epochRef = useRef<RequestEpoch | null>(null)
  const epoch = (epochRef.current ??= new RequestEpoch())

  const { mediaSource, albumKey, keyword, accountUid, sceneCategory, outfit, minRating, sortBy, sortOrder } = query
  const scope = query.scope ?? 'all'
  const trashOrigin = query.trashOrigin ?? 'all'
  const favoriteOnly = query.favoriteOnly ?? false
  const categoryId = query.categoryId ?? null
  const queryKey = `${mediaSource}|${albumKey}|${keyword}|${accountUid}|${sceneCategory}|${outfit}|${minRating}|${sortBy}|${sortOrder}|${scope}|${trashOrigin}|${favoriteOnly}|${categoryId ?? 'all'}`

  useEffect(() => {
    let cancelled = false
    const token = epoch.begin()
    const stale = (): boolean => cancelled || !epoch.isCurrent(token)
    setLoading(true)
    setLoadingMore(false)
    setError(null)
    loadingRef.current = true
    invoke('media:list', {
      page: 0,
      pageSize: PAGE_SIZE,
      mediaSource,
      albumKey,
      keyword,
      accountUid,
      sceneCategory,
      outfit,
      minRating,
      sortBy,
      sortOrder,
      scope,
      trashOrigin,
      favoriteOnly,
      categoryId
    })
      .then((result) => {
        if (stale()) return
        setFiles(result.files)
        cursorRef.current = result.nextCursor
        hasMoreRef.current = result.hasMore
        setHasMore(result.hasMore)
        setTotal(result.total ?? null)
        setTypeCounts(result.typeCounts ?? null)
      })
      .catch((err: unknown) => {
        if (stale()) return
        setError(messageOf(err))
      })
      .finally(() => {
        if (stale()) return
        loadingRef.current = false
        setLoading(false)
      })
    return () => {
      cancelled = true
      epoch.invalidate(token)
    }
  }, [queryKey, mediaSource, albumKey, sortBy, sortOrder, scope, trashOrigin, favoriteOnly, categoryId, reloadToken])

  // 扫描入库/后台变更后自动刷新首屏（300ms 合并连续事件）
  useEffect(() => {
    if (typeof window === 'undefined' || !window.msm?.on) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const schedule = (): void => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => setReloadToken((token) => token + 1), 300)
    }
    const offUpdated = window.msm.on('media:updated', schedule)
    const offScan = window.msm.on('scanner:complete', schedule)
    return () => {
      offUpdated()
      offScan()
      if (timer) clearTimeout(timer)
    }
  }, [])

  const loadMore = useCallback(() => {
    const cursor = cursorRef.current
    if (loadingRef.current || !hasMoreRef.current || !cursor) return
    const token = epoch.current()
    const stale = (): boolean => !epoch.isCurrent(token)
    loadingRef.current = true
    setLoadingMore(true)
    invoke('media:list', {
      pageSize: PAGE_SIZE,
      mediaSource,
      albumKey,
      keyword,
      accountUid,
      sceneCategory,
      outfit,
      minRating,
      sortBy,
      sortOrder,
      scope,
      trashOrigin,
      favoriteOnly,
      categoryId,
      cursor
    })
      .then((result) => {
        if (stale()) return
        setFiles((prev) => {
          const seen = new Set(prev.map((file) => file.id))
          return [...prev, ...result.files.filter((file) => !seen.has(file.id))]
        })
        cursorRef.current = result.nextCursor
        hasMoreRef.current = result.hasMore
        setHasMore(result.hasMore)
      })
      .catch((err: unknown) => {
        if (stale()) return
        setError(messageOf(err))
      })
      .finally(() => {
        if (stale()) return
        loadingRef.current = false
        setLoadingMore(false)
      })
    // 依赖必须与 queryKey 同口径：缺项会让翻页闭包捕获旧筛选值，第二页与首屏口径不一致
  }, [
    mediaSource,
    albumKey,
    keyword,
    accountUid,
    sceneCategory,
    outfit,
    minRating,
    sortBy,
    sortOrder,
    scope,
    trashOrigin,
    favoriteOnly,
    categoryId
  ])

  const reload = useCallback(() => setReloadToken((token) => token + 1), [])

  const patchFile = useCallback((id: number, patch: Partial<MediaFileDto>) => {
    setFiles((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }, [])

  const toggleFavorite = useCallback(
    (file: MediaFileDto) => {
      const next = !file.isFavorite
      setFiles((prev) =>
        prev.map((item) => (item.id === file.id ? { ...item, isFavorite: next } : item))
      )
      invoke('media:set-favorite', { id: file.id, favorite: next }).catch((err: unknown) => {
        setFiles((prev) =>
          prev.map((item) =>
            item.id === file.id ? { ...item, isFavorite: file.isFavorite } : item
          )
        )
        setError(messageOf(err))
      })
    },
    []
  )

  return {
    files,
    total,
    typeCounts,
    hasMore,
    loading,
    loadingMore,
    error,
    loadMore,
    reload,
    toggleFavorite,
    patchFile
  }
}
