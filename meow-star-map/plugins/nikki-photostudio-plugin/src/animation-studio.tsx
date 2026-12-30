import { useEffect, useMemo, useRef, useState } from 'react'
import { bytesToBase64, encodeAnimatedWebp, encodeGif, type AnimFrame } from './anim-encode'
import { ensureStyle, loadImage, loadVideoFrame, type MediaFile, type PluginContext } from './shared'
import { editFor, hasImageEdit, renderEdited, type PhotoEdit } from './photo-edit'

declare const MSM_HOST: {
  sdk: {
    photoUrl(filePath: string): string
    thumbnailUrl(filePath: string, quality?: 'low' | 'standard' | 'high'): string
  }
}

const STYLE_ID = 'msm-photostudio-animation-style'
const STYLES = `
.an-root{display:flex;flex-direction:column;height:100%;min-height:0;color:var(--text-primary);padding:12px 16px 14px;gap:10px}
.an-root.embedded{padding:0;flex:1;width:100%;min-width:0}
.an-head{display:flex;align-items:center;gap:8px;flex:none}
.an-head strong{font-size:13px}
.an-spacer{flex:1}
.an-btn{height:30px;padding:0 12px;border:1px solid var(--divider);border-radius:var(--radius-sm);background:var(--bg-secondary);color:var(--text-primary);font:inherit;font-size:12px;cursor:pointer}
.an-btn.primary{background:var(--accent);border-color:transparent;color:#fff;font-weight:600}
.an-btn:disabled{opacity:.45;cursor:default}
.an-body{display:flex;gap:14px;flex:1;min-height:0}
.an-left{flex:1;min-width:0;display:flex;flex-direction:column;gap:10px;min-height:0}
.an-stage{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;border:1px solid var(--divider);border-radius:12px;background:var(--bg-secondary);overflow:hidden;position:relative}
.an-stage canvas{max-width:100%;max-height:100%;object-fit:contain;display:block}
.an-foot{display:flex;align-items:center;gap:8px;flex:none;font-size:12px;color:var(--text-secondary);flex-wrap:wrap}
.an-strip{display:flex;gap:6px;overflow-x:auto;padding:4px 2px 8px;flex:none}
.an-frame{position:relative;flex:0 0 auto;width:68px;padding:0;border:2px solid transparent;border-radius:9px;background:var(--bg-secondary);color:inherit;font:inherit;cursor:pointer;overflow:hidden;text-align:center}
.an-frame.on{border-color:var(--accent)}
.an-frame img{display:block;width:100%;height:64px;object-fit:cover;background:#111}
.an-frame b{position:absolute;left:4px;top:4px;padding:0 4px;border-radius:5px;background:rgba(0,0,0,.55);color:#fff;font-size:10px}
.an-frame small{display:block;font-size:10px;padding:2px 0;color:var(--text-secondary)}
.an-side{width:320px;flex:none;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:12px;padding-right:4px}
.an-group{display:flex;flex-direction:column;gap:6px;padding:10px;border:1px solid var(--divider);border-radius:10px;background:var(--bg-secondary)}
.an-group>span.an-label{font-size:11px;color:var(--text-secondary)}
.an-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.an-row input[type=number],.an-row input[type=text],.an-row select{height:28px;min-width:0;border:1px solid var(--divider);border-radius:7px;background:var(--bg-primary);color:var(--text-primary);font:inherit;font-size:12px;padding:0 8px}
.an-pill{height:26px;padding:0 10px;border:1px solid var(--divider);border-radius:999px;background:transparent;color:var(--text-secondary);font:inherit;font-size:11px;cursor:pointer}
.an-pill.on{background:var(--accent);border-color:transparent;color:#fff;font-weight:600}
.an-hint{margin:0;font-size:11px;line-height:1.6;color:var(--text-secondary)}
`

interface FrameItem {
  id: string
  source: CanvasImageSource
  width: number
  height: number
  delay: number
  thumb: string
  label: string
}

interface DecodedFrame {
  source: CanvasImageSource
  width: number
  height: number
  delay: number
  thumb: string
  label: string
}

const MAX_FRAMES = 480
const EDGES = [480, 800, 1200, 1920]

const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

function thumbFromCanvas(source: CanvasImageSource, width: number, height: number): string {
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 68 / Math.max(width, height, 1))
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.72)
}

interface ImageDecoderLike {
  tracks: {
    ready: Promise<void>
    selectedTrack: { frameCount?: number; animated?: boolean } | null
  }
  decode(options: { frameIndex: number }): Promise<{ image: VideoFrame }>
  close?(): void
}

