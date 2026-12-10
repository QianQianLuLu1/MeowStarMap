import { ImmersiveGlass } from '@shared/plugin-ui/immersive-glass'
import { IconCheck, IconClose, IconTrash } from '@shared/plugin-ui/icons'
import type { MediaFileDto } from '@shared/contracts/domains/media'
import type { RegisteredMediaAction } from '@shared/plugin-sdk'

interface SelectionBarProps {
  files: MediaFileDto[]
  loadedCount: number
  actions: RegisteredMediaAction[]
  onClear(): void
  onSelectAll(): void
  onTrash(): void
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
  onTrash
}: SelectionBarProps) {
  const availableActions = actions
    .filter((action) => appliesTo(action, files))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  const allSelected = loadedCount > 0 && files.length >= loadedCount

  const run = (action: RegisteredMediaAction): void => {
    void Promise.resolve(action.run(files))
      .then(() => onClear())
      .catch((err: unknown) => {
        console.error(`[media-action] ${action.id} failed`, err)
      })
  }

  return (
    <div
      className="pointer-events-none fixed z-50 flex justify-center px-4"
      style={{
        bottom: 44,
        left: 'calc(50vw + var(--shell-inset-left, 0px) * 0.5)',
        transform: 'translateX(-50%)',
        maxWidth: 'calc(100vw - var(--shell-inset-left, 0px) - 36px)'
      }}
    >
      <ImmersiveGlass className="pointer-events-auto flex h-12 max-w-full items-center gap-1.5 overflow-x-auto rounded-full px-2">
        <span className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--hover-bg)] px-3 text-xs text-ink-2">
          <IconCheck size={13} />
          已选 {files.length} 项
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
            onClick={() => run(action)}
            className="h-9 whitespace-nowrap rounded-full bg-[var(--hover-bg)] px-3 text-xs text-ink transition-colors hover:bg-[var(--hover-bg-strong)]"
          >
            {action.label}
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
    </div>
  )
}
