import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  DEFAULT_CAPTION_FIELDS,
  DEFAULT_EDIT,
  EDIT_BANDS,
  EDIT_CHANNELS,
  EDIT_FAMILIES,
  CLASSIC_PRESETS,
  bloomStrength,
  curveValues,
  extractPalette,
  hasHsl,
  presetName,
  renderEdited,
  type CaptionField,
  type CurveChannel,
  type EditBand,
  type FrameOptions,
  type FrameStyle,
  type PhotoEdit
} from './photo-edit'
import {
  DEFAULT_LIP_COLOR,
  MAX_PORTRAITS,
  PORTRAIT_CONTROLS,
  PORTRAIT_PARTS,
  newPortrait,
  portraitDefaults,
  type FaceBox,
  type PortraitLayer,
  type PortraitPart
} from './portrait'
import {
  applyEffectsParams,
  applyFrameParams,
  applyToneParams,
  makeEffectsParams,
  makeFrameParams,
  makeToneParams,
  parseTemplateText,
  portableTemplate,
  type LibraryTemplate
} from './library'
import {
  SHARE_SIZES,
  validOutput,
  type ShareOutput
} from './share'
import {
  EFFECT_GROUPS,
  EFFECT_TYPES,
  MAX_EFFECTS,
  newEffect,
  type EffectLayer
} from './photo-effects'
import {
  analyzeSource,
  AUTO_MODES,
  enhancedTone,
  type AutoMode,
  type SourceAnalysis,
  type ToneAuto
} from './photo-analysis'
import {
  basisOf,
  type LocalEdits,
  type LocalLayer
} from './mask'
import {
  ensureStyle,
  sourceHeight,
  sourceWidth,
  type ExportFormat,
  type MediaFile,
  type PhotoSource
} from './shared'

declare const MSM_HOST: {
  sdk: {
    thumbnailUrl(filePath: string, quality?: 'low' | 'standard' | 'high'): string
  }
}

export type EditTab =
  | 'tone'
  | 'filters'
  | 'color'
  | 'curves'
  | 'crop'
  | 'mask'
  | 'local'
  | 'heal'
  | 'portrait'
  | 'effects'
  | 'frame'

export const EDIT_TABS: Array<{ key: EditTab; label: string }> = [
  { key: 'tone', label: '基础' },
  { key: 'filters', label: '滤镜' },
  { key: 'color', label: '色彩' },
  { key: 'curves', label: '曲线' },
  { key: 'crop', label: '裁切' },
  { key: 'mask', label: '选区' },
  { key: 'local', label: '局部' },
  { key: 'heal', label: '消除' },
  { key: 'portrait', label: '人像' },
  { key: 'effects', label: '特效' },
  { key: 'frame', label: '边框' }
]

export interface PortraitUi {
  activeId: string | null
  drawPart: PortraitPart | null
  setActiveId(id: string | null): void
  setDrawPart(part: PortraitPart | null): void
}

export type MaskTool =
  | { kind: 'protect' }
  | { kind: 'local' }
  | { kind: 'heal' }
  | null

export interface MaskBrush {
  size: number
  erase: boolean
  show: boolean
}

export interface RegionUi {
  tool: MaskTool
  setTool(tool: MaskTool): void
  brush: MaskBrush
  setBrush(brush: MaskBrush): void
  activeLocalId: string | null
  setActiveLocalId(id: string | null): void
  healBefore: boolean
  setHealBefore(value: boolean): void
}

export interface EditPanelAiProps {
  aiBusy: boolean
  aiError: string
  onSegmentSubject(): Promise<{ matte: string; size: number } | null>
  onHeal(): Promise<boolean>
}

const STYLE_ID = 'msm-photostudio-edit-style'
const EDIT_STYLES = `
.ed-tabs{display:flex;flex-wrap:wrap;gap:5px}
.ed-tab{height:26px;padding:0 10px;border:1px solid var(--divider);border-radius:999px;background:transparent;color:var(--text-secondary);font:inherit;font-size:11px;cursor:pointer;transition:background-color .15s,color .15s,border-color .15s}
.ed-tab:hover{background:var(--hover-bg);color:var(--text-primary)}
.ed-tab.on{border-color:transparent;background:var(--accent);color:#fff;font-weight:600}
.ed-level{display:grid;grid-template-columns:58px minmax(0,1fr) 66px;gap:8px;align-items:center;font-size:11px;color:var(--text-secondary)}
.ed-level input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:18px;background:transparent;margin:0}
.ed-level input[type=range]::-webkit-slider-runnable-track{height:4px;border-radius:999px;background:var(--divider)}
.ed-level input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;margin-top:-5px;border-radius:50%;background:var(--accent);box-shadow:0 1px 3px rgba(0,0,0,.28)}
.ed-level input[type=range]:disabled{opacity:.45}
.ed-level .ed-num{width:100%;height:26px;box-sizing:border-box;padding:0 6px;border:1px solid var(--divider);border-radius:8px;background:var(--bg-secondary);color:var(--text-primary);font:inherit;font-size:11px;text-align:right;font-variant-numeric:tabular-nums;outline:none;appearance:textfield;-moz-appearance:textfield}
.ed-level .ed-num:focus{border-color:var(--accent)}
.ed-level .ed-num::-webkit-outer-spin-button,.ed-level .ed-num::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
.ed-row-btns{display:flex;flex-wrap:wrap;gap:6px}
.ed-row-btns .psc-mini{flex:0 1 auto;padding:0 10px}
.ed-hist-row{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:22px}
.ed-hist-row .psc-mini{flex:none;padding:0 10px}
.ed-hist-flags{font-size:10px;font-weight:600;color:var(--accent-deep)}
.ed-hist{display:block;width:100%;height:72px}
.ed-hist-msg{margin:0}
.ed-auto-modes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.ed-auto-btn{height:30px;padding:0 8px;border:1px solid var(--divider);border-radius:8px;background:transparent;color:var(--text-primary);font:inherit;font-size:12px;cursor:pointer;transition:background-color .15s,border-color .15s,color .15s}
.ed-auto-btn:hover:not(:disabled){background:var(--hover-bg)}
.ed-auto-btn.on{border-color:transparent;background:var(--accent-soft);color:var(--accent-deep);font-weight:600}
.ed-auto-btn:disabled{opacity:.45;cursor:default}
.ed-face-error{color:var(--danger)}
.ed-filters{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.ed-filter-wrap{position:relative;display:flex}
.ed-filter-wrap>.ed-filter{flex:1;min-width:0}
.ed-filter-star{position:absolute;top:6px;right:6px;width:22px;height:22px;display:flex;align-items:center;justify-content:center;padding:0;border:none;border-radius:999px;background:rgba(0,0,0,.38);color:#fff;font-size:12px;line-height:1;cursor:pointer;z-index:1}
.ed-filter-star.on{background:var(--accent);color:#fff}
.ed-filter{position:relative;display:flex;flex-direction:column;gap:3px;padding:4px;border:1px solid var(--divider);border-radius:9px;background:transparent;color:var(--text-primary);font:inherit;font-size:11px;cursor:pointer;text-align:left;transition:border-color .15s,background-color .15s}
.ed-saved-item{display:inline-flex;align-items:center;gap:2px;padding-right:2px;border:1px solid var(--divider);border-radius:999px}
.ed-saved-item .ed-pill{border-color:transparent}
.ed-saved-x{width:18px;height:18px;padding:0;border:none;border-radius:999px;background:transparent;color:var(--text-secondary);font:inherit;font-size:12px;line-height:1;cursor:pointer}
.ed-saved-x:hover{background:var(--hover-bg);color:var(--danger,#e5484d)}
.ed-filter:hover{background:var(--hover-bg)}
.ed-filter.on{border-color:var(--accent);background:var(--accent-soft)}
.ed-filter img,.ed-filter .ed-filter-blank{width:100%;height:58px;object-fit:cover;border-radius:6px;display:block;background:var(--bg-secondary)}
.ed-filter span{padding:0 2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ed-swatches{display:flex;flex-wrap:wrap;gap:6px}
.ed-swatch{width:28px;height:28px;padding:0;border:2px solid transparent;border-radius:8px;cursor:pointer;box-shadow:inset 0 0 0 1px rgba(127,127,127,.28)}
.ed-swatch.on{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-soft)}
.ed-ref{display:flex;align-items:center;gap:8px;font-size:11px;color:var(--text-secondary)}
.ed-ref img{width:38px;height:38px;border-radius:7px;object-fit:cover;flex:none}
.ed-ref span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ed-bands{display:flex;gap:5px}
.ed-band{position:relative;width:22px;height:22px;padding:0;border:2px solid transparent;border-radius:999px;cursor:pointer}
.ed-band.on{border-color:var(--text-primary);box-shadow:0 0 0 2px var(--bg-primary) inset}
.ed-band[data-edited="1"]::after{content:'';position:absolute;inset:-4px;border-radius:999px;border:1px solid var(--accent)}
.ed-graph{display:block;width:100%;height:auto;aspect-ratio:1;border:1px solid var(--divider);border-radius:10px;background:var(--bg-secondary);touch-action:none;cursor:crosshair;margin-top:2px}
.ed-curve-numbers{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.ed-curve-numbers label{display:flex;align-items:center;gap:5px;font-size:11px;color:var(--text-secondary)}
.ed-curve-numbers input{width:100%;min-width:0;height:26px;box-sizing:border-box;padding:0 6px;border:1px solid var(--divider);border-radius:8px;background:var(--bg-secondary);color:var(--text-primary);font:inherit;font-size:11px;outline:none}
.ed-fx-list{display:flex;flex-direction:column;gap:5px}
.ed-fx-item{display:flex;align-items:center;gap:6px;height:30px;padding:0 9px;border:1px solid var(--divider);border-radius:8px;background:transparent;color:var(--text-primary);font:inherit;font-size:11px;cursor:pointer;text-align:left}
.ed-fx-item:hover{background:var(--hover-bg)}
.ed-fx-item.on{border-color:transparent;background:var(--accent-soft);color:var(--accent-deep);font-weight:600}
.ed-fx-item .ed-fx-tag{margin-left:auto;font-size:10px;font-weight:400;color:var(--text-tertiary)}
.ed-fx-add{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:5px}
.ed-fx-add button{height:28px;padding:0 2px;border:1px solid var(--divider);border-radius:8px;background:transparent;color:var(--text-primary);font:inherit;font-size:10px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ed-fx-add button:hover:not(:disabled){background:var(--hover-bg)}
.ed-fx-add button:disabled{opacity:.4;cursor:default}
.ed-color-line{display:flex;align-items:center;gap:8px;font-size:11px;color:var(--text-secondary)}
.ed-color-line input[type=color]{width:34px;height:26px;padding:0;border:1px solid var(--divider);border-radius:7px;background:none;cursor:pointer}
.ed-pills{display:flex;flex-wrap:wrap;gap:5px}
.ed-pill{height:26px;padding:0 9px;border:1px solid var(--divider);border-radius:999px;background:transparent;color:var(--text-primary);font:inherit;font-size:11px;cursor:pointer}
.ed-pill:hover{background:var(--hover-bg)}
.ed-pill.on{border-color:transparent;background:var(--accent);color:#fff;font-weight:600}
.ed-pill:disabled{opacity:.45;cursor:default}
.ed-export-formats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}
.ed-export-formats button{height:30px;border:1px solid var(--divider);border-radius:var(--radius-sm);background:transparent;color:var(--text-primary);font:inherit;font-size:12px;cursor:pointer;transition:background-color .15s,border-color .15s}
.ed-export-formats button:hover{background:var(--hover-bg)}
.ed-export-formats button.on{border-color:transparent;background:var(--accent);color:#fff}
.ed-grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:5px}
.ed-grid3 button{height:28px;padding:0 2px;border:1px solid var(--divider);border-radius:8px;background:transparent;color:var(--text-primary);font:inherit;font-size:11px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ed-grid3 button:hover:not(:disabled){background:var(--hover-bg)}
.ed-grid3 button.on{border-color:transparent;background:var(--accent-soft);color:var(--accent-deep);font-weight:600}
.ed-grid3 button:disabled{opacity:.4;cursor:default}
.ed-tag{margin-left:auto;font-size:10px;font-weight:400;color:var(--text-tertiary)}
`