type ImageDecoderCtor = new (init: { data: ArrayBuffer; type: string }) => ImageDecoderLike

async function decodeAnimatedFile(
  url: string,
  ext: string
): Promise<DecodedFrame[] | null> {
  const Ctor = (window as unknown as { ImageDecoder?: ImageDecoderCtor }).ImageDecoder
  if (!Ctor) return null
  try {
    const response = await fetch(url)
    if (!response.ok) return null
    const data = await response.arrayBuffer()
    const decoder = new Ctor({ data, type: ext === 'gif' ? 'image/gif' : 'image/webp' })
    await decoder.tracks.ready
    const track = decoder.tracks.selectedTrack
    const count = Math.max(1, Math.min(MAX_FRAMES, Number(track?.frameCount) || 1))
    if (count <= 1 && !track?.animated) {
      decoder.close?.()
      return null
    }
    const frames: DecodedFrame[] = []
    for (let i = 0; i < count; i++) {
      const { image } = await decoder.decode({ frameIndex: i })
      const w = image.displayWidth || image.codedWidth || 1
      const h = image.displayHeight || image.codedHeight || 1
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, 1024 / Math.max(w, h))
      canvas.width = Math.max(1, Math.round(w * scale))
      canvas.height = Math.max(1, Math.round(h * scale))
      canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height)
      const delay = Math.max(10, Math.round((Number(image.duration) || 100000) / 1000))
      const thumb = thumbFromCanvas(canvas, canvas.width, canvas.height)
      frames.push({ source: canvas, width: canvas.width, height: canvas.height, delay, thumb, label: `第 ${i + 1} 帧` })
      image.close?.()
    }
    decoder.close?.()
    return frames
  } catch {
    return null
  }
}

function outputSize(ratio: number, edge: number): { width: number; height: number } {
  if (ratio >= 1) return { width: edge, height: Math.max(1, Math.round(edge / ratio)) }
  return { width: Math.max(1, Math.round(edge * ratio)), height: edge }
}

function composeFrame(
  item: FrameItem,
  width: number,
  height: number,
  fit: 'contain' | 'cover',
  background: string | null
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  if (background) {
    ctx.fillStyle = background
    ctx.fillRect(0, 0, width, height)
  }
  const scale = (fit === 'cover' ? Math.max : Math.min)(width / item.width, height / item.height)
  const w = item.width * scale
  const h = item.height * scale
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(item.source, (width - w) / 2, (height - h) / 2, w, h)
  return canvas
}

