import { useEffect, useMemo, useRef, useState } from 'react'
import { bytesToBase64 } from './anim-encode'
import { ensureStyle, type MediaFile, type PluginContext } from './shared'

declare const MSM_HOST: {
  sdk: {
    photoUrl(filePath: string): string
    thumbnailUrl(filePath: string, quality?: 'low' | 'standard' | 'high'): string
  }
}

const STYLES = `
.tl-root{display:flex;flex-direction:column;height:100%;min-height:0;color:var(--text-primary);padding:12px 16px 14px;gap:10px}
.tl-root.embedded{padding:0;flex:1;width:100%;min-width:0}
.tl-head{display:flex;align-items:center;gap:8px;flex:none}
.tl-head strong{font-size:13px}
.tl-spacer{flex:1}
.tl-btn{height:30px;padding:0 12px;border:1px solid var(--divider);border-radius:var(--radius-sm);background:var(--bg-secondary);color:var(--text-primary);font:inherit;font-size:12px;cursor:pointer}
.tl-btn.primary{background:var(--accent);border-color:transparent;color:#fff;font-weight:600}
.tl-btn:disabled{opacity:.45;cursor:default}
.tl-body{display:flex;gap:14px;flex:1;min-height:0}
.tl-left{flex:1;min-width:0;display:flex;flex-direction:column;gap:8px;min-height:0}
.tl-stage{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;border:1px solid var(--divider);border-radius:12px;background:var(--bg-secondary);overflow:hidden;position:relative}
.tl-stage img,.tl-stage video{max-width:100%;max-height:100%;object-fit:contain;display:block}
.tl-stage-tag{position:absolute;left:10px;top:10px;padding:2px 8px;border-radius:999px;background:rgba(0,0,0,.55);color:#fff;font-size:11px}
.tl-strip{display:flex;gap:6px;overflow-x:auto;padding:2px 2px 6px;flex:none}
.tl-clip{position:relative;flex:0 0 auto;width:92px;padding:0;border:2px solid transparent;border-radius:9px;background:var(--bg-secondary);color:inherit;font:inherit;cursor:pointer;overflow:hidden;text-align:center}
.tl-clip.on{border-color:var(--accent)}
.tl-clip img{display:block;width:100%;height:56px;object-fit:cover;background:#111}
.tl-clip b{position:absolute;left:4px;top:4px;padding:0 4px;border-radius:5px;background:rgba(0,0,0,.55);color:#fff;font-size:10px}
.tl-clip small{display:block;padding:2px 2px;font-size:10px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tl-side{width:330px;flex:none;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:10px;padding-right:4px}
.tl-group{display:flex;flex-direction:column;gap:7px;padding:10px;border:1px solid var(--divider);border-radius:10px;background:var(--bg-secondary)}
.tl-label{font-size:11px;color:var(--text-secondary)}
.tl-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.tl-row input[type=number],.tl-row input[type=text],.tl-row textarea,.tl-row select{height:28px;min-width:0;border:1px solid var(--divider);border-radius:7px;background:var(--bg-primary);color:var(--text-primary);font:inherit;font-size:12px;padding:0 8px}
.tl-row textarea{height:auto;padding:6px 8px;resize:vertical;width:100%}
.tl-pill{height:26px;padding:0 9px;border:1px solid var(--divider);border-radius:999px;background:transparent;color:var(--text-secondary);font:inherit;font-size:11px;cursor:pointer}
.tl-pill.on{background:var(--accent);border-color:transparent;color:#fff;font-weight:600}
.tl-hint{margin:0;font-size:11px;line-height:1.6;color:var(--text-secondary)}
.tl-cue{display:flex;flex-direction:column;gap:4px;padding:6px;border:1px solid var(--divider);border-radius:8px;background:var(--bg-primary)}
.tl-cue.on{border-color:var(--accent)}
`

const TRANSITIONS: Array<[string, string]> = [
  ['cut', '硬切'],
  ['fade', '叠化'],
  ['black', '淡黑'],
  ['dip', '淡入淡出'],
  ['slide', '滑入'],
  ['push', '平推'],
  ['wipe', '擦除'],
  ['zoom', '缩放']
]

const SUB_FONTS = ['微软雅黑', '宋体', '黑体', '楷体', 'Arial', 'Georgia']