function EditNumber({
  value,
  min,
  max,
  step = 1,
  unit,
  disabled = false,
  onChange
}: {
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  disabled?: boolean
  onChange(value: number): void
}) {
  const [text, setText] = useState(() => String(value))
  const editing = useRef(false)
  useEffect(() => {
    if (!editing.current) setText(String(value))
  }, [value])
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, minWidth: 0 }}>
      <input
        type="number"
        className="ed-num"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={text}
        onFocus={() => {
          editing.current = true
        }}
        onBlur={() => {
          editing.current = false
          setText(String(value))
        }}
        onChange={(event) => {
          setText(event.target.value)
          const parsed = Number(event.target.value)
          if (event.target.value.trim() !== '' && Number.isFinite(parsed)) {
            onChange(Math.min(max, Math.max(min, parsed)))
          }
        }}
      />
      {unit && <span style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>{unit}</span>}
    </span>
  )
}

function Level({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  reset = 0,
  disabled = false,
  tint,
  onChange
}: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  reset?: number
  disabled?: boolean
  tint?: string
  onChange(value: number): void
}) {
  return (
    <div className="ed-level" title={label}>
      <span
        style={{ cursor: 'pointer', userSelect: 'none' }}
        onClick={() => {
          if (!disabled && reset !== value) onChange(reset)
        }}
      >
        {label}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        value={Math.min(max, Math.max(min, value))}
        style={tint ? { background: 'transparent' } : undefined}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <EditNumber value={value} min={min} max={max} step={step} unit={unit} disabled={disabled} onChange={onChange} />
    </div>
  )
}

/* ------------------------------ 基础 / 导出 ------------------------------ */

interface AutoSession {
  base: Partial<ToneAuto>
  mode: AutoMode
  result: Partial<ToneAuto>
}

