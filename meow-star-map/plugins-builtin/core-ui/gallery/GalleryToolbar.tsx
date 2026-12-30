// @core-change: 让收藏筛选按钮和照片的星标使用一致的选中反馈。
import { useState, useTransition } from 'react'
import { ALBUM_KEYS, albumLabel } from '@shared/media/album-types'
import type { CategoryDto } from '@shared/contracts/domains/categories'
import { useGalleryViews } from '@shared/plugin-ui/contexts'
import type { GalleryDensity } from '@shared/plugin-sdk'
import { IconCheck, IconRefresh, IconScan, IconShield, IconStar } from '@shared/plugin-ui/icons'
import { MotionPresence } from '@plugins/core-ui/motion'
import { ScanDialog } from './ScanDialog'
import type { GalleryQuery } from './use-gallery-media'
import type { GalleryFacets } from './use-gallery-facets'
import type { ScannerController } from './use-scanner'
import { Select } from '../components/Select'
import { Segmented } from '../components/Segmented'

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

const floatingSelectClass =
  'h-9 rounded-full border-0 bg-[var(--hover-bg)] px-3.5 text-xs text-ink shadow-none outline-none transition-colors hover:bg-[var(--hover-bg-strong)] focus:bg-[var(--hover-bg-strong)]'

interface GalleryToolbarProps {
  query: GalleryQuery
  onChange(patch: Partial<GalleryQuery>): void
  categories: CategoryDto[]
  facets: GalleryFacets
  density: GalleryDensity
  onDensityChange(density: GalleryDensity): void
  /** 图库多选模式（批量动作入口） */
  selecting?: boolean
  onToggleSelecting?(): void
  /** 悬浮菜单已有独立布局控件，可关闭这里的布局切换 */
  showLayout?: boolean
  /** 悬浮栏使用去边框的鸿蒙胶囊控件 */
  variant?: 'default' | 'floating'
}

const DENSITY_OPTIONS: { value: GalleryDensity; label: string }[] = [
  { value: 'sm', label: '小' },
  { value: 'md', label: '中' },
  { value: 'lg', label: '大' }
]