export function AnimationStudio({
  ctx,
  files,
  edits,
  onBack,
  onAddImage,
  embedded = false
}: {
  ctx: PluginContext
  files: MediaFile[]
  edits?: Record<number, PhotoEdit>
  onBack?(): void
  onAddImage?(): void
  embedded?: boolean
}) {
  useEffect(() => {
    ensureStyle(STYLE_ID, STYLES)
  }, [])
  const [frames, setFrames] = useState<FrameItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [loop, setLoop] = useState(0)
  const [fit, setFit] = useState<'contain' | 'cover'>('contain')
  const [background, setBackground] = useState('#ffffff')
  const [transparent, setTransparent] = useState(false)
  const [edge, setEdge] = useState(1200)
  const [format, setFormat] = useState<'gif' | 'webp'>('gif')
  const [quality, setQuality] = useState(88)
  const [reloadKey, setReloadKey] = useState(0)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const playRef = useRef({ index: 0, cycles: 0 })
  const [playIndex, setPlayIndex] = useState(0)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    setPlaying(false)
    setSelected(0)
    setPlayIndex(0)
    const load = async (): Promise<void> => {
      const rows: FrameItem[] = []
      for (const file of files.slice(0, MAX_FRAMES)) {
        if (!alive) return
        if (file.fileType === 'video') {
          const image = await loadVideoFrame(MSM_HOST.sdk.photoUrl(file.filePath))
          rows.push({
            id: uid(),
            source: image,
            width: image.naturalWidth,
            height: image.naturalHeight,
            delay: 100,
            thumb: thumbFromCanvas(image, image.naturalWidth, image.naturalHeight),
            label: file.fileName
          })
          continue
        }
        const ext = (file.fileName.split('.').pop() || '').toLowerCase()
        if (ext === 'gif' || ext === 'webp') {
          const decoded = await decodeAnimatedFile(MSM_HOST.sdk.photoUrl(file.filePath), ext)
          if (decoded && decoded.length > 1) {
            for (const frame of decoded) {
              if (rows.length >= MAX_FRAMES) break
              rows.push({
                id: uid(),
                source: frame.source,
                width: frame.width,
                height: frame.height,
                delay: frame.delay,
                thumb: frame.thumb,
                label: `${file.fileName} · ${frame.label}`
              })
            }
            continue
          }
        }
        const image = await loadImage(MSM_HOST.sdk.photoUrl(file.filePath))
        const edit = edits ? editFor(edits, file.id) : null
        if (edit && hasImageEdit(edit)) {
          try {
            const rendered = renderEdited(image, edit, 1600)
            rows.push({
              id: uid(),
              source: rendered,
              width: rendered.width,
              height: rendered.height,
              delay: 500,
              thumb: thumbFromCanvas(rendered, rendered.width, rendered.height),
              label: `${file.fileName} · 已应用编辑`
            })
            continue
          } catch {
            /* 编辑渲染失败时退回原图 */
          }
        }
        rows.push({
          id: uid(),
          source: image,
          width: image.naturalWidth,
          height: image.naturalHeight,
          delay: 500,
          thumb: MSM_HOST.sdk.thumbnailUrl(file.thumbnailPath ?? file.filePath, 'low'),
          label: file.fileName
        })
      }
      if (!alive) return
      setFrames(rows)
      setLoading(false)
    }
    void load().catch((err) => {
      if (!alive) return
      setError(err instanceof Error ? err.message : String(err))
      setLoading(false)
    })
    return () => {
      alive = false
    }
  }, [files, reloadKey, edits])

  const ratio = useMemo(() => {
    const first = frames[0]
    if (!first) return 1
    return first.width / Math.max(1, first.height)
  }, [frames])
  const dims = useMemo(() => outputSize(ratio, edge), [ratio, edge])
  const index = Math.max(0, Math.min(frames.length - 1, selected))
  const current = frames[index]
  const displayFrame = playing ? frames[Math.max(0, Math.min(frames.length - 1, playIndex))] : current
  const totalDelay = useMemo(() => {
    const sum = frames.reduce((total, frame) => total + Math.max(10, Math.round(frame.delay / speed)), 0)
    return sum
  }, [frames, speed])

  // 预览画布
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !displayFrame) return
    let cancelled = false
    const previewEdge = 960
    const previewDims = outputSize(ratio, Math.min(previewEdge, Math.max(dims.width, dims.height)))
    const draw = (): void => {
      if (cancelled) return
      if (canvas.width !== previewDims.width || canvas.height !== previewDims.height) {
        canvas.width = previewDims.width
        canvas.height = previewDims.height
      }
      const ctx2d = canvas.getContext('2d')
      if (!ctx2d) return
      const composed = composeFrame(displayFrame, previewDims.width, previewDims.height, fit, transparent ? null : background)
      ctx2d.clearRect(0, 0, canvas.width, canvas.height)
      ctx2d.drawImage(composed, 0, 0)
    }
    const raf = requestAnimationFrame(draw)
    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
    }
  }, [displayFrame, dims.width, dims.height, fit, background, transparent, ratio])

  // 播放
  useEffect(() => {
    if (!playing || frames.length < 1) return
    playRef.current = { index: index, cycles: 0 }
    let timer = 0
    let alive = true
    const tick = (): void => {
      if (!alive) return
      const state = playRef.current
      const frame = frames[state.index]
      const delay = Math.max(10, Math.round(frame.delay / speed))
      setPlayIndex(state.index)
      timer = window.setTimeout(() => {
        if (!alive) return
        state.index += 1
        if (state.index >= frames.length) {
          state.index = 0
          state.cycles += 1
          if (loop > 0 && state.cycles >= loop) {
            setPlaying(false)
            setPlayIndex(index)
            return
          }
        }
        tick()
      }, delay)
    }
    tick()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [playing, frames, speed, loop])

  const updateFrame = (target: number, patch: Partial<FrameItem>): void => {
    setFrames((prev) => prev.map((frame, i) => (i === target ? { ...frame, ...patch } : frame)))
  }
  const moveFrame = (from: number, to: number): void => {
    if (to < 0 || to >= frames.length) return
    setFrames((prev) => {
      const next = prev.slice()
      const [item] = next.splice(from, 1)
      next.splice(to, 0, item)
      return next
    })
    setSelected(to)
  }
  const duplicateFrame = (): void => {
    if (!current || frames.length >= MAX_FRAMES) return
    setFrames((prev) => [...prev.slice(0, index + 1), { ...current, id: uid() }, ...prev.slice(index + 1)])
    setSelected(index + 1)
  }
  const deleteFrame = (): void => {
    if (!current || frames.length <= 1) return
    setFrames((prev) => prev.filter((_, i) => i !== index))
    setSelected(Math.max(0, index - 1))
  }
  const reverseFrames = (): void => {
    setFrames((prev) => prev.slice().reverse())
    setSelected(0)
  }

  const doExport = async (target: 'gif' | 'webp'): Promise<void> => {
    if (busy || !frames.length) return
    if (frames.length < 2) {
      setError('动图需要至少 2 帧；可复制当前帧或添加更多照片')
      return
    }
    if (target === 'gif' && dims.width * dims.height * frames.length > 80_000_000) {
      setError('GIF 总像素过大，请降低输出长边或减少帧数，或改用动态 WebP')
      return
    }
    if (target === 'webp' && dims.width * dims.height * frames.length > 480_000_000) {
      setError('动图总像素过大，请降低输出长边或减少帧数')
      return
    }
    setBusy(true)
    setError('')
    setStatus(`正在编码 ${frames.length} 帧 ${target === 'gif' ? 'GIF' : 'WebP'}…`)
    try {
      const animFrames: AnimFrame[] = frames.map((frame) => ({
        canvas: composeFrame(frame, dims.width, dims.height, fit, transparent ? null : background),
        delay: Math.max(10, Math.min(655350, Math.round(frame.delay / speed)))
      }))
      const bytes =
        target === 'gif'
          ? encodeGif(animFrames, loop)
          : await encodeAnimatedWebp(animFrames, { quality, loop })
      const base64 = bytesToBase64(bytes)
      const name = `动图-${Date.now()}.${target === 'gif' ? 'gif' : 'webp'}`
      const result = (await ctx.invoke('media:save-image', {
        suggestedName: name,
        mimeType: target === 'gif' ? 'image/gif' : 'image/webp',
        dataBase64: base64
      })) as { cancelled: boolean; path?: string }
      setStatus(result.cancelled ? '' : `已保存：${result.path ?? name}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setStatus('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`an-root${embedded ? ' embedded' : ''}`}>
      {!embedded && (
        <div className="an-head">
          {onBack && (
            <button type="button" className="an-btn" onClick={onBack}>
              返回工坊
            </button>
          )}
          <strong>动图工坊</strong>
          <span className="an-spacer" />
          {onAddImage && (
            <button type="button" className="an-btn" onClick={onAddImage}>
              添加图片
            </button>
          )}
          <button type="button" className="an-btn" disabled={loading || busy} onClick={() => setReloadKey((n) => n + 1)}>
            重建帧序
          </button>
          <button type="button" className="an-btn primary" disabled={loading || busy || !frames.length} onClick={() => void doExport(format)}>
            {busy ? '导出中…' : `导出 ${format === 'gif' ? 'GIF' : 'WebP'}`}
          </button>
        </div>
      )}
      <div className="an-body">
        <div className="an-left">
          <div className="an-stage">
            {loading ? (
              <span className="an-hint">正在读取帧…</span>
            ) : current ? (
              <canvas ref={canvasRef} />
            ) : (
              <span className="an-hint">请选择照片或 GIF / 动态 WebP 开始制作动图</span>
            )}
          </div>
          <div className="an-foot">
            <button type="button" className="an-btn" disabled={!frames.length} onClick={() => setPlaying((prev) => !prev)}>
              {playing ? '停止播放' : '播放'}
            </button>
            <span>
              {index + 1} / {frames.length} 帧 · {(totalDelay / 1000).toFixed(2)} 秒
            </span>
            <span>
              {dims.width} × {dims.height}
            </span>
            {status && <span>{status}</span>}
            {error && <span style={{ color: 'var(--danger,#e5484d)' }}>{error}</span>}
          </div>
          <div className="an-strip">
            {frames.map((frame, i) => (
              <button
                key={frame.id}
                type="button"
                className={`an-frame${i === index ? ' on' : ''}`}
                title={frame.label}
                onClick={() => {
                  setPlaying(false)
                  setSelected(i)
                }}
              >
                <img alt="" src={frame.thumb} />
                <b>{i + 1}</b>
                <small>{Math.max(10, Math.round(frame.delay / speed))} ms</small>
              </button>
            ))}
          </div>
          <p className="an-hint">
            支持多张照片逐张成帧，也支持展开 GIF / 动态 WebP 的原始帧（最多 {MAX_FRAMES} 帧）。拖动时间轴帧序可重排，导出前可逐帧调整时长。
          </p>
        </div>
        <div className="an-side">
          <div className="an-group">
            <span className="an-label">导出格式与质量</span>
            <div className="an-row">
              <button type="button" className={`an-pill${format === 'gif' ? ' on' : ''}`} onClick={() => setFormat('gif')}>
                GIF
              </button>
              <button type="button" className={`an-pill${format === 'webp' ? ' on' : ''}`} onClick={() => setFormat('webp')}>
                动态 WebP
              </button>
            </div>
            {format === 'webp' && (
              <label className="an-row">
                <span className="an-hint">画质</span>
                <input type="range" min={1} max={100} value={quality} onChange={(event) => setQuality(Number(event.target.value))} />
                <span className="an-hint">{quality}%</span>
              </label>
            )}
            <div className="an-row">
              <span className="an-hint">输出长边</span>
              {EDGES.map((value) => (
                <button key={value} type="button" className={`an-pill${edge === value ? ' on' : ''}`} onClick={() => setEdge(value)}>
                  {value}
                </button>
              ))}
            </div>
            <div className="an-row">
              <button type="button" className={`an-pill${fit === 'contain' ? ' on' : ''}`} onClick={() => setFit('contain')}>
                完整显示
              </button>
              <button type="button" className={`an-pill${fit === 'cover' ? ' on' : ''}`} onClick={() => setFit('cover')}>
                铺满裁切
              </button>
            </div>
            <div className="an-row">
              <button type="button" className={`an-pill${transparent ? ' on' : ''}`} onClick={() => setTransparent((prev) => !prev)}>
                透明背景
              </button>
              {!transparent && (
                <input type="color" aria-label="背景颜色" value={background} onChange={(event) => setBackground(event.target.value)} />
              )}
            </div>
          </div>
          <div className="an-group">
            <span className="an-label">播放与时长</span>
            <label className="an-row">
              <span className="an-hint">倍速</span>
              <input type="range" min={0.1} max={8} step={0.1} value={speed} onChange={(event) => setSpeed(Number(event.target.value))} />
              <span className="an-hint">{speed.toFixed(1)}×</span>
            </label>
            <label className="an-row">
              <span className="an-hint">循环次数</span>
              <input type="number" min={0} max={65535} value={loop} onChange={(event) => setLoop(Math.max(0, Math.min(65535, Math.round(Number(event.target.value) || 0))))} />
              <span className="an-hint">0 表示无限循环</span>
            </label>
            <div className="an-row">
              <span className="an-hint">统一时长</span>
              <input
                type="number"
                min={10}
                max={655350}
                defaultValue={500}
                id="an-all-delay"
              />
              <button
                type="button"
                className="an-pill"
                onClick={() => {
                  const input = document.getElementById('an-all-delay') as HTMLInputElement | null
                  const value = Math.max(10, Math.min(655350, Math.round(Number(input?.value) || 500)))
                  setFrames((prev) => prev.map((frame) => ({ ...frame, delay: value })))
                }}
              >
                应用到所有帧
              </button>
            </div>
          </div>
          {current && (
            <div className="an-group">
              <span className="an-label">
                第 {index + 1} 帧 · {current.label}
              </span>
              <label className="an-row">
                <span className="an-hint">本帧时长 (ms)</span>
                <input
                  type="number"
                  min={10}
                  max={655350}
                  value={current.delay}
                  onChange={(event) => {
                    const delay = Math.max(10, Math.min(655350, Math.round(Number(event.target.value) || 10)))
                    updateFrame(index, { delay })
                  }}
                />
              </label>
              <div className="an-row">
                <button type="button" className="an-pill" disabled={index === 0} onClick={() => moveFrame(index, index - 1)}>
                  前移
                </button>
                <button type="button" className="an-pill" disabled={index >= frames.length - 1} onClick={() => moveFrame(index, index + 1)}>
                  后移
                </button>
                <button type="button" className="an-pill" disabled={frames.length >= MAX_FRAMES} onClick={duplicateFrame}>
                  复制帧
                </button>
                <button type="button" className="an-pill" disabled={frames.length <= 1} onClick={deleteFrame}>
                  删除帧
                </button>
                <button type="button" className="an-pill" onClick={reverseFrames}>
                  倒序
                </button>
              </div>
            </div>
          )}
          <div className="an-group">
            <span className="an-label">导出 / 刷新</span>
            <div className="an-row">
              <button
                type="button"
                className="an-btn primary"
                disabled={loading || busy || !frames.length}
                onClick={() => void doExport(format)}
              >
                {busy ? '导出中…' : `导出 ${format === 'gif' ? 'GIF' : 'WebP'}（${dims.width}×${dims.height}）`}
              </button>
              <button type="button" className="an-btn" disabled={loading || busy} onClick={() => setReloadKey((n) => n + 1)}>
                重建帧序
              </button>
            </div>
            <p className="an-hint">多张照片会应用当前编辑草稿；出现新素材或编辑更新后可点「重建帧序」。</p>
          </div>
        </div>
      </div>
    </div>
  )
}
