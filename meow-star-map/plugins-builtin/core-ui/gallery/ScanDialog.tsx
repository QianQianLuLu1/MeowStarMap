import { useEffect, useState } from 'react'
import { invoke } from '@shared/plugin-sdk'
import { IconClose, IconScan } from '@shared/plugin-ui/icons'
import { ImportRootsDialog } from './ImportRootsDialog'
import type { ScannerController } from './use-scanner'

interface ScanCandidate {
  path: string
  source: 'custom' | 'registry' | 'manual'
  exists: boolean
}

const SOURCE_LABELS: Record<ScanCandidate['source'], string> = {
  registry: '自动发现',
  custom: '指定目录',
  manual: '手动'
}

interface ScanDialogProps {
  scanner: ScannerController
  onClose(): void
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function ScanDialog({ scanner, onClose }: ScanDialogProps) {
  const [candidates, setCandidates] = useState<ScanCandidate[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [managing, setManaging] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const [defaultIncremental, setDefaultIncremental] = useState(true)

  useEffect(() => {
    let cancelled = false
    invoke('settings:get', undefined)
      .then((value) => {
        if (!cancelled) setDefaultIncremental(value.incrementalScan)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    invoke('scanner:detect-roots', {})
      .then((result) => {
        if (cancelled) return
        setCandidates(result.roots)
        setSelected(new Set(result.recommended))
        setError(null)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(messageOf(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [reloadToken])

  const existing = candidates.filter((candidate) => candidate.exists)
  const selectedRoots = existing
    .map((candidate) => candidate.path)
    .filter((rootPath) => selected.has(rootPath))

  const toggle = (candidate: ScanCandidate): void => {
    if (!candidate.exists) return
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(candidate.path)) next.delete(candidate.path)
      else next.add(candidate.path)
      return next
    })
  }

  const startScan = (incremental: boolean): void => {
    if (selectedRoots.length === 0) return
    scanner.start({ roots: selectedRoots, incremental })
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-lg border border-line bg-surface p-5 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-sm font-semibold text-ink">扫描图库</h2>
            <p className="mt-0.5 text-[11px] text-ink-3">
              选择要扫描的目录。增量扫描只处理新增与有改动的文件；全量重扫会重新比对所有文件（不清空已有记录）。
            </p>
          </div>
          <button
            type="button"
            title="关闭"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded text-ink-2 hover:bg-hover"
          >
            <IconClose size={16} />
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-md border border-danger/40 bg-[var(--danger-bg)] px-3 py-2 text-xs text-danger">
            {error}
          </div>
        )}

        <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <p className="text-xs text-ink-3">正在查找可扫描目录…</p>
          ) : candidates.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-xs text-ink-3">
              <IconScan size={28} />
              <p>未发现可扫描目录</p>
              <p>可以手动指定游戏目录或照片目录，登记后会自动扫描。</p>
            </div>
          ) : (
            <ul className="space-y-1.5">
              {candidates.map((candidate) => (
                <li
                  key={candidate.path}
                  className="flex items-center gap-2 rounded-md border border-line px-3 py-2"
                >
                  <input
                    type="checkbox"
                    disabled={!candidate.exists}
                    checked={candidate.exists && selected.has(candidate.path)}
                    onChange={() => toggle(candidate)}
                  />
                  <span
                    className={`min-w-0 flex-1 break-all text-xs ${
                      candidate.exists ? 'text-ink-2' : 'text-ink-3 line-through'
                    }`}
                  >
                    {candidate.path}
                  </span>
                  <span className="shrink-0 text-[11px] text-ink-3">
                    {candidate.exists ? SOURCE_LABELS[candidate.source] : '不存在'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <button
            type="button"
            disabled={loading || selectedRoots.length === 0 || scanner.running}
            onClick={() => startScan(defaultIncremental)}
            className="flex h-8 items-center gap-1 rounded-md bg-accent px-3 text-xs text-white disabled:opacity-40"
          >
            <IconScan size={14} />
            {defaultIncremental ? '增量扫描' : '全量重扫'}（{selectedRoots.length}）
          </button>
          <button
            type="button"
            disabled={loading || selectedRoots.length === 0 || scanner.running}
            onClick={() => startScan(!defaultIncremental)}
            className="h-8 rounded-md border border-[var(--border-strong)] px-3 text-xs text-ink-2 hover:bg-hover disabled:opacity-40"
          >
            {defaultIncremental ? '全量重扫' : '增量扫描'}
          </button>
          <button
            type="button"
            onClick={() => setManaging(true)}
            className="h-8 rounded-md border border-[var(--border-strong)] px-3 text-xs text-ink-2 hover:bg-hover"
          >
            管理导入目录
          </button>
          {scanner.running && <span className="text-xs text-ink-3">扫描进行中，结束或停止后可再次发起</span>}
        </div>
      </div>

      {managing && (
        <ImportRootsDialog
          scanner={scanner}
          onClose={() => {
            setManaging(false)
            setReloadToken((token) => token + 1)
          }}
        />
      )}
    </div>
  )
}
