// @core-change: 系统要求减少透明效果时同步关闭确认层的背景模糊。
import { useLayoutEffect, useState, type ReactNode } from 'react'
import { useIsPresent } from 'motion/react'
import { IconAlert } from '@shared/plugin-ui/icons'
import { Checkbox } from '../components/ui'
import { MotionSurface } from '../motion'
import { DialogLayer, DialogPortal } from './DialogPortal'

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
  const present = useIsPresent()
  const [skipSystemTrash, setSkipSystemTrash] = useState(false)

  // 退场未结束就重新打开时，不能沿用上一次的永久删除选择。
  useLayoutEffect(() => {
    if (present) setSkipSystemTrash(false)
  }, [present])

  return (
    <DialogPortal>
      <DialogLayer
        className="msm-confirm-layer fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-6 backdrop-blur-[2px]"
        aria-label={title}
        aria-busy={busy}
        onDismiss={onCancel}
        onClick={onCancel}
      >
        <MotionSurface
          group="overlays"
          preset="panel"
          className="w-full max-w-md rounded-[28px] border border-line bg-surface p-6 shadow-2xl"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex items-start gap-3">
            <span className="mt-0.5 text-danger">
              <IconAlert size={20} />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-ink">{title}</h2>
              <div className="mt-1.5 text-xs leading-relaxed text-ink-2">{description}</div>
            </div>
          </div>
          {skipSystemTrashOption && (
            <div
              className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-2xl bg-hover px-3.5 py-3 text-xs text-ink-2"
              onClick={() => setSkipSystemTrash((value) => !value)}
            >
              <Checkbox
                checked={skipSystemTrash}
                onChange={setSkipSystemTrash}
                className="mt-0.5"
                aria-label="跳过系统回收站"
              />
              <span>
                跳过系统回收站，直接删除文件
                <span className="block text-[11px] text-ink-3">
                  仅在可移动磁盘/网络盘上系统回收站必然失败时使用，此时文件不可通过系统回收站找回。
                </span>
              </span>
            </div>
          )}
          <div className="mt-6 flex justify-end gap-2">
            <button
              type="button"
              data-dialog-initial
              onClick={onCancel}
              className="h-9 rounded-full border border-[var(--border-strong)] px-4 text-xs text-ink-2 transition-colors hover:bg-hover"
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onConfirm(skipSystemTrash)}
              className="h-9 rounded-full bg-danger px-4 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {busy ? '处理中…' : confirmLabel}
            </button>
          </div>
        </MotionSurface>
      </DialogLayer>
    </DialogPortal>
  )
}