function TonePanel({
  edit,
  patch,
  source
}: {
  edit: PhotoEdit
  patch(patch: Partial<PhotoEdit>): void
  source?: PhotoSource
}) {
  const [analysis, setAnalysis] = useState<SourceAnalysis | null>(null)
  const [analysisError, setAnalysisError] = useState(false)
  const [power, setPower] = useState(80)
  const [session, setSession] = useState<AutoSession | null>(null)

  useEffect(() => {
    setAnalysis(null)
    setAnalysisError(false)
    if (!source) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      try {
        const result = analyzeSource(source)
        if (!cancelled) setAnalysis(result)
      } catch {
        if (!cancelled) setAnalysisError(true)
      }
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [source])

  const tones = {
    exposure: edit.exposure,
    contrast: edit.contrast,
    saturation: edit.saturation,
    temperature: edit.temperature
  }
  const active =
    session &&
    Object.keys(session.result).every(
      (key) => tones[key as keyof ToneAuto] === session.result[key as keyof ToneAuto]
    )
      ? session
      : null

  const apply = (mode: AutoMode, value: number): void => {
    if (!analysis) return
    const base = active?.mode === mode ? active.base : tones
    const result = enhancedTone(analysis.auto, base, mode, value)
    setSession({ base, mode, result })
    patch(result)
  }

  const bins = analysis?.histogram ?? []
  const peak = Math.max(1, ...bins)

  return (
    <>
      <div className="psc-group">
        <div className="ed-hist-row">
          <span className="psc-label">原图直方图</span>
          {analysis && analysis.flags.length > 0 && (
            <span className="ed-hist-flags">{analysis.flags.join(' · ')}</span>
          )}
        </div>
        {bins.length ? (
          <svg
            className="ed-hist"
            role="img"
            aria-label="原图亮度分布"
            viewBox="0 0 256 62"
            preserveAspectRatio="none"
          >
            {[64, 128, 192].map((x) => (
              <path key={x} d={`M${x},0 V62`} stroke="var(--divider)" />
            ))}
            <path
              d={'M0,62 ' + bins.map((v, i) => `L${i},${61 - Math.sqrt(v / peak) * 59}`).join(' ') + ' L256,62Z'}
              fill="var(--accent)"
              fillOpacity=".38"
              stroke="var(--accent)"
              strokeWidth=".8"
            />
          </svg>
        ) : analysisError ? (
          <p className="psc-hint ed-hist-msg" role="alert">
            无法读取直方图
          </p>
        ) : (
          <p className="psc-hint ed-hist-msg" role="status">
            正在读取亮度分布…
          </p>
        )}
      </div>

      <div className="psc-group">
        <div className="ed-hist-row">
          <span className="psc-label">自动调色</span>
          {active && (
            <button
              type="button"
              className="psc-mini"
              title="还原自动调色"
              onClick={() => {
                if (!analysis) return
                patch(enhancedTone(analysis.auto, active.base, active.mode, 0))
                setSession(null)
              }}
            >
              还原
            </button>
          )}
        </div>
        <div className="ed-auto-modes">
          {AUTO_MODES.map(([key, name]) => (
            <button
              key={key}
              type="button"
              className={`ed-auto-btn${active?.mode === key ? ' on' : ''}`}
              disabled={!analysis}
              onClick={() => apply(key, power)}
            >
              {name}
            </button>
          ))}
        </div>
        <Level
          label="自动强度"
          value={power}
          min={0}
          max={100}
          unit="%"
          reset={80}
          disabled={!analysis}
          onChange={(value) => {
            setPower(value)
            if (active) apply(active.mode, value)
          }}
        />
      </div>

      <div className="psc-group">
        <div className="ed-hist-row">
          <span className="psc-label">光线与色彩</span>
          <button
            type="button"
            className="psc-mini"
            onClick={() => patch({ exposure: 0, contrast: 0, saturation: 0, temperature: 0 })}
          >
            复位
          </button>
        </div>
        <Level label="曝光" value={edit.exposure} min={-3} max={3} step={0.05} unit="EV" onChange={(exposure) => patch({ exposure })} />
        <Level label="对比度" value={edit.contrast} min={-100} max={100} unit="%" onChange={(contrast) => patch({ contrast })} />
        <Level label="饱和度" value={edit.saturation} min={-100} max={100} unit="%" onChange={(saturation) => patch({ saturation })} />
        <Level label="色温" value={edit.temperature} min={-100} max={100} unit="%" onChange={(temperature) => patch({ temperature })} />
      </div>

      <div className="psc-group">
        <div className="ed-hist-row">
          <span className="psc-label">细节</span>
          <button type="button" className="psc-mini" onClick={() => patch({ sharpen: 0, denoise: 0 })}>
            复位
          </button>
        </div>
        <Level label="锐化" value={edit.sharpen} min={0} max={100} unit="%" onChange={(sharpen) => patch({ sharpen })} />
        <Level label="降噪" value={edit.denoise} min={0} max={100} unit="%" onChange={(denoise) => patch({ denoise })} />
      </div>

      <p className="psc-hint">滤镜、曲线、HSL 与特效逐层叠加；关闭或重置后即为原图。</p>
    </>
  )
}

const EXPORT_EDGES = [0, 1080, 1600, 2048, 2560, 3840, 4096, 8192]

export function ShareSizeEditor({
  value,
  onChange,
  video = false
}: {
  value: ShareOutput | null
  onChange(value: ShareOutput | null): void
  video?: boolean
}) {
  const max = video ? 3840 : 6144
  const select = (id: string): void => {
    if (!id) {
      onChange(null)
      return
    }
    if (id === 'custom') {
      onChange({ id, width: value?.width ?? 1080, height: value?.height ?? 1080, fit: value?.fit ?? 'contain' })
      return
    }
    const hit = SHARE_SIZES.find(([key]) => key === id)
    if (!hit) return
    onChange({ id, width: hit[2], height: hit[3], fit: value?.fit ?? 'contain' })
  }
  const commit = (field: 'width' | 'height', raw: string): void => {
    if (!value) return
    const min = 64
    const step = video ? 2 : 1
    let n = Math.round(Number(raw) / step) * step
    if (!Number.isFinite(n)) return
    n = Math.max(min, Math.min(max, n))
    const next: ShareOutput = { ...value, [field]: n }
    if (!validOutput(next, video)) {
      const other = field === 'width' ? 'height' : 'width'
      const limit = video ? 3840 * 2160 : 6144 * 6144
      if (n * next[other] > limit) {
        const maxOther = Math.floor(limit / n / step) * step
        next[other] = Math.max(min, Math.min(max, maxOther))
      }
    }
    onChange(next)
  }
  return (
    <div className="psc-group">
      <span className="psc-label">分享尺寸</span>
      <div className="ed-pills">
        <button type="button" className={`ed-pill${!value ? ' on' : ''}`} onClick={() => select('')}>
          跟随原设置
        </button>
        {SHARE_SIZES.map(([id, name]) => (
          <button
            key={id}
            type="button"
            className={`ed-pill${value?.id === id ? ' on' : ''}`}
            onClick={() => select(id)}
          >
            {name}
          </button>
        ))}
        <button type="button" className={`ed-pill${value?.id === 'custom' ? ' on' : ''}`} onClick={() => select('custom')}>
          自定义
        </button>
      </div>
      {value && (
        <>
          {value.id === 'custom' && (
            <div className="ed-row-btns" style={{ alignItems: 'center' }}>
              <input
                className="psc-input"
                type="number"
                aria-label="分享宽度"
                min={64}
                max={max}
                step={video ? 2 : 1}
                defaultValue={value.width}
                key={`w-${value.id}`}
                style={{ width: 90 }}
                onBlur={(event) => commit('width', event.target.value)}
              />
              <span>×</span>
              <input
                className="psc-input"
                type="number"
                aria-label="分享高度"
                min={64}
                max={max}
                step={video ? 2 : 1}
                defaultValue={value.height}
                key={`h-${value.id}`}
                style={{ width: 90 }}
                onBlur={(event) => commit('height', event.target.value)}
              />
            </div>
          )}
          <div className="ed-row-btns">
            <button
              type="button"
              className={`psc-mini${value.fit === 'contain' ? ' on' : ''}`}
              onClick={() => onChange({ ...value, fit: 'contain' })}
            >
              完整留边
            </button>
            <button
              type="button"
              className={`psc-mini${value.fit === 'cover' ? ' on' : ''}`}
              onClick={() => onChange({ ...value, fit: 'cover' })}
            >
              铺满裁切
            </button>
            <span className="psc-hint">
              {value.width} × {value.height}
            </span>
          </div>
        </>
      )}
    </div>
  )
}

export function ExportDialog({
  format,
  quality,
  maxEdge,
  output,
  estimate,
  busy,
  tileAvailable,
  tiles,
  onTiles,
  onFormat,
  onQuality,
  onMaxEdge,
  onOutput,
  onClose,
  onConfirm
}: {
  format: ExportFormat
  quality: number
  maxEdge: number
  output: ShareOutput | null
  estimate?: { width: number; height: number; bytes: number } | null
  busy: boolean
  tileAvailable?: boolean
  tiles?: boolean
  onTiles?(value: boolean): void
  onFormat(format: ExportFormat): void
  onQuality(value: number): void
  onMaxEdge(value: number): void
  onOutput(output: ShareOutput | null): void
  onClose(): void
  onConfirm(): void
}) {
  useEffect(() => {
    ensureStyle(STYLE_ID, EDIT_STYLES)
  }, [])
  return (
    <div className="wb-modal-mask" role="dialog" aria-modal="true" aria-label="导出图片">
      <div className="wb-modal">
        <div className="wb-modal-head">
          <strong>导出图片</strong>
          <button type="button" className="wb-modal-close" aria-label="关闭" onClick={onClose}>
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <div className="psc-group">
          <span className="psc-label">保存格式</span>
          <div className="ed-export-formats">
            {(
              [
                ['jpeg', 'JPEG'],
                ['png', 'PNG'],
                ['webp', 'WebP']
              ] as Array<[ExportFormat, string]>
            ).map(([key, label]) => (
              <button key={key} type="button" className={format === key ? 'on' : ''} onClick={() => onFormat(key)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {format !== 'png' && (
          <div className="psc-group">
            <span className="psc-label">画质</span>
            <Level label="质量" value={quality} min={1} max={100} unit="%" onChange={onQuality} />
          </div>
        )}
        <div className="psc-group">
          <span className="psc-label">最长边</span>
          <div className="ed-pills">
            {EXPORT_EDGES.map((edge) => (
              <button
                key={edge}
                type="button"
                className={`ed-pill${maxEdge === edge && !output ? ' on' : ''}`}
                onClick={() => onMaxEdge(edge)}
              >
                {edge === 0 ? '原始' : edge}
              </button>
            ))}
          </div>
        </div>
        {tileAvailable && onTiles && (
          <div className="psc-group">
            <span className="psc-label">保存方式</span>
            <div className="ed-row-btns">
              <button type="button" className={`psc-mini${!tiles ? ' on' : ''}`} onClick={() => onTiles(false)}>
                整张合图
              </button>
              <button type="button" className={`psc-mini${tiles ? ' on' : ''}`} onClick={() => onTiles(true)}>
                九宫格切图（9 张）
              </button>
            </div>
            {tiles && <p className="psc-hint">成品居中取正方形，按从左到右、从上到下保存 9 张方图，保存到所选文件夹；切图期间不应用分享尺寸。</p>}
          </div>
        )}
        {!tiles && <ShareSizeEditor value={output} onChange={onOutput} video={false} />}
        {estimate && !tiles && (
          <p className="psc-hint">
            预计成图：{estimate.width} × {estimate.height} px · {(estimate.bytes / 1024).toFixed(0)} KB
          </p>
        )}
        <p className="psc-hint">
          导出设置作用于最终保存的成图（含拼图、模板、边框与水印）；JPEG 会自动铺白底，PNG/WebP 保留透明区域。分享尺寸优先于最长边。
        </p>
        <div className="wb-modal-actions">
          <button type="button" className="wb-btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="wb-btn primary" disabled={busy} onClick={onConfirm}>
            {busy ? '导出中…' : '导出'}
          </button>
        </div>
      </div>
    </div>
  )
}

/* ------------------------------ 滤镜 ------------------------------ */

const PRESET_ROWS: Array<{ category: string; items: Array<[string, string]> }> = [
  { category: '经典', items: CLASSIC_PRESETS.map(([id, name]) => [id, name]) },
  ...EDIT_FAMILIES.map(([name, rows]) => ({
    category: name,
    items: rows.map(([id, label]): [string, string] => [id, label])
  }))
]

function smallThumb(source: PhotoSource, edge = 160): HTMLCanvasElement {
  const sw = sourceWidth(source)
  const sh = sourceHeight(source)
  const scale = Math.min(1, edge / Math.max(sw, sh, 1))
  const w = Math.max(1, Math.round(sw * scale))
  const h = Math.max(1, Math.round(sh * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d')?.drawImage(source, 0, 0, w, h)
  return canvas
}

// 滤镜缩略图很贵且只依赖原图，按原图对象缓存，切回滤镜页时不重算
const thumbBaseCache = new WeakMap<PhotoSource, HTMLCanvasElement>()
const thumbCache = new WeakMap<PhotoSource, Map<string, string>>()

function filterThumb(source: PhotoSource, id: string): string {
  let map = thumbCache.get(source)
  if (!map) {
    map = new Map()
    thumbCache.set(source, map)
  }
  const cached = map.get(id)
  if (cached) return cached
  let base = thumbBaseCache.get(source)
  if (!base) {
    base = smallThumb(source, 160)
    thumbBaseCache.set(source, base)
  }
  const preview =
    id === 'none' ? base : renderEdited(base, { ...DEFAULT_EDIT, preset: id, presetStrength: 100 }, 0)
  const url = preview.toDataURL('image/jpeg', 0.82)
  map.set(id, url)
  return url
}

function SavedTemplates({
  kind,
  label,
  templates,
  currentParams,
  onApply,
  onSave,
  onDelete,
  onImport
}: {
  kind: 'tone' | 'frame' | 'effects'
  label: string
  templates: LibraryTemplate[]
  currentParams(): Record<string, unknown>
  onApply(params: Record<string, unknown>): void
  onSave(kind: 'tone' | 'frame' | 'effects', name: string, params: Record<string, unknown>): void
  onDelete(id: string): void
  onImport(items: LibraryTemplate[]): void
}) {
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const rows = templates.filter((item) => item.kind === kind)
  const save = (): void => {
    const title = name.trim()
    if (!title) {
      setMessage({ ok: false, text: '请填写预设名称' })
      return
    }
    onSave(kind, title, currentParams())
    setMessage({ ok: true, text: `已保存「${title}」` })
    setName('')
    setNaming(false)
  }
  const importFile = async (file: File): Promise<void> => {
    try {
      const items = parseTemplateText(await file.text())
      onImport(items)
      setMessage({ ok: true, text: `已导入 ${items.length} 个模板` })
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) })
    }
  }
  const exportAll = (): void => {
    if (!rows.length) return
    const blob = new Blob([JSON.stringify(rows.map(portableTemplate), null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `我的${label}.json`
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 2000)
  }
  return (
    <div className="psc-group">
      <div className="ed-hist-row">
        <span className="psc-label">我的{label}{rows.length ? ` · ${rows.length}` : ''}</span>
        <div className="ed-row-btns">
          <button type="button" className={`psc-mini${naming ? ' on' : ''}`} onClick={() => setNaming((value) => !value)}>
            {naming ? '取消' : '保存当前'}
          </button>
          <button type="button" className="psc-mini" onClick={() => fileRef.current?.click()}>
            导入
          </button>
          {rows.length > 0 && (
            <button type="button" className="psc-mini" onClick={exportAll}>
              导出
            </button>
          )}
        </div>
      </div>
      {naming && (
        <div className="ed-row-btns">
          <input
            className="psc-input"
            style={{ flex: 1, minWidth: 0 }}
            maxLength={48}
            placeholder={`为当前${label}命名`}
            value={name}
            autoFocus
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') save()
            }}
          />
          <button type="button" className="psc-mini" disabled={!name.trim()} onClick={save}>
            保存
          </button>
        </div>
      )}
      {rows.length > 0 ? (
        <div className="ed-pills">
          {rows.map((item) => (
            <span className="ed-saved-item" key={item.id}>
              {confirmId === item.id ? (
                <>
                  <button
                    type="button"
                    className="psc-mini"
                    onClick={() => {
                      onDelete(item.id)
                      setConfirmId(null)
                      setMessage({ ok: true, text: `已删除「${item.name}」` })
                    }}
                  >
                    确认删除
                  </button>
                  <button type="button" className="psc-mini" onClick={() => setConfirmId(null)}>
                    取消
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="ed-pill"
                    title={`应用「${item.name}」`}
                    onClick={() => {
                      onApply(item.params)
                      setMessage(null)
                    }}
                  >
                    {item.name}
                  </button>
                  <button
                    type="button"
                    className="ed-saved-x"
                    aria-label={`删除${item.name}`}
                    title="删除预设"
                    onClick={() => setConfirmId(item.id)}
                  >
                    ×
                  </button>
                </>
              )}
            </span>
          ))}
        </div>
      ) : (
        !naming && <p className="psc-hint">暂无{label}；调好效果后点「保存当前」即可复用。</p>
      )}
      {message && (
        <p className={message.ok ? 'psc-hint' : 'psc-hint ed-face-error'} role={message.ok ? 'status' : 'alert'}>
          {message.text}
        </p>
      )}
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void importFile(file)
        }}
      />
    </div>
  )
}

function FiltersPanel({
  edit,
  patch,
  source,
  favorites,
  onToggleFavorite,
  templates,
  onSaveTemplate,
  onDeleteTemplate,
  onImportTemplates
}: {
  edit: PhotoEdit
  patch(patch: Partial<PhotoEdit>): void
  source?: PhotoSource
  favorites: string[]
  onToggleFavorite(id: string): void
  templates: LibraryTemplate[]
  onSaveTemplate(kind: 'tone' | 'frame' | 'effects', name: string, params: Record<string, unknown>): void
  onDeleteTemplate(id: string): void
  onImportTemplates(items: LibraryTemplate[]): void
}) {
  const allItems = useMemo(() => PRESET_ROWS.flatMap((row) => row.items), [])
  const [category, setCategory] = useState(() => {
    const found = PRESET_ROWS.find((row) => row.items.some(([id]) => id === edit.preset))
    return found?.category ?? '经典'
  })
  const favoriteRows = useMemo(
    () => allItems.filter(([id]) => favorites.includes(id)),
    [allItems, favorites]
  )
  const rows = category === '收藏' ? favoriteRows : (PRESET_ROWS.find((row) => row.category === category)?.items ?? [])
  const thumbs = useMemo(() => {
    const result: Record<string, string> = {}
    if (!source) return result
    for (const [id] of rows) {
      try {
        result[id] = filterThumb(source, id)
      } catch {
        /* 缩略图失败时退回色块 */
      }
    }
    return result
  }, [source, rows])
  const glow = bloomStrength(edit)
  return (
    <>
      <div className="psc-group">
        <div className="ed-hist-row">
          <span className="psc-label">滤镜系列</span>
        </div>
        <div className="ed-pills">
          {favorites.length > 0 && (
            <button
              type="button"
              className={`ed-pill${category === '收藏' ? ' on' : ''}`}
              onClick={() => setCategory('收藏')}
            >
              我的收藏 · {favorites.length}
            </button>
          )}
          {PRESET_ROWS.map((row) => (
            <button
              key={row.category}
              type="button"
              className={`ed-pill${category === row.category ? ' on' : ''}`}
              onClick={() => setCategory(row.category)}
            >
              {row.category}
            </button>
          ))}
        </div>
      </div>
      <div className="ed-filters">
        {rows.map(([id, name]) => (
          <div className="ed-filter-wrap" key={id}>
            <button
              type="button"
              className={`ed-filter${id === edit.preset ? ' on' : ''}`}
              onClick={() => patch({ preset: id, presetStrength: 100 })}
            >
              {thumbs[id] ? <img alt="" src={thumbs[id]} /> : <span className="ed-filter-blank" />}
              <span>{name}</span>
            </button>
            <button
              type="button"
              className={`ed-filter-star${favorites.includes(id) ? ' on' : ''}`}
              aria-label={favorites.includes(id) ? `取消收藏${name}` : `收藏${name}`}
              title={favorites.includes(id) ? '取消收藏' : '收藏滤镜'}
              onClick={(event) => {
                event.stopPropagation()
                onToggleFavorite(id)
              }}
            >
              {favorites.includes(id) ? '★' : '☆'}
            </button>
          </div>
        ))}
        {rows.length === 0 && <p className="psc-hint">还没有收藏滤镜，点击滤镜卡片右上角星标即可收藏。</p>}
      </div>
      {edit.preset !== 'none' && (
        <>
          <div className="psc-group">
            <span className="psc-label">滤镜强度 · {presetName(edit.preset)}</span>
            <Level
              label="强度"
              value={edit.presetStrength}
              min={0}
              max={100}
              unit="%"
              reset={100}
              onChange={(presetStrength) => patch({ presetStrength })}
            />
          </div>
          {glow > 0 && <p className="psc-hint">该滤镜带高光柔光（光晕），强度越高越明显。</p>}
          <div className="ed-row-btns">
            <button type="button" className="psc-mini" onClick={() => patch({ preset: 'none', presetStrength: 100 })}>
              移除滤镜
            </button>
          </div>
        </>
      )}
      <SavedTemplates
        kind="tone"
        label="调色预设"
        templates={templates}
        currentParams={() => makeToneParams(edit)}
        onApply={(params) => patch(applyToneParams(edit, params))}
        onSave={onSaveTemplate}
        onDelete={onDeleteTemplate}
        onImport={onImportTemplates}
      />
    </>
  )
}

/* ------------------------------ 色彩 ------------------------------ */

function ColorPanel({
  edit,
  patch,
  source,
  reference,
  referenceLabel,
  referenceLoading,
  onPickReference,
  onClearReference
}: {
  edit: PhotoEdit
  patch(patch: Partial<PhotoEdit>): void
  source?: PhotoSource
  reference?: PhotoSource | null
  referenceLabel?: string
  referenceLoading?: boolean
  onPickReference(): void
  onClearReference(): void
}) {
  const palette = useMemo(() => (source ? extractPalette(source, 6) : []), [source])
  const refImage =
    reference instanceof HTMLImageElement
      ? reference.src
      : reference
        ? reference.toDataURL('image/jpeg', 0.6)
        : null
  const hasTarget = Boolean(reference) || edit.targetColors.length > 0
  const toggleTarget = (hex: string): void => {
    const exists = edit.targetColors.some((c) => c.toLowerCase() === hex.toLowerCase())
    patch({
      targetColors: exists
        ? edit.targetColors.filter((c) => c.toLowerCase() !== hex.toLowerCase())
        : [...edit.targetColors, hex].slice(-10)
    })
  }
  return (
    <>
      <div className="psc-group">
        <span className="psc-label">参考仿色</span>
        <div className="ed-ref">
          {reference && refImage ? (
            <>
              <img alt="" src={refImage} />
              <span>{referenceLabel || '参考图'}</span>
              <button type="button" className="psc-mini" style={{ flex: '0 0 auto' }} onClick={onClearReference}>
                移除
              </button>
            </>
          ) : (
            <span>{referenceLoading ? '正在加载参考图…' : '从图库选择一张参考图，或点选下方色卡作为目标色'}</span>
          )}
        </div>
        <div className="ed-row-btns">
          <button type="button" className="psc-mini" onClick={onPickReference}>
            {edit.referenceId ? '更换参考图' : '选择参考图'}
          </button>
          {edit.targetColors.length > 0 && (
            <button type="button" className="psc-mini" onClick={() => patch({ targetColors: [] })}>
              清空目标色
            </button>
          )}
        </div>
        <Level
          label="仿色强度"
          value={edit.match}
          min={0}
          max={100}
          unit="%"
          disabled={!hasTarget}
          onChange={(match) => patch({ match })}
        />
        <label className="psi-check">
          <input
            type="checkbox"
            checked={edit.matchLight}
            onChange={() => patch({ matchLight: !edit.matchLight })}
          />{' '}
          保留原始明暗
        </label>
        <label className="psi-check">
          <input
            type="checkbox"
            checked={edit.matchSkin}
            onChange={() => patch({ matchSkin: !edit.matchSkin })}
          />{' '}
          保护肤色
        </label>
      </div>
      <div className="psc-group">
        <span className="psc-label">当前照片色卡（点击选为目标色）</span>
        {palette.length > 0 ? (
          <div className="ed-swatches">
            {palette.map((hex) => {
              const on = edit.targetColors.some((c) => c.toLowerCase() === hex.toLowerCase())
              return (
                <button
                  key={hex}
                  type="button"
                  title={`${hex}${on ? '（已选）' : ''}`}
                  className={`ed-swatch${on ? ' on' : ''}`}
                  style={{ background: hex }}
                  onClick={() => toggleTarget(hex)}
                />
              )
            })}
          </div>
        ) : (
          <p className="psc-hint">这张照片没有可提取的可见像素。</p>
        )}
        {edit.targetColors.length > 0 && (
          <p className="psc-hint">目标色：{edit.targetColors.join('  ')}</p>
        )}
        <p className="psc-hint">仿色会把目标的色彩与明暗分布迁移到当前照片；选择参考图时优先使用参考图。</p>
      </div>
    </>
  )
}

/* ------------------------------ 曲线 ------------------------------ */

const BAND_COLORS = ['#ef5350', '#f59135', '#e2c338', '#49ae74', '#42b6bd', '#4f79dd', '#9854de', '#d95196']
const BAND_LABELS = ['红', '橙', '黄', '绿', '青', '蓝', '紫', '洋红']
const IDENTITY: Array<[number, number]> = [
  [0, 0],
  [255, 255]
]
const CURVE_PRESETS: Array<[string, Array<[number, number]>]> = [
  ['原始', IDENTITY],
  ['提亮', [[0, 0], [110, 147], [255, 255]]],
  ['压暗', [[0, 0], [148, 108], [255, 255]]],
  ['S 曲线', [[0, 0], [64, 45], [192, 211], [255, 255]]],
  ['褪色', [[0, 30], [128, 133], [255, 234]]]
]
const CHANNEL_LABEL: Record<CurveChannel, string> = { rgb: 'RGB', r: '红', g: '绿', b: '蓝' }
const CHANNEL_COLOR: Record<CurveChannel, string> = {
  rgb: 'var(--text-primary)',
  r: '#ec6861',
  g: '#4bb072',
  b: '#5881f4'
}

function HslEditor({
  hsl,
  onChange
}: {
  hsl: PhotoEdit['hsl']
  onChange(hsl: PhotoEdit['hsl']): void
}) {
  const [band, setBand] = useState<EditBand>('red')
  const index = EDIT_BANDS.indexOf(band)
  const value = hsl[band] ?? [0, 0, 0]
  const setValue = (slot: number, next: number): void => {
    const updated = value.slice() as [number, number, number]
    updated[slot] = next
    const nextHsl = { ...hsl }
    if (updated.some(Boolean)) nextHsl[band] = updated
    else delete nextHsl[band]
    onChange(nextHsl)
  }
  return (
    <div className="psc-group">
      <span className="psc-label">HSL 分色</span>
      <div className="ed-bands">
        {EDIT_BANDS.map((key, i) => (
          <button
            key={key}
            type="button"
            title={`${BAND_LABELS[i]}色`}
            aria-label={`${BAND_LABELS[i]}色域`}
            className={`ed-band${band === key ? ' on' : ''}`}
            data-edited={hsl[key]?.some(Boolean) ? '1' : '0'}
            style={{ background: BAND_COLORS[i] }}
            onClick={() => setBand(key)}
          />
        ))}
      </div>
      <Level
        label={`${BAND_LABELS[index]}色相`}
        value={value[0]}
        min={-180}
        max={180}
        unit="°"
        onChange={(next) => setValue(0, next)}
      />
      <Level
        label={`${BAND_LABELS[index]}饱和`}
        value={value[1]}
        min={-100}
        max={100}
        unit="%"
        onChange={(next) => setValue(1, next)}
      />
      <Level
        label={`${BAND_LABELS[index]}明度`}
        value={value[2]}
        min={-100}
        max={100}
        unit="%"
        onChange={(next) => setValue(2, next)}
      />
      <div className="ed-row-btns">
        <button
          type="button"
          className="psc-mini"
          disabled={!hsl[band]}
          onClick={() => {
            const next = { ...hsl }
            delete next[band]
            onChange(next)
          }}
        >
          重置{BAND_LABELS[index]}色
        </button>
        <button type="button" className="psc-mini" disabled={!hasHsl(hsl)} onClick={() => onChange({})}>
          全部复位
        </button>
      </div>
    </div>
  )
}

function CurveGraph({
  points,
  channel,
  onChange
}: {
  points: Array<[number, number]>
  channel: CurveChannel
  onChange(next: Array<[number, number]>): void
}) {
  const drag = useRef<{ index: number; points: Array<[number, number]> } | null>(null)
  const [selected, setSelected] = useState(0)
  const current = Math.min(selected, points.length - 1)
  const line = useMemo(() => Array.from(curveValues(points), (y, x) => `${x},${255 - y}`).join(' '), [points])
  const clamp255 = (n: number): number => Math.min(255, Math.max(0, Math.round(n)))
  const readCoord = (event: ReactPointerEvent<SVGSVGElement>): [number, number] => {
    const box = event.currentTarget.getBoundingClientRect()
    return [
      clamp255(((event.clientX - box.left) * 255) / Math.max(1, box.width)),
      clamp255(255 - ((event.clientY - box.top) * 255) / Math.max(1, box.height))
    ]
  }
  const movePoint = (list: Array<[number, number]>, i: number, x: number, y: number): void => {
    if (!list[i]) return
    const next = list.slice()
    const xx =
      i === 0 ? 0 : i === list.length - 1 ? 255 : Math.min(list[i + 1][0] - 1, Math.max(list[i - 1][0] + 1, x))
    next[i] = [xx, clamp255(y)]
    onChange(next)
    if (drag.current) drag.current.points = next
  }
  const removePoint = (i: number): void => {
    if (i <= 0 || i >= points.length - 1) return
    onChange(points.filter((_, index) => index !== i))
    setSelected(0)
  }
  const begin = (event: ReactPointerEvent<SVGSVGElement>): void => {
    if (event.button !== 0 || !event.isPrimary) return
    const [x, y] = readCoord(event)
    let index = points.findIndex((pt) => Math.hypot(x - pt[0], (255 - y) - (255 - pt[1])) <= 11)
    let list = points
    if (index < 0) {
      if (points.length >= 32) return
      const insertAt = points.findIndex((pt) => pt[0] > x)
      if (insertAt <= 0 || insertAt >= points.length) return
      list = [...points.slice(0, insertAt), [x, y], ...points.slice(insertAt)]
      index = insertAt
      onChange(list)
    }
    setSelected(index)
    drag.current = { index, points: list }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const [px, py] = points[current] ?? [0, 0]
  return (
    <>
      <svg
        className="ed-graph"
        viewBox="0 0 255 255"
        role="group"
        aria-label="曲线编辑区"
        onPointerDown={begin}
        onPointerMove={(event) => {
          const active = drag.current
          if (!active) return
          const [x, y] = readCoord(event)
          movePoint(active.points, active.index, x, y)
        }}
        onPointerUp={() => {
          drag.current = null
        }}
        onLostPointerCapture={() => {
          drag.current = null
        }}
      >
        <path d="M0 255L255 0" stroke="var(--divider)" strokeDasharray="5 5" />
        <polyline points={line} fill="none" stroke={CHANNEL_COLOR[channel]} strokeWidth="2.2" />
        {points.map(([x, y], i) => (
          <circle
            key={i}
            cx={x}
            cy={255 - y}
            r={i === current ? 6 : 4.5}
            fill={i === current ? CHANNEL_COLOR[channel] : 'var(--bg-primary)'}
            stroke={CHANNEL_COLOR[channel]}
            strokeWidth="2"
            onContextMenu={(event) => {
              event.preventDefault()
              removePoint(i)
            }}
            onPointerDown={(event) => {
              if (event.button === 0 && event.isPrimary) {
                setSelected(i)
              }
            }}
          />
        ))}
      </svg>
      <div className="ed-curve-numbers">
        <label>
          输入
          <input
            type="number"
            min={0}
            max={255}
            disabled={current === 0 || current === points.length - 1}
            value={px}
            onChange={(event) => movePoint(points, current, Number(event.target.value), py)}
          />
        </label>
        <label>
          输出
          <input
            type="number"
            min={0}
            max={255}
            value={py}
            onChange={(event) => movePoint(points, current, px, Number(event.target.value))}
          />
        </label>
      </div>
      <p className="psc-hint">点击空白添加控制点，拖动调整；右键点删除中间控制点。</p>
    </>
  )
}

function CurvesPanel({ edit, patch }: { edit: PhotoEdit; patch(patch: Partial<PhotoEdit>): void }) {
  const [channel, setChannel] = useState<CurveChannel>('rgb')
  const points = edit.curves[channel] ?? IDENTITY
  const change = (next: Array<[number, number]>): void => {
    const curves = { ...edit.curves }
    if (JSON.stringify(next) === JSON.stringify(IDENTITY)) delete curves[channel]
    else curves[channel] = next
    patch({ curves })
  }
  return (
    <>
      <HslEditor hsl={edit.hsl} onChange={(hsl) => patch({ hsl })} />
      <div className="psc-group">
        <span className="psc-label">色调曲线</span>
        <div className="ed-pills">
          {EDIT_CHANNELS.map((key) => (
            <button
              key={key}
              type="button"
              className={`ed-pill${channel === key ? ' on' : ''}`}
              onClick={() => setChannel(key)}
            >
              {CHANNEL_LABEL[key]}
            </button>
          ))}
          <button
            type="button"
            className="ed-pill"
            disabled={!Object.keys(edit.curves).length}
            onClick={() => patch({ curves: {} })}
          >
            全部复位
          </button>
        </div>
        <div className="ed-pills">
          {CURVE_PRESETS.map(([name, preset]) => (
            <button
              key={name}
              type="button"
              className={`ed-pill${JSON.stringify(points) === JSON.stringify(preset) ? ' on' : ''}`}
              onClick={() => change(preset)}
            >
              {name}
            </button>
          ))}
        </div>
        <CurveGraph key={channel} channel={channel} points={points} onChange={change} />
      </div>
    </>
  )
}

/* ------------------------------ 裁切 ------------------------------ */

function CropPanel({
  edit,
  patch,
  source
}: {
  edit: PhotoEdit
  patch(patch: Partial<PhotoEdit>): void
  source?: PhotoSource
}) {
  const rotateBy = (delta: number): void => {
    const next = ((((edit.rotate + delta) % 360) + 360) % 360) as 0 | 90 | 180 | 270
    patch({ rotate: next, crop: null })
  }
  const oriented = (): { w: number; h: number } => {
    const sw = source ? sourceWidth(source) : 1
    const sh = source ? sourceHeight(source) : 1
    return edit.rotate === 90 || edit.rotate === 270 ? { w: sh, h: sw } : { w: sw, h: sh }
  }
  const setRatio = (ratio: number | null): void => {
    if (ratio === null) {
      patch({ crop: null })
      return
    }
    const { w, h } = oriented()
    let cw = 1
    let ch = 1
    if (w / h > ratio) cw = (h * ratio) / w
    else ch = w / ratio / h
    patch({ crop: { x: (1 - cw) / 2, y: (1 - ch) / 2, w: cw, h: ch } })
  }
  const { w, h } = oriented()
  const crop = edit.crop
  const activeRatio = (() => {
    if (!crop) return null
    const r = (crop.w * w) / (crop.h * h)
    const candidates = [1, 4 / 3, 3 / 4, 16 / 9]
    const hit = candidates.find((value) => Math.abs(value - r) < 0.01)
    return hit ?? -1
  })()
  return (
    <>
      <div className="psc-group">
        <span className="psc-label">方向</span>
        <div className="ed-row-btns">
          <button type="button" className="psc-mini" onClick={() => rotateBy(-90)}>
            左转 90°
          </button>
          <button type="button" className="psc-mini" onClick={() => rotateBy(90)}>
            右转 90°
          </button>
          <button
            type="button"
            className={`psc-mini${edit.flipX ? ' on' : ''}`}
            onClick={() => patch({ flipX: !edit.flipX, crop: null })}
          >
            水平翻转
          </button>
          <button
            type="button"
            className={`psc-mini${edit.flipY ? ' on' : ''}`}
            onClick={() => patch({ flipY: !edit.flipY, crop: null })}
          >
            垂直翻转
          </button>
        </div>
      </div>
      <div className="psc-group">
        <span className="psc-label">裁切比例</span>
        <div className="ed-pills">
          <button type="button" className={`ed-pill${crop === null ? ' on' : ''}`} onClick={() => setRatio(null)}>
            完整画面
          </button>
          {(
            [
              [1, '1:1'],
              [4 / 3, '4:3'],
              [3 / 4, '3:4'],
              [16 / 9, '16:9']
            ] as Array<[number, string]>
          ).map(([ratio, label]) => (
            <button
              key={label}
              type="button"
              className={`ed-pill${activeRatio === ratio ? ' on' : ''}`}
              onClick={() => setRatio(ratio)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {crop && (
        <p className="psc-hint">
          当前裁切：{Math.round(crop.w * 100)}% × {Math.round(crop.h * 100)}%，输出约{' '}
          {Math.max(1, Math.round(crop.w * w))} × {Math.max(1, Math.round(crop.h * h))}
        </p>
      )}
      <p className="psc-hint">
        在右侧预览中拖动裁切框移动位置，拖动四角手柄调整范围；切到其它子页后按裁切结果显示。
      </p>
    </>
  )
}

/* ------------------------------ 特效 ------------------------------ */

function EffectsPanel({
  edit,
  patch,
  templates,
  onSaveTemplate,
  onDeleteTemplate,
  onImportTemplates
}: {
  edit: PhotoEdit
  patch(patch: Partial<PhotoEdit>): void
  templates: LibraryTemplate[]
  onSaveTemplate(kind: 'tone' | 'frame' | 'effects', name: string, params: Record<string, unknown>): void
  onDeleteTemplate(id: string): void
  onImportTemplates(items: LibraryTemplate[]): void
}) {
  const [activeIndex, setActiveIndex] = useState(0)
  const index = Math.min(activeIndex, Math.max(0, edit.effects.length - 1))
  const active: EffectLayer | undefined = edit.effects[index]
  const update = (part: Partial<EffectLayer>): void => {
    if (!active) return
    patch({ effects: edit.effects.map((layer, i) => (i === index ? { ...layer, ...part } : layer)) })
  }
  const add = (type: string): void => {
    if (edit.effects.length >= MAX_EFFECTS) return
    const next = [...edit.effects, newEffect(type)]
    patch({ effects: next })
    setActiveIndex(next.length - 1)
  }
  const remove = (): void => {
    if (!active) return
    patch({ effects: edit.effects.filter((_, i) => i !== index) })
    setActiveIndex((prev) => Math.max(0, prev - 1))
  }
  const move = (delta: number): void => {
    if (!active) return
    const target = index + delta
    if (target < 0 || target >= edit.effects.length) return
    const next = edit.effects.slice()
    ;[next[index], next[target]] = [next[target], next[index]]
    patch({ effects: next })
    setActiveIndex(target)
  }
  const group = active ? EFFECT_TYPES[active.type]?.[1] : ''
  const meta = active ? EFFECT_TYPES[active.type] : undefined
  return (
    <>
      <div className="psc-group">
        <span className="psc-label">
          添加特效（{edit.effects.length}/{MAX_EFFECTS}）
        </span>
        {EFFECT_GROUPS.map((entry) => (
          <div key={entry.name} className="psc-group" style={{ gap: 4 }}>
            <span className="psc-hint">{entry.name}</span>
            <div className="ed-fx-add">
              {entry.types.map((type) => (
                <button
                  key={type}
                  type="button"
                  title={EFFECT_TYPES[type]?.[0]}
                  disabled={edit.effects.length >= MAX_EFFECTS}
                  onClick={() => add(type)}
                >
                  {EFFECT_TYPES[type]?.[0]}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {edit.effects.length > 0 && (
        <div className="psc-group">
          <span className="psc-label">特效图层（后添加的在上层）</span>
          <div className="ed-fx-list">
            {edit.effects.map((layer, i) => (
              <button
                key={`${layer.type}-${layer.seed}-${i}`}
                type="button"
                className={`ed-fx-item${i === index ? ' on' : ''}`}
                onClick={() => setActiveIndex(i)}
              >
                {i + 1}. {EFFECT_TYPES[layer.type]?.[0] ?? layer.type}
                <span className="ed-fx-tag">
                  {layer.hidden ? '已隐藏' : EFFECT_TYPES[layer.type]?.[1] ?? ''}
                </span>
              </button>
            ))}
          </div>
          {active && meta && (
            <>
              <div className="ed-row-btns">
                <button
                  type="button"
                  className="psc-mini"
                  onClick={() => update({ hidden: !active.hidden })}
                >
                  {active.hidden ? '显示' : '隐藏'}
                </button>
                <button type="button" className="psc-mini" disabled={index <= 0} onClick={() => move(-1)}>
                  前移
                </button>
                <button
                  type="button"
                  className="psc-mini"
                  disabled={index >= edit.effects.length - 1}
                  onClick={() => move(1)}
                >
                  后移
                </button>
                <button type="button" className="psc-mini" onClick={remove}>
                  删除
                </button>
              </div>
              <Level label="强度" value={active.strength} min={0} max={100} unit="%" onChange={(strength) => update({ strength })} />
              <Level label="范围" value={active.range} min={1} max={100} unit="%" onChange={(range) => update({ range })} />
              {active.type === 'background' && (
                <p className="psc-hint">
                  {edit.subject?.matte
                    ? '使用当前主体蒙版保护前景，焦区以外逐渐虚化。'
                    : '尚未识别主体，将按椭圆焦区虚化；可在「选区」子页识别主体。'}
                </p>
              )}
              {(group === '氛围' || active.type === 'rays') && (
                <Level label="密度" value={active.density} min={1} max={100} unit="%" onChange={(density) => update({ density })} />
              )}
              <div className="ed-color-line">
                <span>颜色</span>
                <input
                  type="color"
                  aria-label="特效颜色"
                  value={active.color}
                  onChange={(event) => update({ color: event.target.value })}
                />
                <button type="button" className="psc-mini" style={{ flex: '0 0 auto' }} onClick={() => update({ color: meta[2] || '#ffffff' })}>
                  默认色
                </button>
              </div>
              {active.type !== 'soft' && (
                <>
                  <Level
                    label="中心 X"
                    value={Math.round(active.x * 100)}
                    min={0}
                    max={100}
                    unit="%"
                    reset={Math.round((meta[2] && ['halo', 'rays', 'flare'].includes(active.type) ? 0.25 : 0.5) * 100)}
                    onChange={(value) => update({ x: value / 100 })}
                  />
                  <Level
                    label="中心 Y"
                    value={Math.round(active.y * 100)}
                    min={0}
                    max={100}
                    unit="%"
                    reset={Math.round((['halo', 'rays', 'flare'].includes(active.type) ? 0.12 : 0.5) * 100)}
                    onChange={(value) => update({ y: value / 100 })}
                  />
                </>
              )}
              {(group === '氛围' || active.type === 'tilt' || active.type === 'flare' || active.type === 'rays') && (
                <Level
                  label="方向"
                  value={Math.round(active.angle)}
                  min={-180}
                  max={180}
                  unit="°"
                  onChange={(angle) => update({ angle })}
                />
              )}
              {(group === '氛围' || active.type === 'rays') && (
                <div className="ed-row-btns">
                  <button
                    type="button"
                    className="psc-mini"
                    onClick={() => update({ seed: Math.floor(Math.random() * 2147483647) })}
                  >
                    更换分布
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
      <p className="psc-hint">特效在调色之后叠加，支持最多 {MAX_EFFECTS} 层；导出的成图会按完整分辨率重新渲染。</p>
      <SavedTemplates
        kind="effects"
        label="特效预设"
        templates={templates}
        currentParams={() => makeEffectsParams(edit)}
        onApply={(params) => patch(applyEffectsParams(params))}
        onSave={onSaveTemplate}
        onDelete={onDeleteTemplate}
        onImport={onImportTemplates}
      />
    </>
  )
}

/* ------------------------------ 选区 / 局部 / 消除 ------------------------------ */

const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

function MaskPanel({
  edit,
  patch,
  region,
  aiBusy,
  aiError,
  onSegmentSubject
}: {
  edit: PhotoEdit
  patch(patch: Partial<PhotoEdit>): void
  region: RegionUi
  aiBusy: boolean
  aiError: string
  onSegmentSubject(): Promise<{ matte: string; size: number } | null>
}) {
  const protectOn = region.tool?.kind === 'protect'
  const points = edit.protect.length / 2
  return (
    <>
      <div className="psc-group">
        <div className="ed-hist-row">
          <span className="psc-label">主体抠图</span>
          <button
            type="button"
            className="psc-mini"
            disabled={aiBusy}
            onClick={() => {
              void (async () => {
                const result = await onSegmentSubject()
                if (result) {
                  patch({ subject: { matte: result.matte, basis: basisOf(edit), size: result.size } })
                }
              })()
            }}
          >
            {aiBusy ? '识别中…' : edit.subject ? '重新识别' : '识别主体'}
          </button>
        </div>
        {aiError && (
          <p className="psc-hint ed-face-error" role="alert">
            {aiError}
          </p>
        )}
        {edit.subject ? (
          <>
            <p className="psc-hint">已生成主体蒙版：背景虚化会保护前景，局部调整可直接按主体/背景生成选区。</p>
            <div className="ed-row-btns">
              <button type="button" className="psc-mini" onClick={() => patch({ subject: null })}>
                移除主体蒙版
              </button>
            </div>
          </>
        ) : (
          <p className="psc-hint">使用宿主本机 AI 识别画面主体；旋转、翻转、裁切后蒙版会自动跟随。模型可在「设置 → AI 模型」下载或切换。</p>
        )}
      </div>
      <div className="psc-group">
        <div className="ed-hist-row">
          <span className="psc-label">调色保护区{points >= 3 ? ` · ${points} 点` : ''}</span>
          <button
            type="button"
            className={`psc-mini${protectOn ? ' on' : ''}`}
            onClick={() => region.setTool(protectOn ? null : { kind: 'protect' })}
          >
            {protectOn ? '完成圈选' : '圈选区域'}
          </button>
        </div>
        <p className="psc-hint">
          {protectOn
            ? '在预览中依次点击圈出保护区，至少 3 个点；点「完成圈选」结束。'
            : '保护区内保留原图色彩，不受调色、局部调整影响。'}
        </p>
        {(edit.protect.length > 0 || protectOn) && (
          <div className="ed-row-btns">
            <button
              type="button"
              className="psc-mini"
              disabled={edit.protect.length < 2}
              onClick={() => patch({ protect: edit.protect.slice(0, -2) })}
            >
              撤回一点
            </button>
            <button
              type="button"
              className="psc-mini"
              disabled={!edit.protect.length}
              onClick={() => patch({ protect: [] })}
            >
              清除保护区
            </button>
          </div>
        )}
      </div>
    </>
  )
}

const LOCAL_TYPES: Array<[LocalLayer['type'], string]> = [
  ['brush', '画笔'],
  ['polygon', '多边形'],
  ['linear', '线性渐变'],
  ['radial', '径向渐变'],
  ['subject', '主体'],
  ['background', '背景']
]

const LOCAL_TYPE_HINTS: Record<LocalLayer['type'], string> = {
  brush: '在预览中拖动涂抹选区；橡皮擦可擦掉多余部分。',
  polygon: '在预览中依次点击多边形顶点，至少 3 个点。',
  linear: '在预览中拖动定义渐变方向：起点处调整，末端不调整。',
  radial: '在预览中拖动：起点为中心，拖到边缘处过渡为不调整。',
  subject: '自动按主体识别结果生成，可反选或调整羽化。',
  background: '自动按主体识别结果生成背景选区，可反选或调整羽化。'
}

function LocalPanel({
  edit,
  patch,
  region,
  aiBusy,
  aiError,
  onSegmentSubject
}: {
  edit: PhotoEdit
  patch(patch: Partial<PhotoEdit>): void
  region: RegionUi
  aiBusy: boolean
  aiError: string
  onSegmentSubject(): Promise<{ matte: string; size: number } | null>
}) {
  const [newType, setNewType] = useState<LocalLayer['type']>('brush')
  const active = edit.local.find((layer) => layer.id === region.activeLocalId) ?? null
  const localOn = region.tool?.kind === 'local'
  const needsAi = newType === 'subject' || newType === 'background'
  const updateLayer = (id: string, fn: (layer: LocalLayer) => LocalLayer): void => {
    patch({ local: edit.local.map((layer) => (layer.id === id ? fn(layer) : layer)) })
  }
  const updateEdits = (layer: LocalLayer, part: Partial<LocalEdits>): void => {
    updateLayer(layer.id, (item) => ({ ...item, edits: { ...item.edits, ...part } }))
  }
  const create = async (): Promise<void> => {
    if (edit.local.length >= 32) return
    let matte: string | undefined
    let matteSize: number | undefined
    let basis = basisOf(edit)
    if (needsAi) {
      if (edit.subject?.matte) {
        matte = edit.subject.matte
        matteSize = edit.subject.size ?? 320
        basis = edit.subject.basis
      } else {
        const result = await onSegmentSubject()
        if (!result) return
        matte = result.matte
        matteSize = result.size
        basis = basisOf(edit)
      }
    }
    const label = LOCAL_TYPES.find(([key]) => key === newType)?.[1] ?? newType
    const count = edit.local.filter((layer) => layer.type === newType).length + 1
    const layer: LocalLayer = {
      id: uid(),
      name: `${label} ${count}`,
      type: newType,
      feather: 0,
      opacity: 100,
      edits: {},
      strokes: [],
      ...(newType === 'polygon' ? { points: [] } : {}),
      ...(newType === 'linear' || newType === 'radial' ? { line: null } : {}),
      ...(matte ? { matte, basis, ...(matteSize ? { matteSize } : {}) } : {})
    }
    patch({
      local: [...edit.local, layer],
      ...(needsAi && !edit.subject && matte
        ? { subject: { matte, basis, ...(matteSize ? { size: matteSize } : {}) } }
        : {})
    })
    region.setActiveLocalId(layer.id)
    region.setTool(newType === 'subject' || newType === 'background' ? null : { kind: 'local' })
  }
  const remove = (id: string): void => {
    patch({ local: edit.local.filter((layer) => layer.id !== id) })
    if (region.activeLocalId === id) region.setActiveLocalId(null)
  }
  const undo = (layer: LocalLayer): void => {
    if (layer.type === 'brush') updateLayer(layer.id, (item) => ({ ...item, strokes: item.strokes.slice(0, -1) }))
    else if (layer.type === 'polygon') {
      updateLayer(layer.id, (item) => ({ ...item, points: (item.points ?? []).slice(0, -2) }))
    } else if (layer.type === 'linear' || layer.type === 'radial') {
      updateLayer(layer.id, (item) => ({ ...item, line: null }))
    }
  }
  const canUndo =
    !!active &&
    (active.type === 'brush'
      ? active.strokes.length > 0
      : active.type === 'polygon'
        ? (active.points?.length ?? 0) >= 2
        : active.type === 'linear' || active.type === 'radial'
          ? Boolean(active.line)
          : false)
  return (
    <>
      <div className="psc-group">
        <span className="psc-label">新建选区（{edit.local.length}/32）</span>
        <div className="ed-grid3">
          {LOCAL_TYPES.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={newType === key ? 'on' : ''}
              onClick={() => setNewType(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="ed-row-btns">
          <button
            type="button"
            className="psc-mini"
            disabled={edit.local.length >= 32 || (needsAi && aiBusy)}
            onClick={() => void create()}
          >
            {needsAi && aiBusy ? '识别主体中…' : `新建${LOCAL_TYPES.find(([key]) => key === newType)?.[1] ?? ''}选区`}
          </button>
        </div>
        {aiError && (
          <p className="psc-hint ed-face-error" role="alert">
            {aiError}
          </p>
        )}
        <p className="psc-hint">用画笔或渐变调整光线，按主体/背景自动选区可局部提亮或压暗。</p>
      </div>
      {edit.local.length > 0 && (
        <div className="psc-group">
          <span className="psc-label">选区图层</span>
          <div className="ed-fx-list">
            {edit.local.map((layer, index) => (
              <button
                key={layer.id}
                type="button"
                className={`ed-fx-item${layer.id === active?.id ? ' on' : ''}`}
                onClick={() => {
                  region.setActiveLocalId(layer.id)
                  region.setHealBefore(false)
                  if (layer.type !== 'subject' && layer.type !== 'background') region.setTool({ kind: 'local' })
                }}
              >
                {index + 1}. {layer.name}
                <span className="ed-fx-tag">{layer.hidden ? '已隐藏' : layer.invert ? '已反选' : ''}</span>
              </button>
            ))}
          </div>
          {active && (
            <>
              <div className="ed-row-btns">
                <button
                  type="button"
                  className={`psc-mini${localOn ? ' on' : ''}`}
                  disabled={active.type === 'subject' || active.type === 'background'}
                  onClick={() => region.setTool(localOn ? null : { kind: 'local' })}
                >
                  {localOn ? '结束编辑' : '编辑选区'}
                </button>
                <button
                  type="button"
                  className="psc-mini"
                  onClick={() => updateLayer(active.id, (item) => ({ ...item, hidden: !item.hidden }))}
                >
                  {active.hidden ? '显示' : '隐藏'}
                </button>
                <button
                  type="button"
                  className="psc-mini"
                  onClick={() => updateLayer(active.id, (item) => ({ ...item, invert: !item.invert }))}
                >
                  {active.invert ? '取消反选' : '反选'}
                </button>
                <button type="button" className="psc-mini" disabled={!canUndo} onClick={() => undo(active)}>
                  撤回一笔
                </button>
                <button type="button" className="psc-mini" onClick={() => remove(active.id)}>
                  删除
                </button>
              </div>
              <p className="psc-hint">{LOCAL_TYPE_HINTS[active.type]}</p>
              {active.type === 'brush' && (
                <>
                  <div className="ed-row-btns">
                    <button
                      type="button"
                      className={`psc-mini${!region.brush.erase ? ' on' : ''}`}
                      onClick={() => region.setBrush({ ...region.brush, erase: false })}
                    >
                      画笔
                    </button>
                    <button
                      type="button"
                      className={`psc-mini${region.brush.erase ? ' on' : ''}`}
                      onClick={() => region.setBrush({ ...region.brush, erase: true })}
                    >
                      橡皮擦
                    </button>
                  </div>
                  <Level
                    label="画笔直径"
                    value={region.brush.size}
                    min={1}
                    max={55}
                    onChange={(size) => region.setBrush({ ...region.brush, size })}
                  />
                </>
              )}
              <Level
                label="羽化"
                value={active.feather}
                min={0}
                max={100}
                onChange={(feather) => updateLayer(active.id, (item) => ({ ...item, feather }))}
              />
              <Level
                label="强度"
                value={active.opacity}
                min={0}
                max={100}
                unit="%"
                reset={100}
                onChange={(opacity) => updateLayer(active.id, (item) => ({ ...item, opacity }))}
              />
              <Level
                label="曝光"
                value={active.edits.exposure ?? 0}
                min={-3}
                max={3}
                step={0.05}
                unit="EV"
                onChange={(exposure) => updateEdits(active, { exposure })}
              />
              <Level
                label="对比度"
                value={active.edits.contrast ?? 0}
                min={-100}
                max={100}
                unit="%"
                onChange={(contrast) => updateEdits(active, { contrast })}
              />
              <Level
                label="饱和度"
                value={active.edits.saturation ?? 0}
                min={-100}
                max={100}
                unit="%"
                onChange={(saturation) => updateEdits(active, { saturation })}
              />
              <Level
                label="色温"
                value={active.edits.temperature ?? 0}
                min={-100}
                max={100}
                unit="%"
                onChange={(temperature) => updateEdits(active, { temperature })}
              />
              <HslEditor
                hsl={active.edits.hsl ?? {}}
                onChange={(hsl) => updateEdits(active, { hsl })}
              />
            </>
          )}
          {!active && <p className="psc-hint">在上方图层里选择一个选区后调整参数。</p>}
        </div>
      )}
    </>
  )
}

function HealPanel({
  edit,
  patch,
  region,
  aiBusy,
  aiError,
  onHeal
}: {
  edit: PhotoEdit
  patch(patch: Partial<PhotoEdit>): void
  region: RegionUi
  aiBusy: boolean
  aiError: string
  onHeal(): Promise<boolean>
}) {
  const healOn = region.tool?.kind === 'heal'
  const strokes = edit.healStrokes ?? []
  const erasures = edit.erasures ?? []
  return (
    <>
      <div className="psc-group">
        <div className="ed-hist-row">
          <span className="psc-label">AI 消除</span>
          <button
            type="button"
            className={`psc-mini${healOn ? ' on' : ''}`}
            disabled={aiBusy}
            onClick={() => region.setTool(healOn ? null : { kind: 'heal' })}
          >
            {healOn ? '结束涂抹' : '涂抹要消除的区域'}
          </button>
        </div>
        {aiError && (
          <p className="psc-hint ed-face-error" role="alert">
            {aiError}
          </p>
        )}
        <p className="psc-hint">
          {healOn ? '在预览中涂抹要消除的物体 / 路人，涂完后点「开始消除」。' : '使用宿主本机 AI 修复：涂抹后点「开始消除」，会用周围画面补全。模型可在「设置 → AI 模型」下载或切换。'}
        </p>
        <div className="ed-row-btns">
          <button
            type="button"
            className={`psc-mini${!region.brush.erase ? ' on' : ''}`}
            onClick={() => region.setBrush({ ...region.brush, erase: false })}
          >
            画笔
          </button>
          <button
            type="button"
            className={`psc-mini${region.brush.erase ? ' on' : ''}`}
            onClick={() => region.setBrush({ ...region.brush, erase: true })}
          >
            橡皮擦
          </button>
          <button
            type="button"
            className={`psc-mini${region.brush.show ? ' on' : ''}`}
            onClick={() => region.setBrush({ ...region.brush, show: !region.brush.show })}
          >
            {region.brush.show ? '隐藏蒙版' : '显示蒙版'}
          </button>
        </div>
        <Level
          label="画笔直径"
          value={region.brush.size}
          min={1}
          max={55}
          onChange={(size) => region.setBrush({ ...region.brush, size })}
        />
        <div className="ed-row-btns">
          <button
            type="button"
            className="psc-mini"
            disabled={!strokes.length || aiBusy}
            onClick={() => patch({ healStrokes: strokes.slice(0, -1) })}
          >
            撤回一笔
          </button>
          <button
            type="button"
            className="psc-mini"
            disabled={!strokes.length || aiBusy}
            onClick={() => patch({ healStrokes: [] })}
          >
            清空涂抹
          </button>
          <button
            type="button"
            className="psc-mini"
            disabled={aiBusy || !strokes.length}
            onClick={() => void onHeal()}
          >
            {aiBusy ? '消除中…' : '开始消除'}
          </button>
        </div>
        {erasures.length > 0 && (
          <>
            <p className="psc-hint">已消除 {erasures.length} 处；可多次涂抹逐步修复。</p>
            <div className="ed-row-btns">
              <button
                type="button"
                className={`psc-mini${region.healBefore ? ' on' : ''}`}
                onClick={() => region.setHealBefore(!region.healBefore)}
              >
                {region.healBefore ? '查看修复后' : '查看修复前'}
              </button>
              <button
                type="button"
                className="psc-mini"
                disabled={aiBusy}
                onClick={() => patch({ erasures: erasures.slice(0, -1) })}
              >
                撤销上次消除
              </button>
              <button
                type="button"
                className="psc-mini"
                disabled={aiBusy}
                onClick={() => patch({ erasures: [] })}
              >
                清除全部消除
              </button>
            </div>
          </>
        )}
      </div>
    </>
  )
}

/* ------------------------------ 人像 ------------------------------ */

function PortraitPanel({
  edit,
  patch,
  portrait,
  faces,
  faceBusy,
  onDetectFaces
}: {
  edit: PhotoEdit
  patch(patch: Partial<PhotoEdit>): void
  portrait: PortraitUi
  faces: FaceBox[] | null
  faceBusy: boolean
  onDetectFaces(): void
}) {
  const layers = edit.portraits ?? []
  const active = layers.find((layer) => layer.id === portrait.activeId) ?? null
  const update = (partial: Partial<PortraitLayer>): void => {
    if (!active) return
    patch({ portraits: layers.map((layer) => (layer.id === active.id ? { ...layer, ...partial } : layer)) })
  }
  const addAt = (part: PortraitPart, box: { x: number; y: number; w: number; h: number }): void => {
    if (layers.length >= MAX_PORTRAITS) return
    const layer = newPortrait(part, box, layers.length)
    patch({ portraits: [...layers, layer] })
    portrait.setActiveId(layer.id)
    portrait.setDrawPart(null)
  }
  const remove = (): void => {
    if (!active) return
    patch({ portraits: layers.filter((layer) => layer.id !== active.id) })
    portrait.setActiveId(null)
  }
  const resetRegion = (): void => {
    if (!active) return
    update(portraitDefaults(active.part))
  }
  return (
    <>
      <div className="psc-group">
        <div className="ed-hist-row">
          <span className="psc-label">定位修饰区域</span>
          <button type="button" className="psc-mini" disabled={faceBusy} onClick={onDetectFaces}>
            {faceBusy ? '检测中…' : '检测人脸'}
          </button>
        </div>
        <p className="psc-hint">
          选一个部位后在预览中框选；每只眼睛可单独调整。检测到的人脸可直接选用，也可以手动框选。
        </p>
        <div className="ed-row-btns">
          {(Object.keys(PORTRAIT_PARTS) as PortraitPart[]).map((part) => (
            <button
              key={part}
              type="button"
              className={`psc-mini${portrait.drawPart === part ? ' on' : ''}`}
              disabled={layers.length >= MAX_PORTRAITS}
              onClick={() => {
                portrait.setActiveId(null)
                portrait.setDrawPart(portrait.drawPart === part ? null : part)
              }}
            >
              框选{part === 'skin' ? '脸部' : PORTRAIT_PARTS[part]}
            </button>
          ))}
          {portrait.drawPart && (
            <button type="button" className="psc-mini" onClick={() => portrait.setDrawPart(null)}>
              结束框选
            </button>
          )}
        </div>
        {faces && (
          <>
            {!faces.length && <p className="psc-hint">未检测到人脸，可手动框选。</p>}
            {faces.length > 0 && (
              <div className="ed-row-btns">
                {faces.map((face, index) => (
                  <button
                    key={index}
                    type="button"
                    className="psc-mini"
                    disabled={layers.length >= MAX_PORTRAITS}
                    onClick={() => addAt('skin', face)}
                  >
                    脸部 {index + 1} · {Math.round(face.score * 100)}%
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      {layers.length > 0 && (
        <div className="psc-group">
          <span className="psc-label">修饰区域 · {layers.length} / {MAX_PORTRAITS}</span>
          <div className="ed-fx-list">
            {layers.map((layer, index) => (
              <button
                key={layer.id}
                type="button"
                className={`ed-fx-item${layer.id === portrait.activeId ? ' on' : ''}`}
                onClick={() => {
                  portrait.setActiveId(layer.id)
                  portrait.setDrawPart(null)
                }}
              >
                {index + 1}. {PORTRAIT_PARTS[layer.part]}
                <span className="ed-fx-tag">{layer.hidden ? '已隐藏' : ''}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {active && (
        <div className="psc-group">
          <div className="ed-hist-row">
            <span className="psc-label">修饰区域 · {PORTRAIT_PARTS[active.part]}</span>
            <div className="ed-row-btns">
              <button type="button" className="psc-mini" onClick={() => update({ hidden: !active.hidden })}>
                {active.hidden ? '显示' : '隐藏'}
              </button>
              <button type="button" className="psc-mini" onClick={remove}>
                删除
              </button>
            </div>
          </div>
          <div className="ed-row-btns">
            <button
              type="button"
              className={`psc-mini${portrait.activeId === active.id && !portrait.drawPart ? ' on' : ''}`}
              onClick={() => {
                portrait.setActiveId(active.id)
                portrait.setDrawPart(null)
              }}
            >
              在预览中移动 / 缩放选框
            </button>
          </div>
          {active.part === 'lip' && (
            <div className="ed-color-line">
              <span>唇色</span>
              <input
                type="color"
                aria-label="唇色"
                value={active.color || DEFAULT_LIP_COLOR}
                onChange={(event) => update({ color: event.target.value })}
              />
              <button type="button" className="psc-mini" style={{ flex: '0 0 auto' }} onClick={() => update({ color: DEFAULT_LIP_COLOR })}>
                默认色
              </button>
            </div>
          )}
          {PORTRAIT_CONTROLS[active.part].map(([key, label, min = 0]) => {
            const reset = key === 'detail' ? 50 : 0
            const value = (active[key as keyof PortraitLayer] as number | undefined) ?? reset
            return (
              <Level
                key={key}
                label={label}
                value={value}
                min={min}
                max={100}
                unit="%"
                reset={reset}
                disabled={active.hidden}
                onChange={(next) => update({ [key]: next } as Partial<PortraitLayer>)}
              />
            )
          })}
          <div className="ed-row-btns">
            <button type="button" className="psc-mini" onClick={resetRegion}>
              重置本区域
            </button>
          </div>
          <p className="psc-hint">边缘自动羽化；调整仅作用于当前照片，批量迁移时保留各自区域。</p>
        </div>
      )}
    </>
  )
}

/* ------------------------------ 边框与信息卡 ------------------------------ */

const CAPTION_FIELD_LABELS: Array<[CaptionField, string]> = [
  ['date', '日期时间'],
  ['place', '地点'],
  ['camera', '拍摄参数'],
  ['device', '设备'],
  ['weather', '天气'],
  ['filter', '游戏滤镜'],
  ['light', '游戏灯光']
]

function FramePanel({
  edit,
  patch,
  aiBusy,
  onSegmentSubject,
  onFillCaption,
  templates,
  onSaveTemplate,
  onDeleteTemplate,
  onImportTemplates
}: {
  edit: PhotoEdit
  patch(patch: Partial<PhotoEdit>): void
  aiBusy: boolean
  onSegmentSubject(): Promise<{ matte: string; size: number } | null>
  onFillCaption(fields: CaptionField[]): Promise<string>
  templates: LibraryTemplate[]
  onSaveTemplate(kind: 'tone' | 'frame' | 'effects', name: string, params: Record<string, unknown>): void
  onDeleteTemplate(id: string): void
  onImportTemplates(items: LibraryTemplate[]): void
}) {
  const [suggestion, setSuggestion] = useState('')
  const [captionHint, setCaptionHint] = useState('')
  const opts = edit.frameOptions ?? {}
  const bySide = Number.isFinite(opts.left)
  const fields = edit.captionFields ?? DEFAULT_CAPTION_FIELDS
  const setOpt = (changes: Partial<FrameOptions>): void => {
    patch({ frameOptions: { ...opts, ...changes } })
  }
  const ensureMatte = async (): Promise<boolean> => {
    if (edit.subject?.matte) return true
    const result = await onSegmentSubject()
    if (!result) return false
    patch({ subject: { matte: result.matte, basis: { rotate: edit.rotate, flipX: edit.flipX, flipY: edit.flipY, crop: edit.crop ? { ...edit.crop } : null }, size: result.size } })
    return true
  }
  const fillCaption = async (): Promise<void> => {
    setCaptionHint('')
    const text = await onFillCaption(fields)
    if (!text) {
      setCaptionHint('这张照片没有可用的拍摄参数，可直接手填。')
      return
    }
    if (!edit.caption.trim()) {
      patch({ caption: text })
      setSuggestion('')
    } else {
      setSuggestion(text)
    }
  }
  return (
    <>
      <div className="psc-group">
        <div className="ed-hist-row">
          <span className="psc-label">画框</span>
        </div>
        <div className="ed-grid3">
          {(
            [
              ['none', '无'],
              ['solid', '纯色'],
              ['glass', '玻璃'],
              ['card', '信息卡']
            ] as Array<[FrameStyle, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={edit.frame === key ? 'on' : ''}
              onClick={() => patch({ frame: key, ...(key === 'none' && edit.cutout ? { cutout: true } : {}) })}
            >
              {label}
            </button>
          ))}
        </div>
        {(edit.frame !== 'none' || edit.breakout) && (
          <>
            <div className="ed-row-btns">
              <button
                type="button"
                className={`psc-mini${bySide ? ' on' : ''}`}
                onClick={() => {
                  const next: FrameOptions = { ...opts }
                  for (const side of ['left', 'right', 'top', 'bottom'] as const) {
                    if (bySide) delete next[side]
                    else next[side] = edit.frameWidth
                  }
                  patch({ frameOptions: next })
                }}
              >
                分别调整四边
              </button>
            </div>
            {bySide ? (
              (
                [
                  ['top', '上'],
                  ['right', '右'],
                  ['bottom', '下'],
                  ['left', '左']
                ] as Array<['top' | 'right' | 'bottom' | 'left', string]>
              ).map(([side, label]) => (
                <Level
                  key={side}
                  label={`${label}留白`}
                  value={opts[side] ?? edit.frameWidth}
                  min={0}
                  max={40}
                  unit="%"
                  reset={6}
                  onChange={(value) => setOpt({ [side]: value })}
                />
              ))
            ) : (
              <Level
                label="留白宽度"
                value={edit.frameWidth}
                min={0}
                max={30}
                unit="%"
                reset={6}
                onChange={(frameWidth) => patch({ frameWidth })}
              />
            )}
            <Level label="圆角" value={opts.radius ?? 0} min={0} max={30} unit="%" onChange={(radius) => setOpt({ radius })} />
            <Level label="阴影" value={opts.shadow ?? 0} min={0} max={30} onChange={(shadow) => setOpt({ shadow })} />
            <div className="ed-row-btns">
              <button
                type="button"
                className={`psc-mini${opts.gradient ? ' on' : ''}`}
                onClick={() => setOpt({ gradient: !opts.gradient })}
              >
                渐变背景
              </button>
              {opts.gradient && (
                <>
                  <span className="psc-hint">渐变终点</span>
                  <input
                    type="color"
                    aria-label="渐变终点"
                    value={opts.endColor || '#debddc'}
                    onChange={(event) => setOpt({ endColor: event.target.value })}
                  />
                </>
              )}
              <span className="psc-hint">{edit.frame === 'glass' ? '玻璃底色' : '边框颜色'}</span>
              <input
                type="color"
                aria-label={edit.frame === 'glass' ? '玻璃底色' : '边框颜色'}
                value={edit.frameColor}
                onChange={(event) => patch({ frameColor: event.target.value })}
              />
            </div>
          </>
        )}
      </div>
      {edit.frame === 'card' && (
        <div className="psc-group">
          <span className="psc-label">信息卡文字</span>
          <div className="ed-row-btns">
            {(['left', 'center', 'right'] as const).map((align) => (
              <button
                key={align}
                type="button"
                className={`psc-mini${(opts.align || 'center') === align ? ' on' : ''}`}
                onClick={() => setOpt({ align })}
              >
                {align === 'left' ? '左' : align === 'center' ? '居中' : '右'}
              </button>
            ))}
          </div>
          <Level
            label="信息字号"
            value={opts.fontSize ?? 4.2}
            min={1}
            max={8}
            step={0.1}
            unit="%"
            reset={4.2}
            onChange={(fontSize) => setOpt({ fontSize })}
          />
          <div className="ed-pills">
            {CAPTION_FIELD_LABELS.map(([name, label]) => (
              <button
                key={name}
                type="button"
                className={`ed-pill${fields.includes(name) ? ' on' : ''}`}
                onClick={() =>
                  patch({
                    captionFields: fields.includes(name)
                      ? fields.filter((field) => field !== name)
                      : [...fields, name]
                  })
                }
              >
                {label}
              </button>
            ))}
          </div>
          <div className="ed-row-btns">
            <button type="button" className="psc-mini" onClick={() => void fillCaption()}>
              填入拍摄参数
            </button>
            {edit.caption && (
              <button type="button" className="psc-mini" onClick={() => patch({ caption: '' })}>
                清空文字
              </button>
            )}
          </div>
          {captionHint && <p className="psc-hint">{captionHint}</p>}
          {suggestion && suggestion !== edit.caption && (
            <>
              <p className="psc-hint">{suggestion}</p>
              <button
                type="button"
                className="psc-mini"
                onClick={() => {
                  patch({ caption: suggestion })
                  setSuggestion('')
                }}
              >
                用读取结果替换文字
              </button>
            </>
          )}
          <textarea
            className="psc-input"
            aria-label="信息卡文字"
            maxLength={160}
            rows={3}
            placeholder="相机、地点与日期…"
            value={edit.caption}
            onChange={(event) => patch({ caption: event.target.value })}
          />
          <p className="psc-hint">文字会绘入信息卡底部；模板或批量同步只为文字为空的信息卡自动填入。</p>
        </div>
      )}
      <div className="psc-group">
        <span className="psc-label">选区与轮廓</span>
        <div className="ed-row-btns">
          <button
            type="button"
            className={`psc-mini${edit.cutout ? ' on' : ''}`}
            disabled={aiBusy}
            onClick={() => {
              if (edit.cutout) {
                patch({ cutout: false })
                return
              }
              void (async () => {
                if (!(await ensureMatte())) return
                patch({ cutout: true, frame: 'none', breakout: false })
              })()
            }}
          >
            {aiBusy ? '识别主体中…' : '透明背景'}
          </button>
          <button
            type="button"
            className={`psc-mini${edit.breakout ? ' on' : ''}`}
            disabled={aiBusy}
            onClick={() => {
              if (edit.breakout) {
                patch({ breakout: false })
                return
              }
              void (async () => {
                if (!(await ensureMatte())) return
                patch({ breakout: true, cutout: false })
              })()
            }}
          >
            主体突破边框
          </button>
        </div>
        <Level
          label="描边宽度"
          value={edit.outline}
          min={0}
          max={30}
          unit="‰"
          onChange={(value) => {
            if (value <= 0 || edit.subject?.matte) {
              patch({ outline: value })
              return
            }
            void (async () => {
              if (!(await ensureMatte())) return
              patch({ outline: value })
            })()
          }}
        />
        <div className="ed-color-line">
          <span>描边颜色</span>
          <input
            type="color"
            aria-label="描边颜色"
            value={edit.outlineColor}
            onChange={(event) => patch({ outlineColor: event.target.value })}
          />
          <button type="button" className="psc-mini" style={{ flex: '0 0 auto' }} onClick={() => patch({ outlineColor: '#ffffff' })}>
            默认色
          </button>
        </div>
        <p className="psc-hint">
          {edit.subject?.matte
            ? '已生成主体蒙版，透明背景、外描边与突破边框共用同一轮廓；透明背景与突破边框互斥。'
            : '透明背景、外描边与突破边框需要先识别主体（首次开启会自动调用宿主本机 AI）。模型可在「设置 → AI 模型」下载或切换。'}
        </p>
      </div>
      <SavedTemplates
        kind="frame"
        label="边框模板"
        templates={templates}
        currentParams={() => makeFrameParams(edit)}
        onApply={(params) => patch(applyFrameParams(params))}
        onSave={onSaveTemplate}
        onDelete={onDeleteTemplate}
        onImport={onImportTemplates}
      />
    </>
  )
}

/* ------------------------------ 主面板 ------------------------------ */

export function EditPanel({
  edit,
  patch,
  reset,
  tab,
  setTab,
  source,
  files,
  activeId,
  onSelectFile,
  onRemoveFile,
  reference,
  referenceLabel,
  referenceLoading,
  onPickReference,
  onClearReference,
  region,
  portrait,
  faces,
  faceBusy,
  onDetectFaces,
  aiBusy,
  aiError,
  onSegmentSubject,
  onHeal,
  onFillCaption,
  favoriteFilters,
  onToggleFavoriteFilter,
  templates,
  onSaveTemplate,
  onDeleteTemplate,
  onImportTemplates
}: {
  edit: PhotoEdit
  patch(patch: Partial<PhotoEdit>): void
  reset(): void
  tab: EditTab
  setTab(tab: EditTab): void
  source?: PhotoSource
  files: MediaFile[]
  activeId: number | null
  onSelectFile(id: number): void
  onRemoveFile(id: number): void
  reference?: PhotoSource | null
  referenceLabel?: string
  referenceLoading?: boolean
  onPickReference(): void
  onClearReference(): void
  region: RegionUi
  portrait: PortraitUi
  faces: FaceBox[] | null
  faceBusy: boolean
  onDetectFaces(): void
  aiBusy: boolean
  aiError: string
  onSegmentSubject(): Promise<{ matte: string; size: number } | null>
  onHeal(): Promise<boolean>
  onFillCaption(fields: CaptionField[]): Promise<string>
  favoriteFilters: string[]
  onToggleFavoriteFilter(id: string): void
  templates: LibraryTemplate[]
  onSaveTemplate(kind: 'tone' | 'frame' | 'effects', name: string, params: Record<string, unknown>): void
  onDeleteTemplate(id: string): void
  onImportTemplates(items: LibraryTemplate[]): void
}) {
  useEffect(() => {
    ensureStyle(STYLE_ID, EDIT_STYLES)
  }, [])
  return (
    <>
      {files.length > 1 && (
        <div className="psc-group">
          <span className="psc-label">选择要编辑的图片</span>
          <div className="wb-thumbs">
            {files.map((file, index) => (
              <div className="wb-thumb-wrap" key={file.id}>
                <button
                  type="button"
                  className={`wb-thumb${activeId === file.id ? ' on' : ''}`}
                  title={file.fileName}
                  onClick={() => onSelectFile(file.id)}
                >
                  <img
                    loading="lazy"
                    alt=""
                    src={MSM_HOST.sdk.thumbnailUrl(file.thumbnailPath ?? file.filePath, 'low')}
                  />
                  <span className="wb-thumb-no">{index + 1}</span>
                </button>
                <button
                  type="button"
                  className="wb-thumb-del"
                  aria-label={`移除 ${file.fileName}`}
                  title="移除这张图片"
                  onClick={() => onRemoveFile(file.id)}
                >
                  <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                    <path d="M6 6l12 12M18 6 6 18" />
                  </svg>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="ed-tabs">
        {EDIT_TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`ed-tab${tab === item.key ? ' on' : ''}`}
            onClick={() => setTab(item.key)}
          >
            {item.label}
          </button>
        ))}
        <button type="button" className="ed-tab" onClick={reset} title="清空这张图片的全部编辑">
          重置全部
        </button>
      </div>
      {tab === 'tone' && (
        <TonePanel key={activeId ?? 'none'} edit={edit} patch={patch} source={source} />
      )}
      {tab === 'filters' && (
        <FiltersPanel
          edit={edit}
          patch={patch}
          source={source}
          favorites={favoriteFilters}
          onToggleFavorite={onToggleFavoriteFilter}
          templates={templates}
          onSaveTemplate={onSaveTemplate}
          onDeleteTemplate={onDeleteTemplate}
          onImportTemplates={onImportTemplates}
        />
      )}
      {tab === 'color' && (
        <ColorPanel
          edit={edit}
          patch={patch}
          source={source}
          reference={reference}
          referenceLabel={referenceLabel}
          referenceLoading={referenceLoading}
          onPickReference={onPickReference}
          onClearReference={onClearReference}
        />
      )}
      {tab === 'curves' && <CurvesPanel edit={edit} patch={patch} />}
      {tab === 'crop' && <CropPanel edit={edit} patch={patch} source={source} />}
      {tab === 'mask' && (
        <MaskPanel
          edit={edit}
          patch={patch}
          region={region}
          aiBusy={aiBusy}
          aiError={aiError}
          onSegmentSubject={onSegmentSubject}
        />
      )}
      {tab === 'local' && (
        <LocalPanel
          edit={edit}
          patch={patch}
          region={region}
          aiBusy={aiBusy}
          aiError={aiError}
          onSegmentSubject={onSegmentSubject}
        />
      )}
      {tab === 'heal' && (
        <HealPanel edit={edit} patch={patch} region={region} aiBusy={aiBusy} aiError={aiError} onHeal={onHeal} />
      )}
      {tab === 'portrait' && (
        <PortraitPanel
          edit={edit}
          patch={patch}
          portrait={portrait}
          faces={faces}
          faceBusy={faceBusy}
          onDetectFaces={onDetectFaces}
        />
      )}
      {tab === 'effects' && (
        <EffectsPanel
          edit={edit}
          patch={patch}
          templates={templates}
          onSaveTemplate={onSaveTemplate}
          onDeleteTemplate={onDeleteTemplate}
          onImportTemplates={onImportTemplates}
        />
      )}
      {tab === 'frame' && (
        <FramePanel
          edit={edit}
          patch={patch}
          aiBusy={aiBusy}
          onSegmentSubject={onSegmentSubject}
          onFillCaption={onFillCaption}
          templates={templates}
          onSaveTemplate={onSaveTemplate}
          onDeleteTemplate={onDeleteTemplate}
          onImportTemplates={onImportTemplates}
        />
      )}
    </>
  )
}