interface Clip {
  id: string
  fileId: number
  name: string
  image: boolean
  width: number
  height: number
  trimStartMs: number
  sourceDurationMs: number
  durationMs: number
  rate: number
  transition: string
  overlapMs: number
  thumb: string
}

interface Cue {
  id: string
  startMs: number
  endMs: number
  text: string
}

const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

function probeVideoDuration(url: string): Promise<{ duration: number; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.muted = true
    let done = false
    const finish = (value: { duration: number; width: number; height: number } | null): void => {
      if (done) return
      done = true
      video.removeAttribute('src')
      video.load()
      resolve(value)
    }
    const timer = window.setTimeout(() => finish(null), 15000)
    video.onloadedmetadata = () => {
      window.clearTimeout(timer)
      const duration = Math.round(video.duration * 1000)
      finish(Number.isFinite(duration) && duration > 0 ? { duration, width: video.videoWidth, height: video.videoHeight } : null)
    }
    video.onerror = () => {
      window.clearTimeout(timer)
      finish(null)
    }
    video.src = url
  })
}

function parseSrtText(text: string): Cue[] {
  if (text.length > 1024 * 1024) throw new Error('SRT 字幕不能超过 1 MiB')
  const clock = (value: string): number => {
    const m = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})$/.exec(value.trim())
    if (!m) throw new Error('字幕时间格式应为 00:00:00,000')
    return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4])
  }
  const blocks = text.trim().replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/)
  if (!blocks[0]) return []
  const cues: Cue[] = []
  let until = 0
  for (const block of blocks) {
    const lines = block.trim().split('\n')
    if (/^\d+$/.test(lines[0]?.trim() ?? '')) lines.shift()
    const timeLine = lines.shift() ?? ''
    const [a, b, extra] = timeLine.split(/\s*-->\s*/)
    if (!a || !b || extra !== undefined) throw new Error('SRT 字幕时间行无效')
    const content = lines.join('\n').trim()
    if (!content) continue
    const startMs = clock(a)
    const endMs = clock(b)
    if (endMs <= startMs || startMs < until) throw new Error('字幕时间重叠或顺序错误')
    until = endMs
    cues.push({ id: uid(), startMs, endMs, text: content.slice(0, 300) })
    if (cues.length > 500) throw new Error('单条字幕轨最多 500 条字幕')
  }
  return cues
}

function writeSrt(cues: Cue[]): string {
  const stamp = (ms: number): string => {
    const h = Math.floor(ms / 3600000)
    const m = Math.floor((ms % 3600000) / 60000)
    const s = Math.floor((ms % 60000) / 1000)
    const f = ms % 1000
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(f).padStart(3, '0')}`
  }
  return [...cues]
    .sort((a, b) => a.startMs - b.startMs)
    .map((cue, index) => `${index + 1}\r\n${stamp(cue.startMs)} --> ${stamp(cue.endMs)}\r\n${cue.text.trim()}\r\n`)
    .join('\r\n')
}

function subtitleLayer(cue: Cue, width: number, height: number, style: SubtitleStyle): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  const short = Math.min(width, height)
  const fontSize = Math.max(12, Math.round((short * style.size) / 100))
  const outline = Math.max(1, Math.round((short * style.outline) / 1000))
  ctx.font = `600 ${fontSize}px "${style.font}", "Microsoft YaHei", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const lines = cue.text.split('\n').slice(0, 3)
  const lineHeight = Math.round(fontSize * 1.28)
  const y = (height * style.y) / 100
  if (style.alpha > 0) {
    const maxWidth = Math.max(...lines.map((line) => ctx.measureText(line).width))
    const boxH = lineHeight * lines.length + fontSize * 0.45
    ctx.fillStyle = style.background
    ctx.globalAlpha = style.alpha / 100
    ctx.beginPath()
    ctx.roundRect(
      Math.max(0, width / 2 - maxWidth / 2 - fontSize * 0.4),
      y - boxH / 2,
      Math.min(width, maxWidth + fontSize * 0.8),
      boxH,
      fontSize * 0.18
    )
    ctx.fill()
    ctx.globalAlpha = 1
  }
  ctx.lineJoin = 'round'
  ctx.lineWidth = outline * 2
  ctx.strokeStyle = style.stroke
  const startY = y - ((lines.length - 1) * lineHeight) / 2
  lines.forEach((line, index) => {
    const ly = startY + index * lineHeight
    ctx.strokeText(line, width / 2, ly)
  })
  ctx.fillStyle = style.color
  lines.forEach((line, index) => {
    const ly = startY + index * lineHeight
    ctx.fillText(line, width / 2, ly)
  })
  return canvas
}

