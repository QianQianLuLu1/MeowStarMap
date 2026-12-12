import { useEffect, useMemo, useState, type ComponentType } from 'react'

interface MediaFile {
  id: number
  fileType: 'image' | 'video'
  createdAt: string
  isFavorite: boolean
  sceneCategory: string | null
  outfit: string
  albumKey: string
}

interface PluginContext {
  invoke(channel: string, input?: unknown): Promise<unknown>
  registerPage(page: {
    id: string
    title: string
    component: ComponentType<Record<string, unknown>>
    menu?: { parent?: string; label?: string; icon?: string; order?: number; hidden?: boolean }
  }): void
}

const STYLE_ID = 'msm-nikki-report-style'
const STYLES = `
.nkr-page{display:flex;height:100%;flex-direction:column;overflow:hidden;color:var(--text-primary)}
.nkr-head{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px;padding:16px 20px 12px;border-bottom:1px solid var(--divider)}
.nkr-title{margin:0;font-size:18px;font-weight:600}
.nkr-sub{margin:4px 0 0;font-size:12px;color:var(--text-secondary)}
.nkr-controls{display:flex;align-items:center;gap:8px}
.nkr-years{display:flex;gap:6px}
.nkr-months{display:flex;gap:6px;padding:10px 20px;overflow-x:auto;border-bottom:1px solid var(--divider);flex-wrap:wrap}
.nkr-month{height:28px;padding:0 12px;border:1px solid var(--divider);border-radius:999px;background:transparent;color:var(--text-secondary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.nkr-month:hover{background:var(--hover-bg)}
.nkr-month.on{border-color:transparent;background:var(--accent);color:#fff}
.nkr-body{flex:1;overflow-y:auto;padding:18px 20px 28px;display:flex;flex-direction:column;gap:16px}
.nkr-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.nkr-card{padding:14px 16px;border:1px solid var(--divider);border-radius:var(--radius-md);background:var(--bg-secondary)}
.nkr-card-label{font-size:11px;color:var(--text-tertiary)}
.nkr-card-value{margin-top:6px;font-size:24px;font-weight:700;font-variant-numeric:tabular-nums}
.nkr-card-delta{margin-top:4px;font-size:11px;color:var(--text-secondary)}
.nkr-up{color:var(--success-deep)}
.nkr-down{color:var(--danger)}
.nkr-section{padding:16px;border:1px solid var(--divider);border-radius:var(--radius-md);background:var(--bg-secondary)}
.nkr-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:12px}
.nkr-section-title{margin:0;font-size:13px;font-weight:600}
.nkr-section-hint{font-size:11px;color:var(--text-tertiary)}
.nkr-bars{display:flex;align-items:flex-end;gap:6px;height:160px}
.nkr-bar-col{flex:1;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:4px;min-width:0}
.nkr-bar-track{width:100%;height:108px;display:flex;align-items:flex-end;justify-content:center}
.nkr-bar{width:100%;max-width:36px;border-radius:6px 6px 2px 2px;background:var(--accent-soft);position:relative;transition:height .25s}
.nkr-bar.on{background:var(--accent)}
.nkr-bar-value{font-size:10px;color:var(--text-tertiary);font-variant-numeric:tabular-nums}
.nkr-bar-label{font-size:10px;color:var(--text-tertiary);white-space:nowrap}
.nkr-ranks{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px}
.nkr-rank{display:flex;flex-direction:column;gap:8px}
.nkr-rank-title{font-size:12px;font-weight:600}
.nkr-rank-row{display:flex;flex-direction:column;gap:4px}
.nkr-rank-top{display:flex;justify-content:space-between;gap:8px;font-size:11px;color:var(--text-secondary)}
.nkr-rank-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nkr-rank-count{font-variant-numeric:tabular-nums;color:var(--text-tertiary)}
.nkr-track{height:6px;border-radius:999px;background:var(--divider);overflow:hidden}
.nkr-fill{height:100%;border-radius:999px;background:var(--accent)}
.nkr-empty{padding:28px;text-align:center;font-size:12px;color:var(--text-tertiary)}
.nkr-error{margin:12px 20px;padding:10px 12px;border:1px solid rgba(239,68,68,.4);border-radius:var(--radius-sm);background:var(--danger-bg);font-size:12px;color:var(--danger)}
`

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLES
  document.head.appendChild(style)
}

function localDate(iso: string): Date | null {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? null : date
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}


function topEntries(map: Map<string, number>, limit = 5): Array<[string, number]> {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit)
}

