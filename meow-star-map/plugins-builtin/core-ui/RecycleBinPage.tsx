// @core-change: 回收站使用独立的网格定位详情动画，避免匹配到画廊中的同名项目。
import { useBriefNotice, Feedback, MotionPresence } from './motion'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import { formatDateTime } from '@shared/media/format'
import { useShellStatus } from '@shared/plugin-ui/contexts'
import { IconRefresh, IconTrash, IconUndo } from '@shared/plugin-ui/icons'
import { Button } from './components/ui'
import { Segmented } from './components/Segmented'
import { ConfirmDialog } from './gallery/ConfirmDialog'
import { DetailOverlay } from './gallery/DetailOverlay'
import { MediaCard } from './gallery/MediaCard'
import { VirtualGrid } from './gallery/VirtualGrid'
import { useGalleryMedia } from './gallery/use-gallery-media'
import { describePermanentDelete, useMediaActions } from './gallery/use-media-actions'

/** 回收站分区：用户主动删除 / 移除导入源触发的整批软删 */
type TrashSection = 'user' | 'root'

const SECTIONS: TrashSection[] = ['user', 'root']
const SECTION_LABELS: Record<TrashSection, string> = {
  user: '我删除的',
  root: '因移除导入源而隐藏'
}

function selectedIdsOf(files: MediaFileDto[], selected: Set<number>): number[] {
  return files.filter((file) => selected.has(file.id)).map((file) => file.id)
}