/** 搜索/筛选/排序工具栏（顶部与悬浮菜单共用） */
export function GalleryToolbar({
  query,
  onChange,
  categories,
  facets,
  density,
  onDensityChange,
  selecting = false,
  onToggleSelecting,
  showLayout = true,
  variant = 'default'
}: GalleryToolbarProps) {
  const { views, activeViewId, setActiveViewId } = useGalleryViews()
  const [, startViewTransition] = useTransition()
  const sortValue = `${query.sortBy}:${query.sortOrder}`
  const fieldClass = variant === 'floating' ? floatingSelectClass : selectClass

  return (
    <div
      className={
        variant === 'floating'
          ? 'flex flex-nowrap items-center gap-1.5'
          : 'mb-4 flex flex-wrap items-center gap-2'
      }
    >
      <Select
        aria-label="来源"
        value={query.mediaSource}
        onChange={(event) => onChange({ mediaSource: event.target.value as GalleryQuery['mediaSource'] })}
        className={fieldClass}
      >
        {SOURCE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      <Select
        aria-label="相册"
        value={query.albumKey}
        onChange={(event) => onChange({ albumKey: event.target.value })}
        className={fieldClass}
      >
        <option value="all">全部相册</option>
        {ALBUM_KEYS.map((key) => (
          <option key={key} value={key}>
            {albumLabel(key)}
          </option>
        ))}
      </Select>
      <Select
        aria-label="分类"
        value={query.categoryId == null ? '' : String(query.categoryId)}
        onChange={(event) =>
          onChange({ categoryId: event.target.value === '' ? null : Number(event.target.value) })
        }
        className={fieldClass}
      >
        <option value="">全部分类</option>
        {categories.map((category) => (
          <option key={category.id} value={category.id}>
            {category.name}
          </option>
        ))}
      </Select>
      <button
        type="button"
        aria-pressed={query.favoriteOnly}
        data-msm-star=""
        title={query.favoriteOnly ? '显示全部' : '只看收藏'}
        onClick={() => onChange({ favoriteOnly: !query.favoriteOnly })}
        className={
          variant === 'floating'
            ? `flex h-9 w-9 items-center justify-center rounded-full transition-colors ${
                query.favoriteOnly
                  ? 'bg-accent-soft text-accent-deep'
                  : 'bg-[var(--hover-bg)] text-ink-3 hover:bg-[var(--hover-bg-strong)] hover:text-ink'
              }`
            : `flex h-8 w-8 items-center justify-center rounded-full border transition-colors ${
                query.favoriteOnly
                  ? 'border-favorite bg-[var(--bg-tertiary)] text-favorite'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-ink-3 shadow-xs hover:text-ink'
              }`
        }
      >
        <IconStar size={14} fill={query.favoriteOnly ? 'currentColor' : 'none'} />
      </button>
      {facets.accounts.length > 0 && (
        <Select
          aria-label="账号"
          value={query.accountUid}
          onChange={(event) => onChange({ accountUid: event.target.value })}
          className={fieldClass}
        >
          <option value="all">全部账号</option>
          {facets.accounts.map((account) => (
            <option key={account} value={account}>
              {account}
            </option>
          ))}
        </Select>
      )}
      {facets.outfits.length > 0 && (
        <Select
          aria-label="套装"
          value={query.outfit}
          onChange={(event) => onChange({ outfit: event.target.value })}
          className={fieldClass}
        >
          <option value="all">全部套装</option>
          {facets.outfits.map((outfit) => (
            <option key={outfit} value={outfit}>
              {outfit}
            </option>
          ))}
        </Select>
      )}
      <Select
        aria-label="最低评分"
        value={String(query.minRating)}
        onChange={(event) => onChange({ minRating: Number(event.target.value) })}
        className={fieldClass}
      >
        <option value="0">全部评分</option>
        {[1, 2, 3, 4, 5].map((value) => (
          <option key={value} value={value}>
            ≥ {value} 星
          </option>
        ))}
      </Select>
      <Select
        aria-label="排序"
        value={sortValue}
        onChange={(event) => {
          const option = SORT_OPTIONS.find((item) => item.value === event.target.value)
          if (option) onChange({ sortBy: option.sortBy, sortOrder: option.sortOrder })
        }}
        className={fieldClass}
      >
        {SORT_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>

      {onToggleSelecting && (
        <button
          type="button"
          aria-pressed={selecting}
          data-msm-select-trigger=""
          title={selecting ? '退出多选' : '多选照片'}
          onClick={onToggleSelecting}
          className={
            variant === 'floating'
              ? `flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-xs transition-colors ${
                  selecting
                    ? 'bg-accent-soft text-accent-deep'
                    : 'bg-[var(--hover-bg)] text-ink-3 hover:bg-[var(--hover-bg-strong)] hover:text-ink'
                }`
              : `flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-xs transition-colors ${
                  selecting
                    ? 'border-accent/40 bg-accent-soft text-accent-deep'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-tertiary)] text-ink-3 shadow-xs hover:text-ink'
                }`
          }
        >
          <IconCheck size={13} />
          {selecting ? '退出多选' : '多选'}
        </button>
      )}

      {showLayout && (
        <div className="flex items-center gap-2">
          {views.length > 1 && (
            <Segmented
              ariaLabel="图库视图"
              value={activeViewId ?? ''}
              onChange={(id) => startViewTransition(() => setActiveViewId(id))}
              items={views.map((view) => ({ value: view.id, label: view.label }))}
            />
          )}
          {activeViewId === 'waterfall' && (
            <Segmented
              ariaLabel="卡片大小"
              value={density}
              onChange={onDensityChange}
              items={DENSITY_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
            />
          )}
        </div>
      )}
    </div>
  )
}

interface GalleryViewControlsProps {
  scanner: ScannerController
  refreshing: boolean
  onRefresh(): void
  density: GalleryDensity
  onDensityChange(density: GalleryDensity): void
  /** 已安装的相册查重入口；从详情页操作栏收进悬浮工具条 */
  dedupe?: { label: string; onOpen(): void }
}

/** 扫描/刷新/视图/大小的控件内容（状态栏行与悬浮胶囊共用） */
export function GalleryViewCapsule({
  scanner,
  onRefresh,
  refreshing,
  density,
  onDensityChange,
  dedupe
}: GalleryViewControlsProps) {
  const { views, activeViewId, setActiveViewId } = useGalleryViews()
  const [, startViewTransition] = useTransition()
  const [scanOpen, setScanOpen] = useState(false)

  return (
    <>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => (scanner.running ? scanner.stop() : setScanOpen(true))}
          className="flex h-9 items-center gap-1.5 rounded-full bg-[var(--hover-bg)] px-3.5 text-xs text-ink transition-colors hover:bg-[var(--hover-bg-strong)]"
        >
          <IconScan size={14} />
          {scanner.running ? '停止扫描' : '扫描'}
        </button>
        <button
          type="button"
          title={refreshing ? '正在刷新…' : '刷新列表'}
          aria-busy={refreshing}
          onClick={onRefresh}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--hover-bg)] text-ink transition-colors hover:bg-[var(--hover-bg-strong)]"
        >
          <IconRefresh
            size={14}
            data-msm-motion="feedback"
            className={refreshing ? 'text-accent-deep [html[data-motion-feedback=full]_&]:animate-spin' : ''}
          />
        </button>
        {dedupe && (
          <button
            type="button"
            title={dedupe.label}
            onClick={dedupe.onOpen}
            className="flex h-9 items-center gap-1.5 rounded-full bg-[var(--hover-bg)] px-3.5 text-xs text-ink transition-colors hover:bg-[var(--hover-bg-strong)]"
          >
            <IconShield size={14} />
            {dedupe.label}
          </button>
        )}
        {views.length > 1 &&
          views.map((view) => (
            <button
              key={view.id}
              aria-pressed={view.id === activeViewId}
              type="button"
              onClick={() => startViewTransition(() => setActiveViewId(view.id))}
              className={`h-9 rounded-full px-3.5 text-xs transition-colors ${
                view.id === activeViewId
                  ? 'bg-[var(--hover-bg-strong)] text-ink'
                  : 'bg-[var(--hover-bg)] text-ink'
              }`}
            >
              {view.label}
            </button>
          ))}
        {activeViewId === 'waterfall' &&
          DENSITY_OPTIONS.map((option) => (
            <button
              key={option.value}
              aria-pressed={density === option.value}
              type="button"
              title="卡片大小"
              onClick={() => onDensityChange(option.value)}
              className={`h-9 rounded-full px-3.5 text-xs transition-colors ${
                density === option.value
                  ? 'bg-[var(--hover-bg-strong)] text-ink'
                  : 'bg-[var(--hover-bg)] text-ink'
              }`}
            >
              {option.label}
            </button>
          ))}
      </div>
      <MotionPresence>
        {scanOpen && <ScanDialog scanner={scanner} onClose={() => setScanOpen(false)} />}
      </MotionPresence>
    </>
  )
}
