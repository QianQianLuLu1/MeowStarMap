// @core-change: 记录清空时淡入状态提示，避免空白页被误认为仍在加载。
import { Feedback } from './motion'
import { useListMotion } from './motion/use-list-motion'
import { useEffect, useState } from 'react'
import { invoke } from '@shared/plugin-sdk'
import { Button } from './components/ui'
import { formatDateTime } from '@shared/media/format'

interface HistoryEntry {
  id: number
  kind: 'rename' | 'move'
  payload: Record<string, unknown>
  createdAt: string
  undone: boolean
}

const KIND_LABEL: Record<HistoryEntry['kind'], string> = {
  rename: '重命名',
  move: '移动'
}

export function HistoryPage() {
  const [items, setItems] = useState<HistoryEntry[] | null>(null)
  const list = useListMotion<HTMLDivElement>(items)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<number | null>(null)

  const load = (): void => {
    invoke('history:list', { limit: 50 })
      .then((result) => {
        setItems(result.items)
        setError(null)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  useEffect(load, [])

  const undo = async (id: number): Promise<void> => {
    setBusy(id)
    setError(null)
    try {
      await invoke('history:undo', { id })
      load()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="flex h-full flex-col gap-4 overflow-y-auto p-5">
      <header>
        <h1 className="text-lg font-semibold text-ink">操作历史</h1>
        <p className="mt-1 text-xs text-ink-2">
          记录重命名与移动；撤销会把文件与库内路径一起还原。删除操作不在此列。
        </p>
      </header>

      {error && (
        <Feedback kind="error" className="rounded-md bg-[var(--danger-bg)] px-3 py-2">{error}</Feedback>
      )}

      <div ref={list} className="relative divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
        {!items && !error && <Feedback kind="info" className="p-4">正在读取操作记录…</Feedback>}
        {items?.length === 0 && <p role="status" className="msm-empty p-4 text-xs text-ink-3">暂无操作记录。</p>}
        {items?.map((entry) => (
          <div key={entry.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-xs">
            <span
              key={String(entry.undone)}
              role={entry.undone ? 'status' : undefined}
              data-msm-motion="feedback"
              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] ${
                entry.undone ? 'msm-feedback bg-hover-strong text-ink-3' : 'bg-accent-soft text-accent-deep'
              }`}
            >
              {KIND_LABEL[entry.kind]}
              {entry.undone ? ' · 已撤销' : ''}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-ink">
                {String(entry.payload.fromName ?? '')} → {String(entry.payload.toName ?? '')}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-ink-3">
                {String(entry.payload.fromPath ?? '')}
              </p>
            </div>
            <span className="shrink-0 text-[11px] text-ink-3">
              {formatDateTime(entry.createdAt)}
            </span>
            {!entry.undone && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy === entry.id}
                onClick={() => void undo(entry.id)}
              >
                {busy === entry.id ? '撤销中…' : '撤销'}
              </Button>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