interface SubtitleStyle {
  font: string
  size: number
  color: string
  stroke: string
  outline: number
  background: string
  alpha: number
  y: number
}

interface MusicTrack {
  file: File
  name: string
}

export function TimelineStudio({
  ctx,
  files,
  onBack,
  onAddImage,
  embedded = false
}: {
  ctx: PluginContext
  files: MediaFile[]
  onBack?(): void
  onAddImage?(): void
  embedded?: boolean
}) {
  useEffect(() => {
    ensureStyle('msm-photostudio-timeline-style', STYLES)
  }, [])
  const [clips, setClips] = useState<Clip[]>([])
  const [selected, setSelected] = useState(0)
  const [cues, setCues] = useState<Cue[]>([])
  const [selectedCue, setSelectedCue] = useState<string | null>(null)
  const [subStyle, setSubStyle] = useState<SubtitleStyle>({
    font: '微软雅黑',
    size: 5,
    color: '#ffffff',
    stroke: '#181821',
    outline: 4,
    background: '#101018',
    alpha: 35,
    y: 88
  })
  const [music, setMusic] = useState<MusicTrack | null>(null)
  const [musicVolume, setMusicVolume] = useState(35)
  const [musicFadeIn, setMusicFadeIn] = useState(0)
  const [musicFadeOut, setMusicFadeOut] = useState(0)
  const [musicLoop, setMusicLoop] = useState(true)
  const [orientation, setOrientation] = useState<'landscape' | 'portrait' | 'square'>('landscape')
  const [fit, setFit] = useState<'contain' | 'cover'>('contain')
  const [crf, setCrf] = useState(23)
  const [audio, setAudio] = useState(true)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [ffmpeg, setFfmpeg] = useState<{ state: string; progress: number; message: string | null } | null>(null)
  const [previewSrc, setPreviewSrc] = useState('')
  const [previewVideo, setPreviewVideo] = useState(false)
  const seenFiles = useRef(new Set<number>())
  const srtRef = useRef<HTMLInputElement | null>(null)
  const musicRef = useRef<HTMLInputElement | null>(null)

  const dimensions =
    orientation === 'landscape'
      ? { width: 1920, height: 1080 }
      : orientation === 'portrait'
        ? { width: 1080, height: 1920 }
        : { width: 1080, height: 1080 }

  // 新增素材自动加入主轨
  useEffect(() => {
    const fresh = files.filter((file) => !seenFiles.current.has(file.id))
    if (!fresh.length) return
    for (const file of fresh) seenFiles.current.add(file.id)
    const nextClips: Clip[] = fresh.map((file) => ({
      id: uid(),
      fileId: file.id,
      name: file.fileName,
      image: file.fileType !== 'video',
      width: file.width ?? 1920,
      height: file.height ?? 1080,
      trimStartMs: 0,
      sourceDurationMs: 0,
      durationMs: file.fileType === 'video' ? 3000 : 3000,
      rate: 1,
      transition: 'cut',
      overlapMs: 500,
      thumb: MSM_HOST.sdk.thumbnailUrl(file.thumbnailPath ?? file.filePath, 'low')
    }))
    setClips((prev) => [...prev, ...nextClips])
    for (const clip of nextClips) {
      if (!clip.image) {
        const source = files.find((file) => file.id === clip.fileId)
        if (!source) continue
        void probeVideoDuration(MSM_HOST.sdk.photoUrl(source.filePath)).then((info) => {
          if (!info) return
          setClips((prev) =>
            prev.map((item) =>
              item.id === clip.id
                ? {
                    ...item,
                    width: info.width || item.width,
                    height: info.height || item.height,
                    sourceDurationMs: info.duration,
                    durationMs: item.durationMs === 3000 ? info.duration : Math.min(item.durationMs, info.duration)
                  }
                : item
            )
          )
        })
      }
    }
  }, [files])

  // 初次拉取 FFmpeg 状态
  useEffect(() => {
    const load = (): void => {
      void ctx
        .invoke('tools:ffmpeg:status')
        .then((statusValue) => setFfmpeg(statusValue as { state: string; progress: number; message: string | null }))
        .catch(() => {})
    }
    load()
    const timer = window.setInterval(load, 2500)
    return () => window.clearInterval(timer)
  }, [ctx])

  const index = Math.max(0, Math.min(clips.length - 1, selected))
  const current = clips[index]
  const totalMs = useMemo(() => {
    if (!clips.length) return 0
    let total = clips[0].durationMs
    for (let i = 1; i < clips.length; i++) {
      const prev = clips[i - 1]
      const clip = clips[i]
      const overlap =
        prev.transition === 'cut' ? 0 : Math.min(prev.overlapMs, prev.durationMs / 2, clip.durationMs / 2)
      total = total - overlap + clip.durationMs
    }
    return total
  }, [clips])

  // 选中片段预览
  useEffect(() => {
    let alive = true
    setPreviewSrc('')
    if (!current) return
    const file = files.find((item) => item.id === current.fileId)
    if (!file) return
    if (current.image) {
      setPreviewVideo(false)
      setPreviewSrc(MSM_HOST.sdk.photoUrl(file.filePath))
    } else {
      setPreviewVideo(true)
      setPreviewSrc(MSM_HOST.sdk.photoUrl(file.filePath))
    }
    return () => {
      alive = false
      void alive
    }
  }, [current?.id, files])

  const updateClip = (id: string, patch: Partial<Clip>): void => {
    setClips((prev) => prev.map((clip) => (clip.id === id ? { ...clip, ...patch } : clip)))
  }
  const moveClip = (delta: number): void => {
    setClips((prev) => {
      const target = index + delta
      if (target < 0 || target >= prev.length) return prev
      const next = prev.slice()
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item)
      return next
    })
    setSelected(Math.max(0, Math.min(clips.length - 1, index + delta)))
  }
  const duplicateClip = (): void => {
    if (!current) return
    setClips((prev) => [...prev.slice(0, index + 1), { ...current, id: uid() }, ...prev.slice(index + 1)])
    setSelected(index + 1)
  }
  const removeClip = (): void => {
    if (!current || clips.length <= 1) return
    setClips((prev) => prev.filter((_, i) => i !== index))
    setSelected(Math.max(0, index - 1))
  }
  const applyPhotoDuration = (): void => {
    if (!current) return
    setClips((prev) =>
      prev.map((clip) => (clip.image ? { ...clip, durationMs: current.durationMs } : clip))
    )
  }

  const addCue = (): void => {
    if (cues.length >= 500) return
    const last = cues[cues.length - 1]
    const startMs = last ? Math.min(last.endMs + 100, Math.max(0, totalMs - 1000)) : 0
    const endMs = Math.max(startMs + 1000, Math.min(totalMs || 3000, startMs + 3000))
    const cue: Cue = { id: uid(), startMs, endMs: Math.min(endMs, totalMs || 99999999), text: '新字幕' }
    setCues((prev) => [...prev, cue])
    setSelectedCue(cue.id)
  }
  const updateCue = (id: string, patch: Partial<Cue>): void => {
    setCues((prev) => prev.map((cue) => (cue.id === id ? { ...cue, ...patch } : cue)))
  }
  const removeCue = (id: string): void => {
    setCues((prev) => prev.filter((cue) => cue.id !== id))
    if (selectedCue === id) setSelectedCue(null)
  }
  const importSrt = async (file: File): Promise<void> => {
    try {
      const parsed = parseSrtText(await file.text())
      setCues(parsed)
      setSelectedCue(parsed[0]?.id ?? null)
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  const exportSrt = (): void => {
    if (!cues.length) return
    const blob = new Blob(['\ufeff', writeSrt(cues)], { type: 'application/x-subrip' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = '字幕.srt'
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
  const chooseMusic = (file: File | undefined): void => {
    if (!file) return
    const ext = (file.name.split('.').pop() || '').toLowerCase()
    if (!file.size || file.size > 128 * 1024 * 1024 || !['mp3', 'wav', 'm4a', 'flac'].includes(ext)) {
      setError('请选择不超过 128 MiB 的 MP3、WAV、M4A 或 FLAC 配乐')
      return
    }
    setMusic({ file, name: file.name })
    setError('')
  }

  const installFfmpeg = async (): Promise<void> => {
    try {
      await ctx.invoke('tools:ffmpeg:install')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const doExport = async (): Promise<void> => {
    if (busy || !clips.length) return
    setBusy(true)
    setError('')
    setStatus('正在准备时间线…')
    try {
      if (current && !current.image) {
        // 仅为保持 logic 清晰，不依赖当前选择
      }
      for (const clip of clips) {
        if (clip.durationMs < 100) throw new Error(`片段「${clip.name}」时长过短`)
        if (clip.trimStartMs < 0 || (clip.sourceDurationMs > 0 && clip.trimStartMs >= clip.sourceDurationMs)) {
          throw new Error(`片段「${clip.name}」起点超出原片时长`)
        }
      }
      const sortedCues = [...cues].filter((cue) => cue.text.trim()).sort((a, b) => a.startMs - b.startMs)
      let until = 0
      for (const cue of sortedCues) {
        if (cue.endMs <= cue.startMs) throw new Error('字幕结束时间必须晚于开始时间')
        if (cue.startMs < until) throw new Error('字幕时间存在重叠，请调整后再导出')
        until = cue.endMs
      }
      const layers = sortedCues
        .filter((cue) => cue.startMs < totalMs)
        .map((cue) => {
          const canvas = subtitleLayer(
            { ...cue, startMs: Math.max(0, cue.startMs), endMs: Math.min(totalMs, cue.endMs) },
            dimensions.width,
            dimensions.height,
            subStyle
          )
          const dataUrl = canvas.toDataURL('image/png')
          return {
            dataBase64: dataUrl.slice(dataUrl.indexOf(',') + 1),
            startMs: Math.max(0, cue.startMs),
            endMs: Math.min(totalMs, cue.endMs)
          }
        })
      let musicPayload: Record<string, unknown> | undefined
      if (music) {
        const buffer = new Uint8Array(await music.file.arrayBuffer())
        const ext = music.file.name.toLowerCase().split('.').pop() || 'mp3'
        musicPayload = {
          dataBase64: bytesToBase64(buffer),
          ext,
          volume: musicVolume,
          fadeInMs: musicFadeIn,
          fadeOutMs: musicFadeOut,
          loop: musicLoop
        }
      }
      setStatus('正在合成视频，请稍候…')
      const result = (await ctx.invoke('media:render-timeline', {
        width: dimensions.width,
        height: dimensions.height,
        fps: 30,
        fit,
        crf,
        audio,
        clips: clips.map((clip) => ({
          mediaId: clip.fileId,
          startMs: clip.image ? 0 : Math.round(clip.trimStartMs),
          durationMs: Math.round(clip.durationMs),
          rate: clip.rate,
          transition: clip.transition,
          overlapMs: Math.round(clip.overlapMs)
        })),
        ...(layers.length ? { layers } : {}),
        ...(musicPayload ? { music: musicPayload } : {}),
        suggestedName: `时间线-${Date.now()}.mp4`
      })) as { cancelled: boolean; path?: string; message?: string }
      if (result.cancelled) {
        setStatus('')
        return
      }
      if (result.message) throw new Error(result.message)
      setStatus(`已导出：${result.path ?? '视频'}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setStatus('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`tl-root${embedded ? ' embedded' : ''}`}>
      {!embedded && (
        <div className="tl-head">
          {onBack && (
            <button type="button" className="tl-btn" onClick={onBack}>
              返回工坊
            </button>
          )}
          <strong>视频时间线</strong>
          <span className="tl-spacer" />
          {onAddImage && (
            <button type="button" className="tl-btn" onClick={onAddImage}>
              添加素材
            </button>
          )}
          {ffmpeg && ffmpeg.state !== 'ready' && (
            <button type="button" className="tl-btn" onClick={() => void installFfmpeg()}>
              {ffmpeg.state === 'downloading' ? `下载 FFmpeg ${Math.round(ffmpeg.progress)}%` : '下载 FFmpeg'}
            </button>
          )}
          <button type="button" className="tl-btn primary" disabled={busy || !clips.length} onClick={() => void doExport()}>
            {busy ? '合成中…' : '导出 MP4'}
          </button>
        </div>
      )}
      <div className="tl-body">
        <div className="tl-left">
          <div className="tl-stage">
            {previewSrc ? (
              previewVideo ? (
                <video src={previewSrc} muted playsInline controls />
              ) : (
                <img src={previewSrc} alt="" />
              )
            ) : (
              <span className="tl-hint">选择或添加照片/视频开始编辑</span>
            )}
            {current && (
              <span className="tl-stage-tag">
                片段 {index + 1}/{clips.length} · {current.name}
              </span>
            )}
          </div>
          <div className="tl-strip">
            {clips.map((clip, i) => (
              <button
                key={clip.id}
                type="button"
                className={`tl-clip${i === index ? ' on' : ''}`}
                title={clip.name}
                onClick={() => setSelected(i)}
              >
                {clip.image ? (
                  <img alt="" src={clip.thumb} />
                ) : (
                  <img alt="" src={clip.thumb} />
                )}
                <b>{i + 1}</b>
                <small>{clip.transition !== 'cut' && i < clips.length - 1 ? `${TRANSITIONS.find(([key]) => key === clip.transition)?.[1]} · ` : ''}{(clip.durationMs / 1000).toFixed(1)}s</small>
              </button>
            ))}
          </div>
          <p className="tl-hint">
            总时长 {(totalMs / 1000).toFixed(2)} 秒 · 输出 {dimensions.width} × {dimensions.height} · 30 fps
            {status ? ` · ${status}` : ''}
            {error ? ` · ${error}` : ''}
          </p>
        </div>
        <div className="tl-side">
          {current && (
            <div className="tl-group">
              <span className="tl-label">片段 {index + 1} · {current.name}</span>
              <div className="tl-row">
                <button type="button" className="tl-pill" disabled={index === 0} onClick={() => moveClip(-1)}>前移</button>
                <button type="button" className="tl-pill" disabled={index >= clips.length - 1} onClick={() => moveClip(1)}>后移</button>
                <button type="button" className="tl-pill" disabled={clips.length >= 72} onClick={duplicateClip}>复制</button>
                <button type="button" className="tl-pill" disabled={clips.length <= 1} onClick={removeClip}>删除</button>
              </div>
              {!current.image && (
                <>
                  <label className="tl-row">
                    <span className="tl-hint">裁切起点 (ms)</span>
                    <input
                      type="number"
                      min={0}
                      max={Math.max(0, current.sourceDurationMs - 100)}
                      step={100}
                      value={current.trimStartMs}
                      onChange={(event) => {
                        const trimStartMs = Math.max(0, Math.min(Math.max(0, current.sourceDurationMs - 100), Math.round(Number(event.target.value) || 0)))
                        const remaining = current.sourceDurationMs > 0 ? Math.max(100, Math.round((current.sourceDurationMs - trimStartMs) / current.rate)) : current.durationMs
                        updateClip(current.id, { trimStartMs, durationMs: remaining })
                      }}
                    />
                    <span className="tl-hint">原片 {(current.sourceDurationMs / 1000).toFixed(1)}s</span>
                  </label>
                  <label className="tl-row">
                    <span className="tl-hint">片段倍速</span>
                    <input
                      type="number"
                      min={0.25}
                      max={4}
                      step={0.25}
                      value={current.rate}
                      onChange={(event) => {
                        const rate = Math.max(0.25, Math.min(4, Number(event.target.value) || 1))
                        const remaining = current.sourceDurationMs > 0 ? Math.max(100, Math.round((current.sourceDurationMs - current.trimStartMs) / rate)) : current.durationMs
                        updateClip(current.id, { rate, durationMs: remaining })
                      }}
                    />
                  </label>
                </>
              )}
              <label className="tl-row">
                <span className="tl-hint">片段时长 (ms)</span>
                <input
                  type="number"
                  min={100}
                  max={3600000}
                  step={100}
                  value={current.durationMs}
                  onChange={(event) => updateClip(current.id, { durationMs: Math.max(100, Math.min(3600000, Math.round(Number(event.target.value) || 100))) })}
                />
                {current.image && (
                  <button type="button" className="tl-pill" onClick={applyPhotoDuration}>应用到所有照片</button>
                )}
              </label>
              {index < clips.length - 1 && (
                <>
                  <div className="tl-row">
                    <span className="tl-hint">转场</span>
                    <select value={current.transition} onChange={(event) => updateClip(current.id, { transition: event.target.value })}>
                      {TRANSITIONS.map(([key, label]) => (
                        <option key={key} value={key}>{label}</option>
                      ))}
                    </select>
                    {current.transition !== 'cut' && (
                      <>
                        <span className="tl-hint">重叠</span>
                        <input
                          type="number"
                          min={100}
                          max={5000}
                          step={100}
                          value={current.overlapMs}
                          onChange={(event) => updateClip(current.id, { overlapMs: Math.max(100, Math.min(5000, Math.round(Number(event.target.value) || 100))) })}
                        />
                        <span className="tl-hint">ms</span>
                      </>
                    )}
                  </div>
                  <div className="tl-row">
                    <button
                      type="button"
                      className="tl-pill"
                      onClick={() => {
                        const transition = current.transition
                        const overlapMs = current.overlapMs
                        setClips((prev) => prev.map((clip) => ({ ...clip, transition, overlapMs })))
                      }}
                    >
                      应用到全部转场
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          <div className="tl-group">
            <span className="tl-label">字幕 · {cues.length} 条</span>
            <div className="tl-row">
              <button type="button" className="tl-pill" onClick={addCue}>添加字幕</button>
              <button type="button" className="tl-pill" onClick={() => srtRef.current?.click()}>导入 SRT</button>
              <button type="button" className="tl-pill" disabled={!cues.length} onClick={exportSrt}>导出 SRT</button>
              <input
                ref={srtRef}
                type="file"
                accept=".srt"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) void importSrt(file)
                }}
              />
            </div>
            {cues.length > 0 && (
              <div className="tl-row">
                <span className="tl-hint">字号</span>
                <input type="range" min={2} max={12} step={0.5} value={subStyle.size} onChange={(event) => setSubStyle((prev) => ({ ...prev, size: Number(event.target.value) }))} />
                <span className="tl-hint">{subStyle.size}%</span>
                <span className="tl-hint">纵向</span>
                <input type="range" min={5} max={95} step={1} value={subStyle.y} onChange={(event) => setSubStyle((prev) => ({ ...prev, y: Number(event.target.value) }))} />
                <span className="tl-hint">{subStyle.y}%</span>
              </div>
            )}
            {cues.length > 0 && (
              <div className="tl-row">
                <select value={subStyle.font} onChange={(event) => setSubStyle((prev) => ({ ...prev, font: event.target.value }))}>
                  {SUB_FONTS.map((font) => (
                    <option key={font} value={font}>{font}</option>
                  ))}
                </select>
                <input type="color" aria-label="字幕颜色" value={subStyle.color} onChange={(event) => setSubStyle((prev) => ({ ...prev, color: event.target.value }))} />
                <span className="tl-hint">描边</span>
                <input type="color" aria-label="描边颜色" value={subStyle.stroke} onChange={(event) => setSubStyle((prev) => ({ ...prev, stroke: event.target.value }))} />
                <span className="tl-hint">底栏</span>
                <input type="color" aria-label="字幕底色" value={subStyle.background} onChange={(event) => setSubStyle((prev) => ({ ...prev, background: event.target.value }))} />
                <input type="range" min={0} max={100} value={subStyle.alpha} onChange={(event) => setSubStyle((prev) => ({ ...prev, alpha: Number(event.target.value) }))} />
              </div>
            )}
            {cues.map((cue, i) => (
              <div
                key={cue.id}
                className={`tl-cue${selectedCue === cue.id ? ' on' : ''}`}
                onClick={() => setSelectedCue(cue.id)}
              >
                <div className="tl-row">
                  <span className="tl-hint">#{i + 1}</span>
                  <input
                    type="number"
                    min={0}
                    max={Math.max(0, totalMs - 1)}
                    step={100}
                    value={cue.startMs}
                    style={{ width: 78 }}
                    onChange={(event) => updateCue(cue.id, { startMs: Math.max(0, Math.min(totalMs - 1, Math.round(Number(event.target.value) || 0))) })}
                  />
                  <span className="tl-hint">→</span>
                  <input
                    type="number"
                    min={cue.startMs + 1}
                    max={Math.max(totalMs, cue.startMs + 1)}
                    step={100}
                    value={cue.endMs}
                    style={{ width: 78 }}
                    onChange={(event) => updateCue(cue.id, { endMs: Math.max(cue.startMs + 1, Math.round(Number(event.target.value) || cue.startMs + 1)) })}
                  />
                  <button type="button" className="tl-pill" onClick={() => removeCue(cue.id)}>删</button>
                </div>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={cue.text}
                  onChange={(event) => updateCue(cue.id, { text: event.target.value })}
                />
              </div>
            ))}
            <p className="tl-hint">支持手动编写或导入 UTF-8 SRT（每条最多 300 字，最多 500 条）；导出 MP4 时字幕绘入画面，导出 SRT 保留完整时间。字幕使用统一字体与样式，可按段调整位置、字号和颜色。</p>
          </div>
          <div className="tl-group">
            <span className="tl-label">配乐</span>
            <div className="tl-row">
              <button type="button" className="tl-pill" onClick={() => musicRef.current?.click()}>
                {music ? '替换配乐' : '导入配乐'}
              </button>
              <input
                ref={musicRef}
                type="file"
                accept=".mp3,.wav,.m4a,.flac"
                hidden
                onChange={(event) => {
                  chooseMusic(event.target.files?.[0])
                  event.target.value = ''
                }}
              />
              {music && <span className="tl-hint">{music.name}</span>}
              {music && <button type="button" className="tl-pill" onClick={() => setMusic(null)}>移除</button>}
            </div>
            {music && (
              <>
                <label className="tl-row">
                  <span className="tl-hint">音量 {musicVolume}%</span>
                  <input type="range" min={0} max={100} value={musicVolume} onChange={(event) => setMusicVolume(Number(event.target.value))} />
                </label>
                <label className="tl-row">
                  <span className="tl-hint">淡入 (ms)</span>
                  <input type="number" min={0} max={60000} step={100} value={musicFadeIn} onChange={(event) => setMusicFadeIn(Math.max(0, Math.min(60000, Math.round(Number(event.target.value) || 0))))} />
                  <span className="tl-hint">淡出 (ms)</span>
                  <input type="number" min={0} max={60000} step={100} value={musicFadeOut} onChange={(event) => setMusicFadeOut(Math.max(0, Math.min(60000, Math.round(Number(event.target.value) || 0))))} />
                </label>
                <label className="tl-row">
                  <input type="checkbox" checked={musicLoop} onChange={(event) => setMusicLoop(event.target.checked)} />
                  <span className="tl-hint">自动循环配乐</span>
                </label>
              </>
            )}
            <p className="tl-hint">支持 MP3、WAV、M4A、FLAC，单个文件上限 128 MiB；配乐不会保存到模板，导出时混入成片。</p>
          </div>
          <div className="tl-group">
            <span className="tl-label">视频导出</span>
            <div className="tl-row">
              <button type="button" className={`tl-pill${orientation === 'landscape' ? ' on' : ''}`} onClick={() => setOrientation('landscape')}>横屏 16:9</button>
              <button type="button" className={`tl-pill${orientation === 'portrait' ? ' on' : ''}`} onClick={() => setOrientation('portrait')}>竖屏 9:16</button>
              <button type="button" className={`tl-pill${orientation === 'square' ? ' on' : ''}`} onClick={() => setOrientation('square')}>方形 1:1</button>
            </div>
            <div className="tl-row">
              <button type="button" className={`tl-pill${fit === 'contain' ? ' on' : ''}`} onClick={() => setFit('contain')}>完整留边</button>
              <button type="button" className={`tl-pill${fit === 'cover' ? ' on' : ''}`} onClick={() => setFit('cover')}>铺满裁切</button>
            </div>
            <label className="tl-row">
              <span className="tl-hint">压缩强度 (CRF) {crf}</span>
              <input type="range" min={18} max={35} step={1} value={crf} onChange={(event) => setCrf(Number(event.target.value))} />
            </label>
            <label className="tl-row">
              <input type="checkbox" checked={audio} onChange={(event) => setAudio(event.target.checked)} />
              <span className="tl-hint">保留视频原声</span>
            </label>
            <div className="tl-row">
              <button type="button" className="tl-btn primary" disabled={busy || !clips.length} onClick={() => void doExport()}>
                {busy ? '合成中…' : '导出 MP4'}
              </button>
              {onAddImage && (
                <button type="button" className="tl-btn" onClick={onAddImage}>
                  添加素材
                </button>
              )}
              {ffmpeg && ffmpeg.state !== 'ready' && (
                <button type="button" className="tl-btn" onClick={() => void installFfmpeg()}>
                  {ffmpeg.state === 'downloading' ? `下载 FFmpeg ${Math.round(ffmpeg.progress)}%` : '下载 FFmpeg'}
                </button>
              )}
            </div>
            <p className="tl-hint">
              输出 H.264 MP4（30 fps，{dimensions.width}×{dimensions.height}）。主轨最多 72 个片段，支持片段裁切、倍速、8 种转场、字幕和配乐；原声重叠处按片段分别混音。
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
