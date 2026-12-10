import { useEffect, useState } from 'react'
import { Workbench } from './workbench'
import { ensureStyle, type MediaFile, type PluginContext } from './shared'

declare const MSM_HOST: {
  sdk: {
    photoUrl(filePath: string): string
    thumbnailUrl(filePath: string, quality?: 'low' | 'standard' | 'high'): string
  }
}

interface PickerFile extends MediaFile {
  thumbnailPath?: string | null
}

const STYLE_ID = 'msm-photostudio-style'
const STYLES = `
.ps-root{position:relative;display:flex;height:100%;min-height:0;flex-direction:column;color:var(--text-primary)}
.ps-head{display:flex;align-items:center;gap:8px;padding:12px 18px 0;border-bottom:1px solid var(--divider)}
.ps-tab{height:34px;padding:0 16px;border:1px solid transparent;border-bottom:none;border-radius:10px 10px 0 0;background:transparent;color:var(--text-secondary);font:inherit;font-size:12px;font-weight:600;cursor:pointer;transition:background-color .15s,color .15s}
.ps-tab:hover{background:var(--hover-bg);color:var(--text-primary)}
.ps-tab.on{background:var(--bg-secondary);color:var(--text-primary);border-color:var(--divider)}
.ps-head-spacer{flex:1}
.ps-action{height:30px;padding:0 12px;border:1px solid var(--divider);border-radius:var(--radius-sm);background:var(--bg-secondary);color:var(--text-primary);font:inherit;font-size:12px;cursor:pointer}
.ps-action:hover{background:var(--hover-bg)}
.ps-action.primary{background:var(--accent);border-color:transparent;color:#fff;font-weight:600}
.ps-action.primary:hover{opacity:.9}
.ps-close{height:30px;padding:0 12px;border:1px solid var(--divider);border-radius:var(--radius-sm);background:transparent;color:var(--text-secondary);font:inherit;font-size:12px;cursor:pointer}
.ps-close:hover{background:var(--hover-bg);color:var(--text-primary)}
.ps-body{flex:1;min-height:0;overflow:hidden}
.ps-picker{position:fixed;inset:0;z-index:90;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.55)}
.ps-picker-card{display:flex;flex-direction:column;width:min(960px,94vw);max-height:86vh;background:var(--bg-primary);border:1px solid var(--divider);border-radius:14px;overflow:hidden;box-shadow:0 24px 64px rgba(0,0,0,.35)}
.ps-picker-head{display:flex;align-items:center;gap:10px;padding:12px 18px;border-bottom:1px solid var(--divider);font-size:13px;font-weight:600;color:var(--text-primary)}
.ps-picker-count{font-size:11px;font-weight:400;color:var(--text-secondary)}
.ps-picker-grid{flex:1;min-height:0;overflow-y:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(118px,1fr));gap:8px;padding:14px 18px;align-content:start}
.ps-thumb{position:relative;padding:0;border:2px solid transparent;border-radius:10px;overflow:hidden;background:var(--bg-secondary);cursor:pointer;aspect-ratio:1}
.ps-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.ps-thumb video{width:100%;height:100%;object-fit:cover;display:block}
.ps-thumb.on{border-color:var(--accent)}
.ps-thumb.added{opacity:.45;cursor:default}
.ps-thumb-badge{position:absolute;right:6px;bottom:6px;padding:1px 6px;border-radius:999px;background:rgba(0,0,0,.55);color:#fff;font-size:10px}
.ps-picker-foot{display:flex;align-items:center;gap:8px;padding:12px 18px;border-top:1px solid var(--divider)}
.ps-picker-foot button{height:32px;padding:0 16px;border-radius:var(--radius-sm);border:1px solid var(--divider);background:transparent;color:var(--text-primary);font:inherit;font-size:12px;cursor:pointer}
.ps-picker-foot button.primary{background:var(--accent);border-color:transparent;color:#fff;font-weight:600}
.ps-picker-foot button:disabled{opacity:.5;cursor:default}
.ps-picker-spacer{flex:1}
.ps-picker-error{padding:0 18px;color:var(--danger);font-size:11px}
`

