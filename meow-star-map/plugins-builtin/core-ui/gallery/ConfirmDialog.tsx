import { useEffect, useState, type ReactNode } from 'react'
import { IconAlert } from '@shared/plugin-ui/icons'
import { DialogPortal } from './DialogPortal'

interface ConfirmDialogProps {
  title: string
  /** 正文说明「会发生什么、能不能挽回」，破坏性操作必须写清楚 */
  description: ReactNode
  confirmLabel: string
  busy?: boolean
  /** 系统回收站不可用位置（可移动盘/网络盘）的显式出路 */
  skipSystemTrashOption?: boolean
  onConfirm(skipSystemTrash: boolean): void
  onCancel(): void
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  busy = false,
  skipSystemTrashOption = false,
  onConfirm,
  onCancel
}: ConfirmDialogProps) {
  const [skipSystemTrash, setSkipSystemTrash] = useState(false)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onCancel])

  return (
    <DialogPortal>
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-6"
        role="dialog"
        aria-modal="true"
        onClick={onCancel}
      >
      <div
        className="w-full max-w-md rounded-lg border border-line bg-surface p-5 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 text-danger">
            <IconAlert size={20} />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-ink">{title}</h2>
            <div className="mt-1.5 text-xs leading-relaxed text-ink-2">{description}</div>
          </div>
        </div>
        {skipSystemTrashOption && (
          <label className="mt-4 flex items-start gap-2 rounded-md bg-hover px-3 py-2 text-xs text-ink-2">
            <input
              type="checkbox"
              checked={skipSystemTrash}
              onChange={(event) => setSkipSystemTrash(event.target.checked)}
              className="mt-0.5"
            />
            <span>
              跳过系统回收站，直接删除文件
              <span className="block text-[11px] text-ink-3">
                仅在可移动磁盘/网络盘上系统回收站必然失败时使用，此时文件不可通过系统回收站找回。
              </span>
            </span>
          </label>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-[var(--border-strong)] px-3 py-1.5 text-xs text-ink-2 hover:bg-hover"
          >
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onConfirm(skipSystemTrash)}
            className="rounded-md bg-danger px-3 py-1.5 text-xs text-white disabled:opacity-50"
          >
            {busy ? '处理中…' : confirmLabel}
          </button>
        </div>
        </div>
      </div>
    </DialogPortal>
  )
}
