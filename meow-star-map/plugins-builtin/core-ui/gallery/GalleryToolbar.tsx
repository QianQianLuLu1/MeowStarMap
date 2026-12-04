import { useState } from 'react'
import { ALBUM_KEYS, albumLabel } from '@shared/media/album-types'
import type { CategoryDto } from '@shared/contracts/domains/categories'
import { useGalleryViews } from '@shared/plugin-ui/contexts'
import { IconFolder, IconRefresh, IconScan, IconStar } from '@shared/plugin-ui/icons'
import { ImportRootsDialog } from './ImportRootsDialog'
import { ScanDialog } from './ScanDialog'
import type { GalleryQuery } from './use-gallery-media'
import type { ScannerController } from './use-scanner'

const SOURCE_OPTIONS: { value: GalleryQuery['mediaSource']; label: string }[] = [
  { value: 'gallery', label: '图库' },
  { value: 'all', label: '全部来源' },
  { value: 'game', label: '游戏目录' },
  { value: 'launcher', label: '启动器缓存' },
  { value: 'cloud', label: '云端照片' },
  { value: 'local_screenshot', label: '本地截图' }
]

const SORT_OPTIONS: { value: string; label: string; sortBy: GalleryQuery['sortBy']; sortOrder: GalleryQuery['sortOrder'] }[] = [
  { value: 'createdAt:desc', label: '时间（新→旧）', sortBy: 'createdAt', sortOrder: 'desc' },
  { value: 'createdAt:asc', label: '时间（旧→新）', sortBy: 'createdAt', sortOrder: 'asc' },
  { value: 'modifiedAt:desc', label: '修改时间', sortBy: 'modifiedAt', sortOrder: 'desc' },
  { value: 'fileName:asc', label: '文件名', sortBy: 'fileName', sortOrder: 'asc' },
  { value: 'fileSize:desc', label: '文件大小', sortBy: 'fileSize', sortOrder: 'desc' },
  { value: 'rating:desc', label: '评分', sortBy: 'rating', sortOrder: 'desc' }
]

const selectClass =
  'h-8 rounded-md border border-[var(--border-strong)] bg-surface px-2 text-xs text-ink outline-none transition-shadow focus:shadow-[var(--focus-ring)]'

interface GalleryToolbarProps {
  query: GalleryQuery
  onChange(patch: Partial<GalleryQuery>): void
  loadedCount: number
  total: number | null
  onRefresh(): void
  scanner: ScannerController
  categories: CategoryDto[]
}

export function GalleryToolbar({
  query,
  onChange,
  loadedCount,
  total,
  onRefresh,
  scanner,
  categories
}: GalleryToolbarProps) {
  const { views, activeViewId, setActiveViewId } = useGalleryViews()
  const [rootsOpen, setRootsOpen] = useState(false)
  const [scanOpen, setScanOpen] = useState(false)
  const sortValue = `${query.sortBy}:${query.sortOrder}`
  const status = scanner.status

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <select
        aria-label="来源"
        value={query.mediaSource}
        onChange={(event) => onChange({ mediaSource: event.target.value as GalleryQuery['mediaSource'] })}
        className={selectClass}
      >
        {SOURCE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <select
        aria-label="相册"
        value={query.albumKey}
        onChange={(event) => onChange({ albumKey: event.target.value })}
        className={selectClass}
      >
        <option value="all">全部相册</option>
        {ALBUM_KEYS.map((key) => (
          <option key={key} value={key}>
            {albumLabel(key)}
          </option>
        ))}
      </select>
      <select
        aria-label="分类"
        value={query.categoryId == null ? '' : String(query.categoryId)}
        onChange={(event) =>
          onChange({ categoryId: event.target.value === '' ? null : Number(event.target.value) })
        }
        className={selectClass}
      >
        <option value="">全部分类</option>
        {categories.map((category) => (
          <option key={category.id} value={category.id}>
            {category.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        title={query.favoriteOnly ? '显示全部' : '只看收藏'}
        onClick={() => onChange({ favoriteOnly: !query.favoriteOnly })}
        className={`flex h-8 w-8 items-center justify-center rounded-md border transition-colors ${
          query.favoriteOnly
            ? 'border-favorite text-favorite'
            : 'border-[var(--border-strong)] text-ink-2 hover:bg-hover'
        }`}
      >
        <IconStar size={14} fill={query.favoriteOnly ? 'currentColor' : 'none'} />
      </button>
      <select
        aria-label="排序"
        value={sortValue}
        onChange={(event) => {
          const option = SORT_OPTIONS.find((item) => item.value === event.target.value)
          if (option) onChange({ sortBy: option.sortBy, sortOrder: option.sortOrder })
        }}
        className={selectClass}
      >
        {SORT_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>

      <span className="text-xs text-ink-3">
        {total !== null ? `共 ${total} 项` : ''}
        {loadedCount > 0 ? ` · 已加载 ${loadedCount}` : ''}
      </span>

      <div className="ml-auto flex items-center gap-2">
        {status?.status === 'running' && (
          <span className="text-xs text-ink-3">
            {status.phase === 'integrity'
              ? '完整性校验中…'
              : `扫描中 ${status.saved}/${status.found}`}
          </span>
        )}
        {!scanner.running && scanner.lastResult && (
          <span className={`text-xs ${scanner.lastResult.success ? 'text-ink-3' : 'text-danger'}`}>
            {scanner.lastResult.message}
          </span>
        )}
        <button
          type="button"
          title="导入目录"
          onClick={() => setRootsOpen(true)}
          className="flex h-8 items-center gap-1 rounded-md border border-[var(--border-strong)] px-2.5 text-xs text-ink-2 hover:bg-hover"
        >
          <IconFolder size={14} />
          导入目录
        </button>
        <button
          type="button"
          onClick={() => (scanner.running ? scanner.stop() : setScanOpen(true))}
          className="flex h-8 items-center gap-1 rounded-md bg-accent px-3 text-xs text-white transition-opacity hover:opacity-90"
        >
          <IconScan size={14} />
          {scanner.running ? '停止扫描' : '扫描'}
        </button>
        <button
          type="button"
          title="刷新列表"
          onClick={onRefresh}
          className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-strong)] text-ink-2 hover:bg-hover"
        >
          <IconRefresh size={14} />
        </button>
        {views.length > 1 && (
          <div className="flex overflow-hidden rounded-md border border-[var(--border-strong)]">
            {views.map((view) => (
              <button
                key={view.id}
                type="button"
                onClick={() => setActiveViewId(view.id)}
                className={`h-8 px-3 text-xs transition-colors ${
                  view.id === activeViewId
                    ? 'bg-accent-soft text-accent-deep'
                    : 'text-ink-2 hover:bg-hover'
                }`}
              >
                {view.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {rootsOpen && <ImportRootsDialog scanner={scanner} onClose={() => setRootsOpen(false)} />}
      {scanOpen && <ScanDialog scanner={scanner} onClose={() => setScanOpen(false)} />}
    </div>
  )
}
