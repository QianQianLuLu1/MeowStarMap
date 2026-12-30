import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { createPortal } from 'react-dom'

interface MediaFile {
  id: number
  fileType: 'image' | 'video'
  createdAt: string
  isFavorite: boolean
  sceneCategory: string | null
  outfit: string
}

interface PluginContext {
  invoke(channel: string, input?: unknown): Promise<unknown>
  handlers: { callOther(plugin: string, name: string, payload?: unknown): Promise<unknown> }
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
.nkr-share{height:30px;padding:0 16px;border:0;border-radius:999px;background:linear-gradient(135deg,#f2689a,#ff9a76);color:#fff;font:inherit;font-size:12px;font-weight:600;cursor:pointer;box-shadow:0 6px 16px rgba(240,98,146,.28)}
.nkr-share:disabled{opacity:.55;cursor:default;box-shadow:none}
.nkr-years{display:flex;gap:6px}
.nkr-months{display:flex;gap:6px;padding:10px 20px;overflow-x:auto;border-bottom:1px solid var(--divider);flex-wrap:wrap}
.nkr-month{height:28px;padding:0 12px;border:1px solid var(--divider);border-radius:999px;background:transparent;color:var(--text-secondary);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.nkr-month:hover{background:var(--hover-bg)}
.nkr-month.on{border-color:transparent;background:var(--accent);color:#fff}
.nkr-body{flex:1;overflow-y:auto;padding:18px 20px 28px;display:flex;flex-direction:column;gap:16px}

.nkr-conv{display:grid;grid-template-columns:repeat(auto-fit,minmax(196px,1fr));gap:12px}
.nkr-conv-card{position:relative;padding:14px 16px;border:1px solid var(--divider);border-radius:var(--radius-md);background:var(--bg-secondary)}
.nkr-conv-label{font-size:11px;color:var(--text-tertiary)}
.nkr-conv-num{margin-top:7px;font-size:24px;font-weight:800;line-height:1.2;letter-spacing:-.01em;background:linear-gradient(120deg,#e0507f,#ff8a5c);-webkit-background-clip:text;background-clip:text;color:transparent;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nkr-conv-note{margin:7px 0 0;font-size:11px;line-height:1.6;color:var(--text-secondary)}


.nkr-section{padding:16px;border:1px solid var(--divider);border-radius:var(--radius-md);background:var(--bg-secondary)}
.nkr-section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px}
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

.nkr-overlay{position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(18,10,14,.56);backdrop-filter:blur(4px)}
.nkr-poster-card{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:16px;max-height:100%}
.nkr-poster-img{max-height:calc(100vh - 48px);max-width:62vw;width:auto;border-radius:14px;box-shadow:0 24px 60px rgba(0,0,0,.38)}
.nkr-poster-actions{display:flex;flex-direction:column;align-items:center;gap:10px}
.nkr-poster-actions button{display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;padding:0;border:1px solid var(--divider);border-radius:999px;background:var(--bg-secondary);color:var(--text-primary);cursor:pointer}
.nkr-poster-actions button svg{width:17px;height:17px}
.nkr-poster-actions button.primary{border-color:transparent;background:linear-gradient(135deg,#f2689a,#ff9a76);color:#fff}
.nkr-poster-actions button:disabled{opacity:.55;cursor:default}
.nkr-save-msg{font-size:11px;color:var(--text-secondary)}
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

function fmtDay(key: string): string {
  const parts = key.split('-').map(Number)
  return `${parts[1]} 月 ${parts[2]} 日`
}

function topEntries(map: Map<string, number>, limit = 5): Array<[string, number]> {
  return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit)
}

interface Persona {
  title: string
  keyword: string
  tagline: string
}

interface DayInfo {
  key: string
  count: number
}

interface ReportStats {
  count: number
  prevCount: number
  photos: number
  videos: number
  favorites: number
  activeDays: number
  months: number[]
  daily: number[]
  bestMonth: number
  bestMonthCount: number
  avg: number
  topDay: DayInfo | null
  streak: number
  nightCount: number
  morningCount: number
  regions: Array<[string, number]>
  outfits: Array<[string, number]>
  favRate: number
  outfitKinds: number
  persona: Persona
}

function computePersona(input: {
  count: number
  nightCount: number
  morningCount: number
  regions: Array<[string, number]>
  outfitKinds: number
  favRate: number
  videos: number
  month: number
}): Persona {
  const total = input.count || 1
  const nightShare = input.nightCount / total
  const morningShare = input.morningCount / total
  const topRegion = input.regions[0]
  const regionShare = topRegion ? topRegion[1] / total : 0
  if (nightShare >= 0.35) {
    return { title: '午夜星光猎手', keyword: '夜行', tagline: '深夜的奇迹大陆才是你的主场，月色和闪光灯都是你的布景。' }
  }
  if (morningShare >= 0.3) {
    return { title: '晨曦捕光人', keyword: '晨光', tagline: '你把清晨的第一缕光装进了相册，连风都为你让路。' }
  }
  if (topRegion && regionShare >= 0.45) {
    return { title: '城市钉子户', keyword: '驻扎', tagline: `你最常出没在「${topRegion[0]}」，像在等一场只属于你的日落。` }
  }
  if (input.outfitKinds >= 20) {
    return { title: '衣橱收藏家', keyword: '换装', tagline: `换了 ${input.outfitKinds} 套造型，每一套都不肯将就——衣橱就是你的调色盘。` }
  }
  if (input.favRate >= 0.25) {
    return { title: '珍藏派摄影师', keyword: '珍藏', tagline: '你按下快门之前，就已经知道哪一张值得被珍藏。' }
  }
  if (input.videos / total >= 0.2) {
    return { title: '动态记录者', keyword: '动态', tagline: '比起定格，你更爱会动的瞬间，让回忆自己有声音。' }
  }
  const perMonth = input.month === 0 ? input.count / 12 : input.count
  if (perMonth >= 100) {
    return { title: '出片机器', keyword: '量产', tagline: '灵感像泉水，快门声就没停过——相册就是你的永动机。' }
  }
  return { title: '暖暖时光旅人', keyword: '漫游', tagline: '慢慢走，慢慢拍，把平凡的日子过成一卷发光的绘卷。' }
}

interface ViralStats {
  attendance: number
  convs: Array<{ label: string; value: string; note: string }>
  captions: Array<{ tone: string; text: string }>
}

function buildViral(stats: ReportStats, year: number, month: number): ViralStats {
  const periodDays =
    month === 0
      ? new Date(year, 1, 29).getMonth() === 1
        ? 366
        : 365
      : new Date(year, month, 0).getDate()
  const attendance = Math.min(100, Math.round((stats.activeDays / periodDays) * 100))
  const when = month === 0 ? `${year} 年的奇迹大陆` : `${year} 年 ${month} 月的奇迹大陆`
  const convs = [
    {
      label: '奇迹大陆出勤率',
      value: `${attendance}%`,
      note: attendance >= 60 ? '几乎把奇迹大陆当成了第二个家' : attendance >= 20 ? '有空就回来看看，暖暖一直在' : '常回来看看，风景不会跑'
    },
    {
      label: '最长连续打卡',
      value: `${stats.streak} 天`,
      note: stats.streak > 1 ? '一天没落，暖暖都记住你的快门声了' : '从明天开始，也是故事的开头'
    },
    {
      label: '夜景出片',
      value: `${stats.nightCount} 张`,
      note: stats.nightCount > 0 ? '大喵都睡了，你还在补光' : '你的快门从不熬夜'
    },
    {
      label: '珍藏率',
      value: `${Math.round(stats.favRate * 100)}%`,
      note: `${stats.favorites} 个瞬间被收藏`
    },
    {
      label: '明信片产量',
      value: `${stats.count} 张`,
      note: '如果每张都寄出，够开一家奇迹大陆邮局'
    }
  ]
  const captions = [
    {
      tone: '凡尔赛',
      text: `${when}出勤 ${stats.activeDays} 天、出片 ${stats.count} 张，连续打卡 ${stats.streak} 天——暖暖大概已经记住我的快门声了。`
    },
    {
      tone: '自嘲',
      text: `${stats.nightCount} 张夜景、${stats.outfitKinds} 套穿搭轮着拍，大喵都睡了还在补光——我可能是奇迹大陆最卷的摄影师。`
    },
    {
      tone: '仪式感',
      text: `用 ${stats.count} 张照片把奇迹大陆的四季装进相册，出勤率 ${attendance}%。这一年，值得被好好收藏。`
    }
  ]
  return { attendance, convs, captions }
}

const FONT_FAMILY = '"Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif'

function setFittedFont(
  g: CanvasRenderingContext2D,
  text: string,
  weight: number,
  maxSize: number,
  maxWidth: number
): number {
  let size = maxSize
  g.font = `${weight} ${size}px ${FONT_FAMILY}`
  while (g.measureText(text).width > maxWidth && size > 48) {
    size -= 6
    g.font = `${weight} ${size}px ${FONT_FAMILY}`
  }
  return size
}

function wrapText(
  g: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number
): number {
  let line = ''
  let cursor = y
  for (const char of text) {
    const next = line + char
    if (g.measureText(next).width > maxWidth && line) {
      g.fillText(line, x, cursor)
      cursor += lineHeight
      line = char
    } else {
      line = next
    }
  }
  if (line) {
    g.fillText(line, x, cursor)
    cursor += lineHeight
  }
  return cursor
}

function ellipsize(g: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (g.measureText(text).width <= maxWidth) return text
  let value = text
  while (value.length > 1 && g.measureText(`${value}…`).width > maxWidth) value = value.slice(0, -1)
  return `${value}…`
}

async function renderPoster(stats: ReportStats, year: number, month: number): Promise<HTMLCanvasElement> {
  try {
    await document.fonts.ready
  } catch {
    // 字体不可用时退回系统字体
  }
  const W = 1080
  const H = 1920
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const g = canvas.getContext('2d')
  if (!g) throw new Error('无法创建画布')

  const bg = g.createLinearGradient(0, 0, 0, H)
  bg.addColorStop(0, '#fbf4ee')
  bg.addColorStop(0.5, '#fdf0f3')
  bg.addColorStop(1, '#f8e6f0')
  g.fillStyle = bg
  g.fillRect(0, 0, W, H)
  g.fillStyle = 'rgba(255,184,206,.28)'
  g.beginPath()
  g.arc(980, 180, 300, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = 'rgba(255,214,170,.25)'
  g.beginPath()
  g.arc(70, 1760, 240, 0, Math.PI * 2)
  g.fill()

  g.strokeStyle = 'rgba(200,140,160,.4)'
  g.lineWidth = 2
  g.beginPath()
  g.roundRect(48, 48, W - 96, H - 96, 26)
  g.stroke()

  g.textAlign = 'left'
  g.textBaseline = 'alphabetic'
  g.fillStyle = '#b07a8c'
  g.font = `600 24px ${FONT_FAMILY}`
  g.fillText(`VOL.03 · ${year} 年刊`, 88, 122)
  g.textAlign = 'right'
  g.fillText(month === 0 ? '年度特辑' : `${month} 月特辑`, 992, 122)

  g.textAlign = 'center'
  g.fillStyle = '#3f2b33'
  g.font = `900 92px ${FONT_FAMILY}`
  g.fillText('奇迹周刊', W / 2, 226)
  g.fillStyle = '#a28090'
  g.font = `600 26px ${FONT_FAMILY}`
  g.fillText('MIRACLE WEEKLY · 无限暖暖年度人物', W / 2, 274)

  g.fillStyle = 'rgba(176,122,140,.3)'
  g.fillRect(88, 304, 904, 2)

  const viral = buildViral(stats, year, month)

  const panelX = 88
  const panelY = 336
  const panelW = 904
  const panelH = 764
  g.fillStyle = 'rgba(255,255,255,.8)'
  g.beginPath()
  g.roundRect(panelX, panelY, panelW, panelH, 30)
  g.fill()
  g.strokeStyle = 'rgba(200,140,160,.35)'
  g.beginPath()
  g.roundRect(panelX, panelY, panelW, panelH, 30)
  g.stroke()

  g.fillStyle = '#b07a8c'
  g.font = `600 28px ${FONT_FAMILY}`
  g.fillText(`${year} 年度人物`, W / 2, panelY + 62)
  g.fillStyle = '#a28090'
  g.font = `26px ${FONT_FAMILY}`
  g.fillText('年度摄影师', W / 2, panelY + 112)

  const titleSize = setFittedFont(g, stats.persona.title, 800, 100, 780)
  const titleGrad = g.createLinearGradient(140, 0, 940, 0)
  titleGrad.addColorStop(0, '#d4477a')
  titleGrad.addColorStop(0.6, '#e0608c')
  titleGrad.addColorStop(1, '#e8875f')
  g.fillStyle = titleGrad
  g.fillText(stats.persona.title, W / 2, panelY + 112 + titleSize + 18)

  g.font = `700 27px ${FONT_FAMILY}`
  const keywordText = `年度关键词 · ${stats.persona.keyword}`
  const keywordW = g.measureText(keywordText).width + 64
  const pillY = panelY + 112 + titleSize + 44
  g.save()
  g.translate(W / 2, pillY + 28)
  g.rotate(-0.03)
  g.strokeStyle = 'rgba(168,50,89,.55)'
  g.lineWidth = 2.5
  g.setLineDash([7, 7])
  g.beginPath()
  g.roundRect(-keywordW / 2, -28, keywordW, 56, 28)
  g.stroke()
  g.setLineDash([])
  g.fillStyle = '#a83259'
  g.fillText(keywordText, 0, 10)
  g.restore()

  g.textAlign = 'left'
  g.fillStyle = '#7a5563'
  g.font = `30px ${FONT_FAMILY}`
  wrapText(g, stats.persona.tagline, 150, pillY + 116, 780, 46)

  g.fillStyle = 'rgba(176,122,140,.25)'
  g.fillRect(150, 806, 780, 2)

  const regionText = ellipsize(g, stats.regions[0]?.[0] ?? '—', 300)
  const outfitText = ellipsize(g, stats.outfits[0]?.[0] ?? '—', 300)
  g.textAlign = 'center'
  g.fillStyle = '#6f4a58'
  g.font = `600 28px ${FONT_FAMILY}`
  g.fillText(`全年出片 ${stats.count.toLocaleString()} 张 · 出勤率 ${viral.attendance}%`, W / 2, 862)
  g.fillText(`连续打卡 ${stats.streak} 天 · 夜巡 ${stats.nightCount} 张`, W / 2, 912)
  g.fillStyle = '#8a6273'
  g.font = `26px ${FONT_FAMILY}`
  g.fillText(`最爱城市「${regionText}」 · 最爱套装「${outfitText}」`, W / 2, 964)

  g.textAlign = 'left'
  g.fillStyle = '#a28090'
  g.font = `600 24px ${FONT_FAMILY}`
  g.fillText('封面故事', 88, 1166)
  g.fillStyle = '#5d3a48'
  g.font = `30px ${FONT_FAMILY}`
  wrapText(g, `「${viral.captions[1].text}」`, 92, 1218, 896, 48)

  g.fillStyle = 'rgba(176,122,140,.35)'
  g.fillRect(88, 1672, 904, 2)
  g.fillStyle = '#9a6b7a'
  g.font = `600 28px ${FONT_FAMILY}`
  g.fillText('MeowStarMap · 喵星图', 88, 1724)
  g.textAlign = 'right'
  g.fillStyle = 'rgba(154,107,122,.7)'
  g.font = `24px ${FONT_FAMILY}`
  g.fillText('把日子过成绘卷', 992, 1724)
  g.textAlign = 'left'

  return canvas
}

function ReportPage({ ctx }: { ctx: PluginContext }) {
  const [files, setFiles] = useState<MediaFile[] | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [year, setYear] = useState<number | null>(null)
  const [month, setMonth] = useState(0)
  const [poster, setPoster] = useState<{ url: string; canvas: HTMLCanvasElement } | null>(null)
  const [posterBusy, setPosterBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveMsg, setSaveMsg] = useState('')
  const [places, setPlaces] = useState<Record<number, string | null>>({})
  const [placeProgress, setPlaceProgress] = useState<{ done: number; total: number } | null>(null)
  const placesRef = useRef<Record<number, string | null>>({})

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

  // 地区排行需要解码器给出的世界坐标；跳过低清副本/截图/拼图（无载荷或与高清副本重复）
  useEffect(() => {
    if (!files || year === null) return
    let cancelled = false
    const targets = files.filter(
      (file) =>
        file.fileType === 'image' &&
        localDate(file.createdAt)?.getFullYear() === year &&
        file.sceneCategory !== 'thumbnail' &&
        file.sceneCategory !== 'screenshot' &&
        file.sceneCategory !== 'collage' &&
        !(file.id in placesRef.current)
    )
    if (targets.length === 0) {
      setPlaceProgress(null)
      return
    }
    setPlaceProgress({ done: 0, total: targets.length })
    ;(async () => {
      for (let index = 0; index < targets.length; index += 200) {
        if (cancelled) return
        const batch = targets.slice(index, index + 200)
        try {
          const result = (await ctx.handlers.callOther('nikki.decoder', 'decode-cached', {
            ids: batch.map((file) => file.id)
          })) as {
            results?: Array<{
              id: number
              ok: boolean
              photo?: { city?: string | null } | null
            }>
          }
          for (const row of result.results ?? []) {
            placesRef.current[row.id] = row.ok ? (row.photo?.city ?? null) : null
          }
        } catch {
          for (const file of batch) placesRef.current[file.id] = null
        }
        if (cancelled) return
        setPlaces({ ...placesRef.current })
        setPlaceProgress({ done: Math.min(index + 200, targets.length), total: targets.length })
      }
      if (!cancelled) setPlaceProgress(null)
    })()
    return () => {
      cancelled = true
    }
  }, [files, year, ctx])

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

    const byDay = new Map<string, number>()
    const hours = new Array<number>(24).fill(0)
    let nightCount = 0
    let morningCount = 0
    let photos = 0
    let videos = 0
    let favorites = 0

    const months = Array.from({ length: 12 }, () => 0)
    for (const file of inYear) {
      const date = localDate(file.createdAt)
      if (date) months[date.getMonth()] += 1
    }

    const daysInMonth = month === 0 ? 0 : new Date(year, month, 0).getDate()
    const daily = month === 0 ? ([] as number[]) : Array.from({ length: daysInMonth }, () => 0)

    const regions = new Map<string, number>()
    const outfits = new Map<string, number>()
    for (const file of current) {
      const date = localDate(file.createdAt)
      if (date) {
        byDay.set(dayKey(date), (byDay.get(dayKey(date)) ?? 0) + 1)
        const hour = date.getHours()
        hours[hour] += 1
        if (hour >= 22 || hour < 5) nightCount += 1
        else if (hour >= 5 && hour < 9) morningCount += 1
        if (month !== 0) daily[date.getDate() - 1] += 1
      }
      const place = places[file.id]
      if (place) regions.set(place, (regions.get(place) ?? 0) + 1)
      if (file.outfit) outfits.set(file.outfit, (outfits.get(file.outfit) ?? 0) + 1)
      if (file.fileType === 'image') photos += 1
      else videos += 1
      if (file.isFavorite) favorites += 1
    }

    let topDay: DayInfo | null = null
    for (const [key, count] of byDay) {
      if (!topDay || count > topDay.count) topDay = { key, count }
    }

    const stamps = [...byDay.keys()]
      .map((key) => {
        const [y, m, d] = key.split('-').map(Number)
        return Date.UTC(y, m - 1, d)
      })
      .sort((a, b) => a - b)
    let streak = stamps.length ? 1 : 0
    let run = 1
    for (let index = 1; index < stamps.length; index += 1) {
      if (stamps[index] - stamps[index - 1] === 86400000) run += 1
      else {
        streak = Math.max(streak, run)
        run = 1
      }
    }
    if (stamps.length) streak = Math.max(streak, run)

    const bestMonthCount = Math.max(...months)
    const bestMonth = months.indexOf(bestMonthCount)
    const sortedRegions = topEntries(regions)
    const favRate = current.length ? favorites / current.length : 0
    const outfitKinds = outfits.size
    const persona = computePersona({
      count: current.length,
      nightCount,
      morningCount,
      regions: sortedRegions,
      outfitKinds,
      favRate,
      videos,
      month
    })

    return {
      count: current.length,
      prevCount: prev.length,
      photos,
      videos,
      favorites,
      activeDays: byDay.size,
      months,
      daily,
      bestMonth,
      bestMonthCount,
      avg: byDay.size > 0 ? current.length / byDay.size : 0,
      topDay,
      streak,
      nightCount,
      morningCount,
      regions: sortedRegions,
      outfits: topEntries(outfits),
      favRate,
      outfitKinds,
      persona
    } satisfies ReportStats
  }, [files, year, month, places])

  async function openPoster(): Promise<void> {
    if (!stats || year === null) return
    setPosterBusy(true)
    setError('')
    setSaveMsg('')
    try {
      const canvas = await renderPoster(stats, year, month)
      setPoster({ url: canvas.toDataURL('image/png'), canvas })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setPosterBusy(false)
    }
  }

  async function savePoster(): Promise<void> {
    if (!poster || year === null) return
    setSaving(true)
    setSaveMsg('')
    try {
      const dataUrl = poster.canvas.toDataURL('image/png')
      const result = (await ctx.invoke('media:save-image', {
        suggestedName: `喵星图-奇迹周刊-${year}${month === 0 ? '' : `-${month}月`}.png`,
        mimeType: 'image/png',
        dataBase64: dataUrl.slice(dataUrl.indexOf(',') + 1)
      })) as { cancelled: boolean; path?: string }
      setSaveMsg(result.cancelled ? '已取消' : result.path ? `已保存：${result.path}` : '已保存')
    } catch (err) {
      setSaveMsg(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const trend = stats ? (month === 0 ? stats.months : stats.daily) : []
  const trendMax = Math.max(...trend, 1)
  const viral = stats ? buildViral(stats, year ?? new Date().getFullYear(), month) : null

  const displayName = (value: string | null | undefined): string =>
    !value ? '—' : value === 'other' ? '其他' : value
  const cards: Array<{ label: string; value: string; note: string }> =
    stats && viral
      ? [
          ...viral.convs,
          {
            label: '最疯的一天',
            value: stats.topDay ? fmtDay(stats.topDay.key) : '—',
            note: stats.topDay ? `${stats.topDay.count} 张` : '暂无记录'
          },
          {
            label: '最爱城市',
            value: stats.regions[0]?.[0] ?? '—',
            note: stats.regions[0]
              ? `${stats.regions[0][1]} 张`
              : placeProgress
                ? '解析拍摄地点中…'
                : '暂无拍摄地点数据'
          },
          {
            label: '最爱套装',
            value: displayName(stats.outfits[0]?.[0]),
            note: stats.outfits[0] ? `${stats.outfits[0][1]} 次` : '暂无标注'
          },
          {
            label: '活跃天数',
            value: `${stats.activeDays} 天`,
            note: `日均 ${stats.avg.toFixed(1)} 张`
          },
          {
            label: '最活跃月份',
            value: `${stats.bestMonth + 1} 月`,
            note: `${stats.bestMonthCount} 张`
          }
        ]
      : []

  return (
    <section className="nkr-page">
      <header className="nkr-head">
        <div>
          <h1 className="nkr-title">时光绘卷</h1>
          <p className="nkr-sub">{files ? `已分析 ${progress || files.length} 条媒体记录` : '正在读取图库…'}</p>
        </div>
        {years.length > 1 && (
          <div className="nkr-controls">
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
          </div>
        )}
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
            {viral && (
              <>
                <div className="nkr-section-head">
                  <h2 className="nkr-section-title">奇迹大陆小档案</h2>
                  <button
                    type="button"
                    className="nkr-share"
                    disabled={!stats || stats.count === 0 || posterBusy}
                    onClick={() => void openPoster()}
                  >
                    {posterBusy ? '生成中…' : '年度报告'}
                  </button>
                </div>
                <div className="nkr-conv">
                  {cards.map((item) => (
                    <div className="nkr-conv-card" key={item.label}>
                      <div className="nkr-conv-label">{item.label}</div>
                      <div className="nkr-conv-num">{item.value}</div>
                      <p className="nkr-conv-note">{item.note}</p>
                    </div>
                  ))}
                </div>

              </>
            )}

            <div className="nkr-section">
              <div className="nkr-section-head">
                <h2 className="nkr-section-title">{month === 0 ? `${year} 年月度趋势` : `${month} 月每日出片`}</h2>
                <span className="nkr-section-hint">点击上方月份切换视图</span>
              </div>
              <div className="nkr-bars">
                {trend.map((value, index) => (
                  <div className="nkr-bar-col" key={index}>
                    <span className="nkr-bar-value">{value || ''}</span>
                    <div className="nkr-bar-track">
                      <div
                        className={`nkr-bar${month === index + 1 ? ' on' : ''}`}
                        style={{ height: `${Math.max(4, Math.round((value / trendMax) * 100))}%` }}
                      />
                    </div>
                    <span className="nkr-bar-label">
                      {month === 0 ? `${index + 1}月` : index === 0 || (index + 1) % 5 === 0 ? index + 1 : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="nkr-section">
              <div className="nkr-section-head">
                <h2 className="nkr-section-title">排行</h2>
                <span className="nkr-section-hint">按出现次数</span>
              </div>
              <div className="nkr-ranks">
                {[
                  { title: '城市', entries: stats.regions },
                  { title: '套装', entries: stats.outfits }
                ].map((group) => (
                  <div className="nkr-rank" key={group.title}>
                    <span className="nkr-rank-title">{group.title}</span>
                    {group.entries.length === 0 ? (
                      <span className="nkr-section-hint">
                        {group.title === '城市' && placeProgress
                          ? `正在解析拍摄地点 ${placeProgress.done}/${placeProgress.total}`
                          : '暂无标注'}
                      </span>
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

      {poster &&
        createPortal(
          <div
            className="nkr-overlay"
            role="dialog"
            aria-label="年度封面预览"
            onClick={() => {
              if (!saving) setPoster(null)
            }}
          >
            <div className="nkr-poster-card" onClick={(event) => event.stopPropagation()}>
              <img className="nkr-poster-img" src={poster.url} alt="奇迹周刊年度封面" />
              <div className="nkr-poster-actions">
                {saveMsg && <span className="nkr-save-msg">{saveMsg}</span>}
                <button type="button" title="关闭" aria-label="关闭" onClick={() => setPoster(null)}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="primary"
                  title="保存图片"
                  aria-label="保存图片"
                  disabled={saving}
                  onClick={() => void savePoster()}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3v13m0 0 4.5-4.5M12 16l-4.5-4.5M4 20h16" />
                  </svg>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </section>
  )
}

export function activate(ctx: PluginContext): void {
  ctx.registerPage({
    id: 'nikki.report',
    title: '时光绘卷',
    component: () => <ReportPage ctx={ctx} />,
    menu: { label: '时光绘卷', order: 30, icon: 'chart' }
  })
}