export function RecycleBinPage() {
  const gridRef = useRef<HTMLDivElement>(null)
  const [section, setSection] = useState<TrashSection>('user')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [detailId, setDetailId] = useState<number | null>(null)
  const [pendingConfirm, setPendingConfirm] = useState<'selection' | 'empty' | null>(null)
  const media = useGalleryMedia({
    mediaSource: 'all',
    albumKey: 'all',
    keyword: '',
    accountUid: 'all',
    sceneCategory: 'all',
    outfit: 'all',
    minRating: 0,
    sortBy: 'deletedAt',
    sortOrder: 'desc',
    scope: 'trash',
    trashOrigin: section
  })
  const actions = useMediaActions()
  // @core-change: 刷新保留当前网格。变更分区后立即隔离旧记录，等待新分区数据再开放操作。
  const currentSection = media.files[0]?.deleteOrigin === 'root' ? 'root' : 'user'
  const matchesSection = !media.files.length || currentSection === section
  const hasRows = matchesSection && media.files.length > 0
  const unavailable = media.loading || !matchesSection
  const [restored, announceRestore] = useBriefNotice()

  useEffect(() => {
    setSelected(new Set())
  }, [section])

  const detailIndex = detailId === null ? -1 : media.files.findIndex((file) => file.id === detailId)
  const detailFile = detailIndex >= 0 ? media.files[detailIndex] : undefined

  useEffect(() => {
    if (detailId !== null && detailIndex < 0) setDetailId(null)
  }, [detailId, detailIndex])

  const selectionIds = useMemo(() => selectedIdsOf(media.files, selected), [media.files, selected])

  useShellStatus(
    useMemo(() => {
      const left = media.loading
        ? '加载中…'
        : media.total !== null
          ? `${SECTION_LABELS[section]} · 共 ${media.total} 项`
          : `已加载 ${media.files.length} 项`
      const right = actions.busy
        ? '处理中…'
        : restored ?? (selectionIds.length > 0
          ? `已选 ${selectionIds.length} 项`
          : (media.error ?? actions.error ?? ''))
      return { left, right }
    }, [media.loading, media.total, media.files.length, media.error, section, actions.busy, actions.error, restored, selectionIds.length])
  )

  const toggleSelect = (file: MediaFileDto): void => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(file.id)) next.delete(file.id)
      else next.add(file.id)
      return next
    })
  }

  const handleRestore = async (): Promise<void> => {
    const count = await actions.restore(selectionIds)
    if (count > 0) announceRestore(`已恢复 ${count} 项`)
    setSelected(new Set())
  }

  const handleConfirm = async (skipSystemTrash: boolean): Promise<void> => {
    if (pendingConfirm === 'selection') {
      await actions.permanentDelete(selectionIds, { skipSystemTrash })
    } else if (pendingConfirm === 'empty') {
      await actions.emptyTrash({ skipSystemTrash })
    }
    setPendingConfirm(null)
    setSelected(new Set())
  }

  const notice = actions.lastResult
    ? describePermanentDelete(actions.lastResult, { skipSystemTrash: actions.lastSkipSystemTrash })
    : null

  return (
    <section className="flex h-full flex-col p-5">
      <div className="flex flex-wrap items-center gap-2 pb-3">
        <Segmented<TrashSection>
          ariaLabel="回收站分区"
          value={section}
          onChange={setSection}
          items={SECTIONS.map((item) => ({
            value: item,
            label:
              !media.loading && item === section && media.total !== null
                ? `${SECTION_LABELS[item]}（${media.total}）`
                : SECTION_LABELS[item]
          }))}
        />
        <Button
          variant="outline"
          disabled={unavailable || selectionIds.length === 0 || actions.busy}
          onClick={() => void handleRestore()}
        >
          <IconUndo size={14} />
          恢复
        </Button>
        <Button
          variant="outline"
          disabled={unavailable || selectionIds.length === 0 || actions.busy}
          onClick={() => setPendingConfirm('selection')}
          className="hover:text-danger"
        >
          <IconTrash size={14} />
          彻底删除
        </Button>
        {section === 'user' && (
          <Button
            variant="outline"
            disabled={unavailable || media.total === 0 || actions.busy}
            onClick={() => setPendingConfirm('empty')}
            className="hover:text-danger"
          >
            清空回收站
          </Button>
        )}
        <Button
          variant="ghost"
          disabled={unavailable || selectionIds.length === 0}
          onClick={() => setSelected(new Set(media.files.map((file) => file.id)))}
        >
          全选本页
        </Button>
        <Button
          variant="ghost"
          square
          title="刷新"
          aria-busy={media.loading}
          aria-disabled={media.loading}
          onClick={media.loading ? undefined : media.reload}
          className="ml-auto"
        >
          <IconRefresh size={16} data-msm-motion="feedback"
            className={media.loading ? 'text-accent-deep [html[data-motion-feedback=full]_&]:animate-spin' : ''} />
        </Button>
      </div>

      {(media.error ?? actions.error) && (
        <Feedback kind="error" className="mb-2 rounded-md bg-[var(--danger-bg)] px-3 py-2">{media.error ?? actions.error}</Feedback>
      )}
      {notice && !actions.busy && (
        <div className="mb-2 flex items-start justify-between gap-3 rounded-md border border-line bg-hover px-3 py-2 text-xs text-ink-2">
          <Feedback kind="info">{notice}</Feedback>
          <button
            type="button"
            onClick={actions.clearResult}
            className="shrink-0 text-ink-3 hover:text-ink"
          >
            知道了
          </button>
        </div>
      )}

      <div ref={gridRef} aria-busy={media.loading} inert={media.loading && hasRows} className="min-h-0 flex-1">
        {!hasRows && unavailable && !media.error ? (
          <div role="status" aria-label="正在读取回收站" data-msm-motion="feedback" className="msm-skeleton grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-3">
            {Array.from({ length: 8 }, (_, index) => (
              <div key={index} className="aspect-square rounded-md bg-hover-strong" />
            ))}
          </div>
        ) : !matchesSection ? null : media.files.length === 0 ? (
          <div role="status" className="msm-empty flex h-full flex-col items-center justify-center gap-2 text-ink-3">
            <IconTrash size={36} />
            <p className="text-sm">
              {section === 'user' ? '回收站是空的' : '没有因移除导入源而隐藏的媒体'}
            </p>
            {section === 'root' && (
              <p className="text-xs">移除导入源并清空记录时，这批媒体会被整批隐藏在这里</p>
            )}
          </div>
        ) : (
          <VirtualGrid
            items={media.files}
            onNearEnd={media.loadMore}
            renderItem={(file, size) => (
              <MediaCard
                file={file}
                size={size}
                selectable
                selected={selected.has(file.id)}
                caption={`删除于 ${formatDateTime(file.deletedAt ?? '')}`}
                onOpen={() => setDetailId(file.id)}
                onToggleSelect={() => toggleSelect(file)}
              />
            )}
          />
        )}
        {media.loadingMore && <div role="status" data-msm-motion="feedback" className="msm-loading py-2 text-center text-xs text-ink-3">加载更多…</div>}
      </div>

      <MotionPresence>
        {pendingConfirm && (
          <ConfirmDialog
            title={pendingConfirm === 'empty' ? '清空回收站' : `彻底删除 ${selectionIds.length} 项`}
            confirmLabel="确认彻底删除"
            busy={actions.busy}
            skipSystemTrashOption
            description={
              <>
                <p>
                  文件将先移至
                  <strong className="text-ink">系统回收站</strong>
                  （可在 Windows 回收站还原），随后删除其数据库记录。同图的衍生副本（原生小图、
                  <code className="text-[11px]">X6Game\ScreenShot</code> 同名截图）会一并移入系统回收站；
                  已单独留在回收站的副本不会被连带删除。
                </p>
                {pendingConfirm === 'empty' && (
                  <p className="mt-1.5 text-ink-3">
                    「因移除导入源而隐藏」的条目不在清空范围内，需要逐个确认才会删除文件。
                  </p>
                )}
              </>
            }
            onConfirm={(skipSystemTrash) => void handleConfirm(skipSystemTrash)}
            onCancel={() => setPendingConfirm(null)}
          />
        )}
      </MotionPresence>

      <MotionPresence>
        {detailFile && (
          <DetailOverlay
            file={detailFile}
            gallery={gridRef}
            hasPrev={detailIndex > 0}
            hasNext={detailIndex < media.files.length - 1}
            onPrev={() => {
              const prev = media.files[detailIndex - 1]
              if (prev) setDetailId(prev.id)
            }}
            onNext={() => {
              const next = media.files[detailIndex + 1]
              if (next) setDetailId(next.id)
            }}
            onClose={() => setDetailId(null)}
            onPatch={(patch) => media.patchFile(detailFile.id, patch)}
          />
        )}
      </MotionPresence>
    </section>
  )
}