function ReportPage({ ctx }: { ctx: PluginContext }) {
  const [files, setFiles] = useState<MediaFile[] | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [year, setYear] = useState<number | null>(null)
  const [month, setMonth] = useState(0)

  useEffect(() => {
    ensureStyle()
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const all: MediaFile[] = []
        let cursor: unknown = undefined
        for (let page = 0; page < 200; page += 1) {
          const result = (await ctx.invoke('media:list', {
            pageSize: 500,
            ...(cursor ? { cursor } : {})
          })) as { files: MediaFile[]; hasMore: boolean; nextCursor: unknown }
          all.push(...result.files)
          if (cancelled) return
          setProgress(all.length)
          if (!result.hasMore || !result.nextCursor) break
          cursor = result.nextCursor
        }
        if (cancelled) return
        setFiles(all)
        const years = [...new Set(all.map((file) => localDate(file.createdAt)?.getFullYear()).filter((value): value is number => !!value))]
        const latest = years.sort((a, b) => b - a)[0] ?? new Date().getFullYear()
        setYear(latest)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [ctx])

  const years = useMemo(() => {
    if (!files) return [] as number[]
    const set = new Set<number>()
    for (const file of files) {
      const date = localDate(file.createdAt)
      if (date) set.add(date.getFullYear())
    }
    return [...set].sort((a, b) => b - a)
  }, [files])

  const stats = useMemo(() => {
    if (!files || year === null) return null
    const inYear = files.filter((file) => localDate(file.createdAt)?.getFullYear() === year)
    const current = month === 0 ? inYear : inYear.filter((file) => localDate(file.createdAt)?.getMonth() === month - 1)

    let prev: MediaFile[] = []
    if (month === 0) {
      prev = files.filter((file) => localDate(file.createdAt)?.getFullYear() === year - 1)
    } else {
      const prevYear = month === 1 ? year - 1 : year
      const prevMonth = month === 1 ? 11 : month - 2
      prev = files.filter((file) => {
        const date = localDate(file.createdAt)
        return date && date.getFullYear() === prevYear && date.getMonth() === prevMonth
      })
    }

    const days = new Set<string>()
    for (const file of current) {
      const date = localDate(file.createdAt)
      if (date) days.add(dayKey(date))
    }

    const months = Array.from({ length: 12 }, () => 0)
    for (const file of inYear) {
      const date = localDate(file.createdAt)
      if (date) months[date.getMonth()] += 1
    }

    const byDay = new Map<string, number>()
    for (const file of current) {
      const date = localDate(file.createdAt)
      if (date) byDay.set(dayKey(date), (byDay.get(dayKey(date)) ?? 0) + 1)
    }

    const scenes = new Map<string, number>()
    const outfits = new Map<string, number>()
    const albums = new Map<string, number>()
    for (const file of current) {
      if (file.sceneCategory) scenes.set(file.sceneCategory, (scenes.get(file.sceneCategory) ?? 0) + 1)
      if (file.outfit) outfits.set(file.outfit, (outfits.get(file.outfit) ?? 0) + 1)
      if (file.albumKey) albums.set(file.albumKey, (albums.get(file.albumKey) ?? 0) + 1)
    }

    const photos = current.filter((file) => file.fileType === 'image').length
    const videos = current.length - photos
    const favorites = current.filter((file) => file.isFavorite).length
    const bestMonth = months.reduce((best, value, index) => (value > months[best] ? index : best), 0)

    return {
      count: current.length,
      prevCount: prev.length,
      photos,
      videos,
      favorites,
      activeDays: days.size,
      months,
      bestMonth,
      avg: days.size > 0 ? current.length / days.size : 0,
      topDay: topEntries(byDay, 1)[0]?.[0] ?? '',
      scenes: topEntries(scenes),
      outfits: topEntries(outfits),
      albums: topEntries(albums)
    }
  }, [files, year, month])

  const delta = stats && stats.prevCount > 0 ? Math.round(((stats.count - stats.prevCount) / stats.prevCount) * 100) : null

  return (
    <section className="nkr-page">
      <header className="nkr-head">
        <div>
          <h1 className="nkr-title">数据报告</h1>
          <p className="nkr-sub">
            {files ? `已分析 ${progress || files.length} 条媒体记录` : '正在读取图库…'}
          </p>
        </div>
        <div className="nkr-controls">
          {years.length > 1 && (
            <div className="nkr-years">
              {years.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={`nkr-month${year === item ? ' on' : ''}`}
                  onClick={() => setYear(item)}
                >
                  {item} 年
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      {error && <div className="nkr-error">{error}</div>}

      <div className="nkr-months">
        <button type="button" className={`nkr-month${month === 0 ? ' on' : ''}`} onClick={() => setMonth(0)}>
          全年
        </button>
        {Array.from({ length: 12 }, (_, index) => (
          <button
            key={index}
            type="button"
            className={`nkr-month${month === index + 1 ? ' on' : ''}`}
            onClick={() => setMonth(index + 1)}
          >
            {index + 1} 月
          </button>
        ))}
      </div>

      <div className="nkr-body">
        {!stats ? (
          <div className="nkr-empty">{files ? '暂无数据' : '正在汇总…'}</div>
        ) : stats.count === 0 ? (
          <div className="nkr-empty">这个时间段还没有照片</div>
        ) : (
          <>
            <div className="nkr-cards">
              <div className="nkr-card">
                <div className="nkr-card-label">出片量</div>
                <div className="nkr-card-value">{stats.count}</div>
                <div className="nkr-card-delta">
                  照片 {stats.photos} · 视频 {stats.videos}
                  {delta !== null && (
                    <span className={delta >= 0 ? 'nkr-up' : 'nkr-down'}>
                      {`  ·  环比 ${delta >= 0 ? '+' : ''}${delta}%`}
                    </span>
                  )}
                </div>
              </div>
              <div className="nkr-card">
                <div className="nkr-card-label">活跃天数</div>
                <div className="nkr-card-value">{stats.activeDays}</div>
                <div className="nkr-card-delta">日均 {stats.avg.toFixed(1)} 张</div>
              </div>
              <div className="nkr-card">
                <div className="nkr-card-label">收藏</div>
                <div className="nkr-card-value">{stats.favorites}</div>
                <div className="nkr-card-delta">
                  {stats.count > 0 ? `${Math.round((stats.favorites / stats.count) * 100)}% 的出片被收藏` : '—'}
                </div>
              </div>
              <div className="nkr-card">
                <div className="nkr-card-label">最活跃</div>
                <div className="nkr-card-value">{month === 0 ? `${stats.bestMonth + 1} 月` : stats.activeDays > 0 ? `${stats.activeDays} 天` : '—'}</div>
                <div className="nkr-card-delta">{month === 0 ? '出片最多的月份' : stats.topDay || '—'}</div>
              </div>
            </div>

            <div className="nkr-section">
              <div className="nkr-section-head">
                <h2 className="nkr-section-title">{year} 年月度趋势</h2>
                <span className="nkr-section-hint">点击上方月份可只看单月</span>
              </div>
              <div className="nkr-bars">
                {stats.months.map((value, index) => {
                  const max = Math.max(...stats.months, 1)
                  return (
                    <div className="nkr-bar-col" key={index}>
                      <span className="nkr-bar-value">{value || ''}</span>
                      <div className="nkr-bar-track">
                        <div
                          className={`nkr-bar${month === index + 1 ? ' on' : ''}`}
                          style={{ height: `${Math.max(4, Math.round((value / max) * 100))}%` }}
                        />
                      </div>
                      <span className="nkr-bar-label">{index + 1}月</span>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="nkr-section">
              <div className="nkr-section-head">
                <h2 className="nkr-section-title">排行</h2>
                <span className="nkr-section-hint">按出现次数</span>
              </div>
              <div className="nkr-ranks">
                {[
                  { title: '场景', entries: stats.scenes },
                  { title: '套装', entries: stats.outfits },
                  { title: '相册', entries: stats.albums }
                ].map((group) => (
                  <div className="nkr-rank" key={group.title}>
                    <span className="nkr-rank-title">{group.title}</span>
                    {group.entries.length === 0 ? (
                      <span className="nkr-section-hint">暂无标注</span>
                    ) : (
                      group.entries.map(([name, count]) => (
                        <div className="nkr-rank-row" key={name}>
                          <div className="nkr-rank-top">
                            <span className="nkr-rank-name">{name}</span>
                            <span className="nkr-rank-count">{count}</span>
                          </div>
                          <div className="nkr-track">
                            <div
                              className="nkr-fill"
                              style={{ width: `${Math.round((count / group.entries[0][1]) * 100)}%` }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  )
}

export function activate(ctx: PluginContext): void {
  ctx.registerPage({
    id: 'nikki.report',
    title: '数据报告',
    component: () => <ReportPage ctx={ctx} />,
    menu: { label: '年度报告', order: 30, icon: 'chart' }
  })
}