function MediaPicker({
  ctx,
  mode,
  existingIds,
  onClose,
  onConfirm
}: {
  ctx: PluginContext
  mode: 'add' | 'replace'
  existingIds: Set<number>
  onClose: () => void
  onConfirm: (files: PickerFile[]) => void
}) {
  const [items, setItems] = useState<PickerFile[]>([])
  const [page, setPage] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<Set<number>>(new Set())

  const load = async (nextPage: number): Promise<void> => {
    setLoading(true)
    setError('')
    try {
      const result = (await ctx.invoke('media:list', {
        page: nextPage,
        pageSize: 60,
        scope: 'all',
        mediaSource: 'gallery',
        sortBy: 'createdAt',
        sortOrder: 'desc'
      })) as { files: PickerFile[]; hasMore: boolean }
      setItems((prev) => {
        const merged = nextPage === 0 ? [] : [...prev]
        for (const file of result.files) {
          if (!merged.some((item) => item.id === file.id)) merged.push(file)
        }
        return merged
      })
      setPage(nextPage)
      setHasMore(result.hasMore)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load(0)
  }, [])

  const toggle = (id: number): void => {
    setSelected((prev) => {
      if (mode === 'replace') return prev.has(id) ? new Set() : new Set([id])
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const picked = items.filter((item) => selected.has(item.id))

  return (
    <div
      className="ps-picker"
      onClick={onClose}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && selected.size > 0) {
          event.preventDefault()
          onConfirm(picked)
        } else if (event.key === 'Escape') {
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="ps-picker-card" onClick={(event) => event.stopPropagation()}>
        <div className="ps-picker-head">
          {mode === 'replace' ? '替换图片/视频' : '选择图片/视频'}
          <span className="ps-picker-count">已选 {selected.size} 张</span>
          <span className="ps-picker-spacer" />
          <button type="button" className="ps-close" onClick={onClose}>
            取消
          </button>
        </div>
        <div className="ps-picker-grid">
          {items.map((file) => {
            const added = existingIds.has(file.id)
            const on = selected.has(file.id)
            return (
              <button
                key={file.id}
                type="button"
                className={`ps-thumb${on ? ' on' : ''}${added ? ' added' : ''}`}
                disabled={added}
                title={file.fileName}
                onClick={() => toggle(file.id)}
              >
                {file.fileType === 'video' ? (
                  <video
                    muted
                    playsInline
                    preload="metadata"
                    src={MSM_HOST.sdk.photoUrl(file.filePath)}
                    onLoadedMetadata={(event) => {
                      event.currentTarget.currentTime = 0.1
                    }}
                  />
                ) : (
                  <img
                    loading="lazy"
                    alt=""
                    src={MSM_HOST.sdk.thumbnailUrl(file.thumbnailPath ?? file.filePath, 'standard')}
                  />
                )}
                {added && <span className="ps-thumb-badge">已添加</span>}
              </button>
            )
          })}
        </div>
        {error && <p className="ps-picker-error">{error}</p>}
        <div className="ps-picker-foot">
          {hasMore && (
            <button type="button" disabled={loading} onClick={() => void load(page + 1)}>
              {loading ? '加载中…' : '加载更多'}
            </button>
          )}
          <span className="ps-picker-spacer" />
          <button
            type="button"
            className="primary"
            disabled={selected.size === 0}
            onClick={() => onConfirm(picked)}
          >
            {mode === 'replace'
              ? '替换'
              : `添加${selected.size > 0 ? ` ${selected.size} 张` : ''}`}
          </button>
        </div>
      </div>
    </div>
  )
}

export function StudioPanel({
  ctx,
  files
}: {
  ctx: PluginContext
  files: MediaFile[]
}) {
  const [items, setItems] = useState<MediaFile[]>(files)
  const [picker, setPicker] = useState<{ mode: 'add' } | { mode: 'replace'; id: number } | null>(null)

  useEffect(() => {
    ensureStyle(STYLE_ID, STYLES)
  }, [])

  const handleConfirm = (incoming: PickerFile[]): void => {
    if (!picker) return
    if (picker.mode === 'add') {
      setItems((prev) => {
        const merged = [...prev]
        for (const file of incoming) {
          if (!merged.some((item) => item.id === file.id)) merged.push(file)
        }
        return merged
      })
    } else {
      const target = incoming[0]
      if (target) {
        setItems((prev) => prev.map((item) => (item.id === picker.id ? target : item)))
      }
    }
    setPicker(null)
  }

  return (
    <div className="ps-root">
      <div className="ps-body">
        <Workbench
          ctx={ctx}
          files={items}
          onAddImage={() => setPicker({ mode: 'add' })}
          onReplaceImage={(id) => setPicker({ mode: 'replace', id })}
          onChange={setItems}
        />
      </div>
      {picker && (
        <MediaPicker
          ctx={ctx}
          mode={picker.mode}
          existingIds={new Set(items.map((item) => item.id))}
          onClose={() => setPicker(null)}
          onConfirm={handleConfirm}
        />
      )}
    </div>
  )
}
