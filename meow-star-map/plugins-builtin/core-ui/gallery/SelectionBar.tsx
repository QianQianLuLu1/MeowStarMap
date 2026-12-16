// @core-change: 选中数量变化时只让数字响应，保持批量操作按钮稳定。
import { useState } from 'react'
import { ImmersiveGlass } from '@shared/plugin-ui/immersive-glass'
import { IconCheck, IconClose, IconTrash } from '@shared/plugin-ui/icons'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import type { RegisteredMediaAction } from '@shared/plugin-sdk'
import { MotionSurface } from '@plugins/core-ui/motion'

interface SelectionBarProps {
  files: MediaFileDto[]
  loadedCount: number
  actions: RegisteredMediaAction[]
  onClear(): void
  onSelectAll(): void
  onTrash(): void
  onError(message: string): void
}

function appliesTo(action: RegisteredMediaAction, files: MediaFileDto[]): boolean {
  const when = action.when
  if (when?.fileTypes) {
    const allowed = when.fileTypes
    if (!files.every((file) => allowed.includes(file.fileType))) return false
  }
  const min = when?.minFiles ?? 1
  const max = when?.maxFiles ?? 1
  return files.length >= min && files.length <= max
}

export function SelectionBar({
  files,
  loadedCount,
  actions,
  onClear,
  onSelectAll,
  onTrash,
  onError
}: SelectionBarProps) {
  const [pending, setPending] = useState<string | null>(null)
  const availableActions = actions
    .filter((action) => appliesTo(action, files))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  const allSelected = loadedCount > 0 && files.length >= loadedCount

  const run = async (action: RegisteredMediaAction): Promise<void> => {
    setPending(action.id)
    try {
      await action.run(files)
      onClear()
    } catch (err) {
      console.error(`[media-action] ${action.id} failed`, err)
      onError(err instanceof Error ? err.message : String(err))
    } finally {
      setPending(null)
    }
  }

  return (
    <MotionSurface
      group="overlays"
      preset="fade"
      data-msm-inset=""
      className="pointer-events-none fixed z-50 flex justify-center px-4"
      style={{
        bottom: 44,
        left: 'calc(50vw + var(--msm-local-inset, 0px) * 0.5)',
        transform: 'translateX(-50%)',
        maxWidth: 'calc(100vw - var(--msm-local-inset, 0px) - 36px)'
      }}
    >
      <ImmersiveGlass className="pointer-events-auto flex h-12 max-w-full items-center gap-1.5 overflow-x-auto rounded-full px-2">
        <span role="status" className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--hover-bg)] px-3 text-xs tabular-nums text-ink-2">
          <IconCheck size={13} />
          已选 <span key={files.length} className="msm-count">{files.length}</span> 项
        </span>
        <button
          type="button"
          onClick={onSelectAll}
          className="h-9 whitespace-nowrap rounded-full px-3 text-xs text-ink-2 transition-colors hover:bg-[var(--hover-bg)] hover:text-ink"
        >
          {allSelected ? '取消全选' : '全选已加载'}
        </button>
        {availableActions.map((action) => (
          <button
            key={action.id}
            type="button"
            title={action.label}
            aria-busy={pending === action.id}
            disabled={pending !== null}
            onClick={() => void run(action)}
            className="h-9 whitespace-nowrap rounded-full bg-[var(--hover-bg)] px-3 text-xs text-ink transition-colors hover:bg-[var(--hover-bg-strong)]"
          >
            <span data-msm-motion="feedback" className={pending === action.id ? 'msm-loading' : ''}>
              {action.label}
            </span>
          </button>
        ))}
        <button
          type="button"
          onClick={onTrash}
          className="flex h-9 items-center gap-1 whitespace-nowrap rounded-full px-3 text-xs text-ink-2 transition-colors hover:bg-[var(--danger-bg)] hover:text-danger"
        >
          <IconTrash size={13} />
          移到回收站
        </button>
        <button
          type="button"
          onClick={onClear}
          title="退出多选"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-[var(--hover-bg)] hover:text-ink"
        >
          <IconClose size={15} />
        </button>
      </ImmersiveGlass>
    </MotionSurface>
  )
}
