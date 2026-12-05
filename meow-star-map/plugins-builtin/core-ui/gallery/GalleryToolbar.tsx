import { useState } from 'react'
import { ALBUM_KEYS, albumLabel } from '@shared/media/album-types'
import type { CategoryDto } from '@shared/contracts/domains/categories'
import { useGalleryViews } from '@shared/plugin-ui/contexts'
import type { GalleryDensity } from '@shared/plugin-sdk'
import { IconFolder, IconRefresh, IconScan, IconStar } from '@shared/plugin-ui/icons'
import { ImportRootsDialog } from './ImportRootsDialog'
import { ScanDialog } from './ScanDialog'
import type { GalleryQuery } from './use-gallery-media'
import type { GalleryFacets } from './use-gallery-facets'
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
  'h-8 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] px-3 text-xs text-ink shadow-xs outline-none transition-shadow focus:shadow-[var(--focus-ring)]'

interface GalleryToolbarProps {
  query: GalleryQuery
  onChange(patch: Partial<GalleryQuery>): void
  searchValue: string
  onSearchChange(value: string): void
  loadedCount: number
  total: number | null
  onRefresh(): void
  scanner: ScannerController
  categories: CategoryDto[]
  facets: GalleryFacets
  density: GalleryDensity
  onDensityChange(density: GalleryDensity): void
}

const DENSITY_OPTIONS: { value: GalleryDensity; label: string }[] = [
  { value: 'sm', label: '小' },
  { value: 'md', label: '中' },
  { value: 'lg', label: '大' }
]

export function GalleryToolbar({
  query,
  onChange,
  searchValue,
  onSearchChange,
  loadedCount,
  total,
  onRefresh,
  scanner,
  categories,
  facets,
  density,
  onDensityChange
}: GalleryToolbarProps) {
  const { views, activeViewId, setActiveViewId } = useGalleryViews()
  const [rootsOpen, setRootsOpen] = useState(false)
  const [scanOpen, setScanOpen] = useState(false)
  const sortValue = `${query.sortBy}:${query.sortOrder}`
  const status = scanner.status

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <input
        aria-label="搜索"
        value={searchValue}
        onChange={(event) => onSearchChange(event.target.value)}
        placeholder="搜索文件名 / 标签 / 备注"
        spellCheck={false}
        className="h-8 w-52 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] px-3 text-xs text-ink shadow-xs outline-none transition-shadow focus:shadow-[var(--focus-ring)]"
      />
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
        className={`flex h-8 w-8 items-center justify-center rounded-full border transition-colors ${
          query.favoriteOnly
            ? 'border-favorite bg-[var(--bg-tertiary)] text-favorite'
            : 'border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-ink-3 shadow-xs hover:text-ink'
        }`}
      >
        <IconStar size={14} fill={query.favoriteOnly ? 'currentColor' : 'none'} />
      </button>
      {facets.accounts.length > 0 && (
        <select
          aria-label="账号"
          value={query.accountUid}
          onChange={(event) => onChange({ accountUid: event.target.value })}
          className={selectClass}
        >
          <option value="all">全部账号</option>
          {facets.accounts.map((account) => (
            <option key={account} value={account}>
              {account}
            </option>
          ))}
        </select>
      )}
      {facets.scenes.length > 0 && (
        <select
          aria-label="场景"
          value={query.sceneCategory}
          onChange={(event) => onChange({ sceneCategory: event.target.value })}
          className={selectClass}
        >
          <option value="all">全部场景</option>
          {facets.scenes.map((scene) => (
            <option key={scene} value={scene}>
              {scene}
            </option>
          ))}
        </select>
      )}
      {facets.outfits.length > 0 && (
        <select
          aria-label="套装"
          value={query.outfit}
          onChange={(event) => onChange({ outfit: event.target.value })}
          className={selectClass}
        >
          <option value="all">全部套装</option>
          {facets.outfits.map((outfit) => (
            <option key={outfit} value={outfit}>
              {outfit}
            </option>
          ))}
        </select>
      )}
      <select
        aria-label="最低评分"
        value={String(query.minRating)}
        onChange={(event) => onChange({ minRating: Number(event.target.value) })}
        className={selectClass}
      >
        <option value="0">全部评分</option>
        {[1, 2, 3, 4, 5].map((value) => (
          <option key={value} value={value}>
            ≥ {value} 星
          </option>
        ))}
      </select>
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

      <span className="text-[11px] text-ink-3">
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
          className="flex h-8 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] px-3 text-xs text-ink-2 shadow-xs hover:text-ink"
        >
          <IconFolder size={14} />
          导入目录
        </button>
        <button
          type="button"
          onClick={() => (scanner.running ? scanner.stop() : setScanOpen(true))}
          className="flex h-8 items-center gap-1.5 rounded-full bg-ink px-4 text-xs font-medium text-white shadow-sm transition-transform hover:-translate-y-px hover:shadow-md"
        >
          <IconScan size={14} />
          {scanner.running ? '停止扫描' : '扫描'}
        </button>
        <button
          type="button"
          title="刷新列表"
          onClick={onRefresh}
          className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-ink-3 shadow-xs hover:text-ink"
        >
          <IconRefresh size={14} />
        </button>
        {views.length > 1 && (
          <div className="flex h-8 items-center rounded-full bg-[rgba(20,20,23,0.05)] p-0.5">
            {views.map((view) => (
              <button
                key={view.id}
                type="button"
                onClick={() => setActiveViewId(view.id)}
                className={`h-7 rounded-full px-3 text-xs transition-all ${
                  view.id === activeViewId
                    ? 'bg-[var(--bg-tertiary)] text-ink shadow-xs'
                    : 'text-ink-3 hover:text-ink-2'
                }`}
              >
                {view.label}
              </button>
            ))}
          </div>
        )}
        {activeViewId === 'waterfall' && (
          <div
            title="卡片大小"
            className="flex h-8 items-center rounded-full bg-[rgba(20,20,23,0.05)] p-0.5"
          >
            {DENSITY_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => onDensityChange(option.value)}
                className={`h-7 rounded-full px-2.5 text-xs transition-all ${
                  density === option.value
                    ? 'bg-[var(--bg-tertiary)] text-ink shadow-xs'
                    : 'text-ink-3 hover:text-ink-2'
                }`}
              >
                {option.label}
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
