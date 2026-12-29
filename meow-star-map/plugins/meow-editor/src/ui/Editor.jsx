import {TemplateCenter} from './TemplateCenter.jsx'
import {LayoutTemplate} from 'lucide-react'
import {EffectsPanel} from './Effects.jsx'
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { converter, formatHex } from 'culori'
import {
  PanelsTopLeft,Brush,Eraser,ChartSpline, ArrowLeft, Bookmark, Check, ChevronLeft, ChevronRight, CircleX, Columns2, Copy,
  Crop, Download, Film, FlipHorizontal2, FlipVertical2, Frame, ImagePlus, Images,
  Lasso, LoaderCircle, Maximize, Minus, Palette, Pipette, Plus, Redo2, RotateCcw,
  RotateCw, ScanLine, SlidersHorizontal, Sparkles, Trash2, Undo2, X
} from 'lucide-react'
import './editor.css'
import {Button,Row,Section,Details,Choice,Level,CheckRow,SwitchRow,ColorRow} from './controls.jsx'
import {useDraftHistory,restoreDraft} from './useDraftHistory.js'
import {insertAt,updatePoint,removePoint} from './outline.js'
import {defaultCaptionFields,fieldCaption} from '../game.js'
import {PortraitPanel,usePortrait} from './Portrait.jsx'
import {ScanFace,WandSparkles} from 'lucide-react'
import {AutoTone} from './AutoTone.jsx'
import {FaceBoxes} from './FaceBoxes.jsx'
import {Thumbnail} from './Thumbnail.jsx'
import {PhotoHandoff} from './PhotoHandoff.jsx'
import {usePreview,PreviewImage} from './Preview.jsx'
import {readable as bytes} from './api.js'
import {
  NavIndicator,Skeleton,Select,useContentTransition,useMotionLevel,useMotionTokens,
  cancelOwned,getLayerController,currentVisual,playOwned,useMotionBudget
} from './motion/index.js'

const tabs = [
  ['tune', '调整', SlidersHorizontal], ['geometry', '裁切', Crop], ['filters', '滤镜', Sparkles],
  ['color', '色彩', Palette], ['advanced','曲线',ChartSpline], ['mask', '选区', Lasso], ['local','局部',Brush], ['heal','消除',Eraser], ['portrait','人像',ScanFace], ['effects','特效',WandSparkles], ['frame', '边框', Frame], ['save', '导出', Download]
]
import {orderedTools} from '../preferences.js'
import {useWorkbench,PanelLayout,shortcut,keyLabel} from './Workbench.jsx'
import {GalleryLooks} from './GalleryLooks.jsx'
import {ShareSize} from './ShareSize.jsx'
import {startingRecipe,toneGroups,groups} from '../recipe.js'
import {prepareSync} from './batch.js'
import {BatchPanel} from './BatchPanel.jsx'
import {HealPanel,LocalPanel,MaskCanvas,useRegions} from './Local.jsx'
import {Advanced} from './Advanced.jsx'
import {nearestBand} from '../tone.js'
import {Styles} from './Styles.jsx'
const bounds = (n, min = 0, max = 1) => Math.max(min, Math.min(max, n))
const describe = error => error?.message || '操作未完成，请重试'
const rgb = converter('rgb'), lab = converter('lab'), hsv = converter('hsv')
const shelfKey = 'editor.palettes.v1'
const percent = n => (n * 100).toFixed(3) + '%'
const ready = f => !f.isMissing && !f.isCorrupted && !f.isDeleted

const STRIP_PITCH = 66
// The selection lives in strip coordinates. Native scrolling and virtual
// recycling move the frame and the thumbnails together, even at either end.
function StripMarker({ index, rail }) {
  const marker = useRef(null), previous = useRef(index), effect = useRef(null)
  const { pressure } = useMotionBudget()
  const tokens = useMotionTokens()
  useLayoutEffect(() => () => effect.current?.cancel(), [])
  useLayoutEffect(() => {
    const el = marker.current
    const steps = previous.current - index
    previous.current = index
    const delta = steps * STRIP_PITCH + (effect.current ? currentVisual(el).x : 0)
    effect.current?.cancel()
    effect.current = null
    if (!steps || Math.abs(steps) > 3 || !rail.current || Math.abs(delta) > rail.current.clientWidth / 2) return
    effect.current = playOwned(el, [
      { translate: delta + 'px 0px' }, { translate: '0px 0px' }
    ], { duration: tokens.ms.release, easing: tokens.ease.rise }, { decorative: true, pressure })
  }, [index, rail, pressure, tokens])
  return <span ref={marker} className="mep-strip-marker" aria-hidden="true" style={{left:index * STRIP_PITCH}} />
}

function Strip({ files, index, select, api, book, visible }) {
  const rail = useRef(null)
  const focusAfterScroll = useRef(null)
  const getItemKey = useMemo(() => i => files[i].id, [files])
  const galleryLevel = useMotionLevel('gallery')
  const overscan = galleryLevel === 'full' ? 4 : 2
  const virtual = useVirtualizer({
    horizontal: true, count: files.length, getItemKey, getScrollElement: () => rail.current,
    estimateSize: () => STRIP_PITCH, overscan
  })
  useLayoutEffect(() => {
    if (visible) virtual.scrollToIndex(index, { align: 'auto' })
    else focusAfterScroll.current = null
  }, [index, virtual, visible])
  // The destination can be outside the mounted window. Restore keyboard focus
  // only when the requested thumbnail exists, without moving a modal's focus.
  useLayoutEffect(() => {
    const request = focusAfterScroll.current
    if (!request || !visible) return
    const focused = document.activeElement
    if (request.id !== files[index].id || (focused !== request.source && focused !== document.body)) {
      focusAfterScroll.current = null
      return
    }
    const target = rail.current.querySelector('[aria-pressed="true"]')
    if (target) {
      focusAfterScroll.current = null
      target.focus({ preventScroll: true })
    }
  })
  function keys(e) {
    if (!visible || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
    const from = +e.target.dataset.index
    if (!Number.isInteger(from)) return
    const next = {ArrowLeft:from-1,ArrowRight:from+1,Home:0,End:files.length-1}[e.key]
    if (next == null) return
    e.preventDefault()
    e.stopPropagation()
    if (!files[next]) return
    if (index === next) {
      rail.current.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true })
      return
    }
    focusAfterScroll.current = { id: files[next].id, source: e.target }
    select(next)
  }
  useEffect(() => {
    const el = rail.current
    if (!el) return undefined
    // Non-passive wheel handling: consume vertical wheel only while the strip
    // can scroll further so it never chains into outer host scrolling.
    const onWheel = (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      const max = el.scrollWidth - el.clientWidth
      if (max <= 0) return
      const next = el.scrollLeft + e.deltaY
      if ((e.deltaY < 0 && el.scrollLeft > 0) || (e.deltaY > 0 && el.scrollLeft < max - 0.5)) {
        e.preventDefault()
        el.scrollLeft = Math.max(0, Math.min(max, next))
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])
  return <div className="mep-strip">
    <Button icon={ChevronLeft} title="上一项" disabled={index <= 0} onClick={() => select(index - 1)}/>
    <div ref={rail} className="mep-scroll" onKeyDown={keys}>
      <div style={{ width: virtual.getTotalSize(), position: 'relative', height: '100%' }}>
        {visible && galleryLevel === 'full' && <StripMarker index={index} rail={rail}/>}
        {virtual.getVirtualItems().map(v => {
          const f = files[v.index]
          return <button key={v.key} type="button" data-index={v.index} data-tip={f.fileName} aria-label={f.fileName}
            aria-pressed={v.index === index} className="mep-thumb" style={{ left: v.start }} onClick={() => select(v.index)}>
            <Thumbnail api={api} file={f}/>
            {f.fileType === 'video' && <Film size={13} aria-hidden/>}
            {book[f.id]?.now && book[f.id].now !== startingRecipe(f) && <i data-tip="已调整" aria-label="已调整"/>}
          </button>
        })}
      </div>
    </div>
    <Button icon={ChevronRight} title="下一项" disabled={index + 1 === files.length} onClick={() => select(index + 1)}/>
    <span className="mep-count">{index + 1} / {files.length}</span>
  </div>
}

function Histogram({ api, id, page, active, visible, tuning }) {
  const [result, setData] = useState(null)
  const data = result?.id === id && result.page === page ? result : null
  const histogram = useRef(null)
  const {timers,ms} = useMotionTokens()
  useContentTransition(histogram, data, {group:'feedback', axis:'none', visible, ms:ms.quick, decorative:true})
  useEffect(() => {
    if (!active || data) return
    const ac = new AbortController()
    const timer=setTimeout(()=>{
      api.analyze(id, ac.signal, page).then(x => !ac.signal.aborted && setData({...x,id,page}))
        .catch(() => !ac.signal.aborted && setData({id,page,error:true}))
    },timers.histogram)
    return () => {clearTimeout(timer);ac.abort()}
  }, [id,page,active,api,timers.histogram,data])
  const bins = data?.histogram || []
  const peak = Math.max(1, ...bins)
  return <><div className="mep-hist" aria-busy={!data}>
    <Row title="原图直方图"><span>{data?.flags?.join(' · ')}</span></Row>
    {bins.length ? <svg ref={histogram} role="img" aria-label="原图亮度分布" viewBox="0 0 256 62" preserveAspectRatio="none">
      {[64,128,192].map(x => <path key={x} d={'M' + x + ',0 V62'} stroke="var(--me-line)"/>)}
      <path d={'M0,62 ' + bins.map((v, i) => 'L' + i + ',' + (61 - Math.sqrt(v / peak) * 59)).join(' ') + ' L256,62Z'}
        fill="var(--me-accent)" fillOpacity=".38" stroke="var(--me-accent)" strokeWidth=".8"/>
    </svg> : data?.error ? <div className="mep-hint" role="alert">无法读取直方图</div> :
      <div className="mep-hint" role="status">正在读取亮度分布…<Skeleton height={6} className="mep-hist-load"/></div>}
  </div><AutoTone key={id+'-'+page} id={id} auto={data?.auto} api={api} {...tuning}/></>
}

function Tuning({ api, file, p, adjust, perform, faces, tool, busy, active, visible,files,setBusy,history }) {
  const levels = [
    ['exposure', '曝光', -3, 3, 0.05, ' EV'], ['contrast', '对比度', -100, 100],
    ['saturation', '饱和度', -100, 100], ['temperature', '色温', -100, 100],
    ['sharpen', '锐化', 0, 100], ['denoise', '降噪', 0, 100]
  ]
  const reset = items => <Button className="mep-minor" onClick={() => adjust(Object.fromEntries(items.map(([key]) => [key, 0])))}>复位</Button>
  const controls = items => items.map(([key, label, min, max, step, unit]) =>
    <Level key={key} label={label} min={min} max={max} step={step} unit={unit} value={p[key]}
      tint={key === 'temperature' ? 'linear-gradient(to right,#7da7e9,#acabb0,#eab767)' : undefined}
      change={v => adjust({ [key]: v }, key)}/>)
  return <>
    <Histogram tuning={{p,adjust,busy,files,setBusy,history}} api={api} id={file.id} page={p.page} active={active} visible={visible}/>
    <Section title="人脸位置" action={<Button icon={ScanLine} disabled={busy} onClick={()=>perform('faces')}>检测人脸</Button>}>
      <p className="mep-hint">{tool==='faces'&&faces?'检测到 '+faces.length+' 张人脸 · 框内为置信度':'本机按需检测，仅显示位置和置信度。'}</p>
    </Section>
    <Section title="光线与色彩" action={reset(levels.slice(0, 4))}>{controls(levels.slice(0, 4))}</Section>
    <Section title="细节" action={reset(levels.slice(4))}>{controls(levels.slice(4))}</Section>
  </>
}

function Geometry({ p, adjust, tool, setTool, ratio }) {
  const { crop } = p
  const original = tool === 'crop'
  function centerCrop(r) {
    const w = Math.min(1, r / ratio), h = Math.min(1, ratio / r)
    adjust({ crop: { x: (1 - w) / 2, y: (1 - h) / 2, w, h } })
  }
  return <>
    <Section title="方向">
      <div className="mep-pair">
        <Button title="向左旋转 90°" icon={RotateCcw} onClick={() => adjust({ rotate: (p.rotate + 270) % 360 })}>左转</Button>
        <Button title="向右旋转 90°" icon={RotateCw} onClick={() => adjust({ rotate: (p.rotate + 90) % 360 })}>右转</Button>
        <Button icon={FlipHorizontal2} active={p.flipX} onClick={() => adjust({ flipX: !p.flipX })}>水平翻转</Button>
        <Button icon={FlipVertical2} active={p.flipY} onClick={() => adjust({ flipY: !p.flipY })}>垂直翻转</Button>
      </div>
      <p className="mep-hint">当前旋转 {p.rotate}°{original && '，完成取景后预览方向调整'}</p>
    </Section>
    <Section title="取景" action={<Button className="mep-minor" disabled={!crop} onClick={() => adjust({ crop: undefined })}>清除裁切</Button>}>
      <Button className="mep-wide" active={original} icon={original ? Check : Crop} onClick={() => setTool(original ? null : 'crop')}>
        {original ? '完成取景' : '在原图上框选'}
      </Button>
      {original && <>
        <div className="mep-pair">
          {[['1 : 1', 1], ['4 : 3', 4 / 3], ['3 : 4', 3 / 4], ['16 : 9', 16 / 9]].map(([name, r]) =>
            <Button key={name} onClick={() => centerCrop(r)}>{name}</Button>)}
        </div>
        <p className="mep-hint">拖动选框移动位置，拖动四角调整范围。</p>
      </>}
      {crop && <Row title="保留范围"><span>{Math.round(crop.w * 100)}% × {Math.round(crop.h * 100)}%</span></Row>}
      {(p.subject.length > 0 || p.protect.length > 0) && <p className="mep-hint">改变取景后请重新检查主体与保护区。</p>}
    </Section>
  </>
}

function Filters({ p, adjust, api,file,history }) {
  return <><Section title="色调预设">
    <GalleryLooks key={file.id} {...{p,adjust,api,file,history}}/>
    <p className="mep-hint">预设与手动调整叠加。选择原色可单独移除预设。</p>
    {p.preset!=='none'&&<Level label="滤镜强度" value={p.presetStrength??100} unit="%" reset={100} change={presetStrength=>adjust({presetStrength},'presetStrength')}/>}
  </Section><Styles key={file.id} {...{api,file,history}} kind="tone"/></>
}

function SwatchInfo({ color, api, visible }) {
  const codes = useRef(null)
  useContentTransition(codes, color, {group:'feedback', axis:'none', visible, initial:true, decorative:true})
  const rgbValue = rgb(color)
  if (!rgbValue) return null
  const channels = [rgbValue.r, rgbValue.g, rgbValue.b]
  const { h, s, v } = hsv(color), { l, a, b } = lab(color)
  const light = Math.max(...channels)
  const list = [
    ['HEX', color.toUpperCase()], ['RGB', channels.map(x => Math.round(255 * x)).join('  ')],
    ['HSB', Math.round(h || 0) + '°  ' + Math.round(s * 100) + '%  ' + Math.round(v * 100) + '%'],
    ['LAB', [l, a, b].map(x => x.toFixed(1)).join('  ')],
    ['CMYK 约', [...channels.map(x => light ? 1 - x / light : 0), 1 - light].map(x => Math.round(x * 100) + '%').join(' ')]
  ]
  async function copy(value) {
    try { await navigator.clipboard.writeText(value); api.toast('已复制 ' + value, 'success') }
    catch { api.toast('无法访问剪贴板，请手动复制', 'error') }
  }
  return <div className="mep-codes" ref={codes}>{list.map(([name, code]) =>
    <button type="button" key={name} data-tip={'复制 ' + name} onClick={() => copy(code)}>
      <span>{name}</span><code>{code}</code><Copy size={11}/>
    </button>)}</div>
}

function PaletteTools({ api, file, files, history, tool, setTool, colors, setColors, visible }) {
  const { params: p, referenceId } = history.now
  const palette = useRef(null)
  useContentTransition(palette, colors.join(','), { group:'feedback', visible, distance:3, decorative:true })
  const [amount, amountTo] = useState(6)
  const [active, activeTo] = useState(-1)
  const [shelf, shelfTo] = useState(null)
  const [busy, busyTo] = useState(false)
  const [more, moreTo] = useState([])
  const [search, searchTo] = useState('')
  const selected = active >= 0 && active < colors.length ? active : colors.length - 1
  useEffect(() => {
    let stopped = false
    api.storage.get(shelfKey).then(values => {
      if (!stopped) shelfTo(Array.isArray(values) ? values.filter(row =>
        Array.isArray(row) && row.length && row.length <= 10 && row.every(c => /^#[a-f\d]{6}$/i.test(c))) : [])
    }).catch(() => { if (!stopped) api.toast('读取已存色卡失败', 'error') })
    return () => { stopped = true }
  }, [])
  useEffect(() => {
    let stopped = false
    const timer = setTimeout(async () => {
      try {
        const res = await api.invoke('media:list', {
          pageSize: 200, scope: 'all', mediaSource: 'all', hideDuplicates: false, keyword: search.trim()
        })
        if (!stopped) moreTo(res.files)
      } catch { if (!stopped) api.toast('无法读取参考图库', 'error') }
    }, search ? 250 : 0)
    return () => { stopped = true; clearTimeout(timer) }
  }, [api, search])
  const references = useMemo(() => {
    const unique = new Map()
    for (const f of (search.trim() ? more : [...files, ...more])) {
      if (f.id !== file.id && f.fileType === 'image' && ready(f)) unique.set(f.id, f)
    }
    return [...unique.values()]
  }, [file.id, files, more, search])
  async function save(list, okMsg = '已收藏当前色卡', errMsg = '保存色卡失败') {
    try { await api.storage.set(shelfKey, list); shelfTo(list); api.toast(okMsg, 'success'); return true }
    catch (e) { api.toast(errMsg + ' · ' + describe(e), 'error'); return false }
  }
  async function extract() {
    busyTo(true)
    try {
      const found = await api.palette(file.id, amount, undefined, p.page)
      setColors(found.map(c => formatHex(c)).filter(Boolean))
      activeTo(-1)
    } catch (e) { if (e?.name !== 'AbortError') api.toast(describe(e), 'error') }
    finally { busyTo(false) }
  }
  function match(id, targetColors) {
    history.update({ referenceId: id, params: { ...p, targetColors, match: id || targetColors.length ? p.match || 60 : 0 } })
  }
  function favoriteColors() {
    if (!shelf) return
    if (shelf.some(row => row.join() === colors.join())) { api.toast('这组色卡已在收藏中'); return }
    save([colors, ...shelf.filter(row => row.join() !== colors.join())].slice(0, 60))
  }
  return <>
    <Section title="提取色卡" action={<Button className="mep-minor" disabled={!colors.length} onClick={() => setColors([])}>清空</Button>}>
      <Level label="提取数量" value={amount} min={1} max={10} change={amountTo} reset={6}/>
      <div className="mep-pair">
        <Button disabled={busy} onClick={extract}>{busy ? <LoaderCircle size={16} className="me-spin"/> : <ScanLine size={16}/>}原图取色</Button>
        <Button icon={Pipette} active={tool === 'sample'} onClick={() => {
          activeTo(-1); setTool(tool === 'sample' ? null : 'sample')
        }}>画面取色</Button>
      </div>
      {tool === 'sample' && <p className="mep-hint">点击预览图取色，保留最近 10 个色点。</p>}
      {!!colors.length && <>
        <div className="mep-swatches" ref={palette}>{colors.map((c, i) =>
          <button type="button" key={i} data-tip={c} aria-label={c} aria-pressed={i === selected}
            style={{ backgroundColor: c }} onClick={() => activeTo(i)}/>)}</div>
        <SwatchInfo color={colors[selected]} api={api} visible={visible}/>
        <div className="mep-pair">
          <Button icon={Bookmark} disabled={!shelf} onClick={favoriteColors}>收藏</Button>
          <Button onClick={() => match(null, colors)}>仿此色卡</Button>
        </div>
      </>}
    </Section>
    <Section title="仿色" action={<Button className="mep-minor" disabled={!referenceId && !p.targetColors.length}
      onClick={() => match(null, [])}>移除参考</Button>}>
      <input type="text" value={search} maxLength={200} placeholder="搜索参考照片" aria-label="搜索参考照片"
        onChange={e => searchTo(e.target.value)}/>
      <Select aria-label="参考照片" value={referenceId ?? ''} onChange={e => match(+e.target.value || null, [])}>
        <option value="">{p.targetColors.length ? '已选色卡' : search ? (references.length ? '从结果选择' : '未找到参考照片') : '从本组与最近照片选择'}</option>
        {referenceId && !references.some(f => f.id === referenceId) && <option value={referenceId}>已选参考照片</option>}
        {references.map(f => <option key={f.id} value={f.id}>{f.fileName}</option>)}
      </Select>
      {!!p.targetColors.length && <div className="mep-band">{p.targetColors.map((c, i) => <i key={i} style={{ backgroundColor: c }}/>)}</div>}
      <Level label="仿色强度" value={p.match} unit="%" disabled={!referenceId && !p.targetColors.length}
        change={match => history.adjust({ match }, 'match')}/>
      <SwitchRow title="保留原始明暗" value={p.matchLight} change={matchLight=>history.adjust({matchLight})}/>
      <SwitchRow title="保护肤色" value={p.matchSkin} change={matchSkin=>history.adjust({matchSkin})}/>
    </Section>
    {!!shelf?.length && <Section title={'收藏色卡 · ' + shelf.length}>{shelf.map((row, i) =>
      <div key={i} className="mep-row">
        <button type="button" className="mep-band" data-tip="载入色卡" aria-label="载入色卡" onClick={() => { setColors(row); activeTo(-1) }}>
          {row.map((c, j) => <i key={j} style={{ backgroundColor: c }}/>)}
        </button>
        <Button icon={Trash2} title="移除收藏" onClick={() => save(shelf.filter((_, j) => i !== j), '已移除收藏色卡', '移除色卡失败')}/>
      </div>)}</Section>}
  </>
}

function Masks({ p, adjust, tool, setTool, history, perform, busy }) {
  return <>
    <Section title="主体抠图">
      <Button icon={Sparkles} className="mep-wide" disabled={busy} aria-busy={busy} onClick={()=>perform('segment')}>离线主体抠图</Button>
      <p className="mep-hint">识别后自动切换到透明 PNG。可编辑前景轮廓、细化边缘或直接撤销。</p>
    </Section>
    {['protect', 'subject'].map(key => {
      const drawing = tool === key, protect = key === 'protect', points = p[key]
      return <Section key={key} title={protect ? '调色保护区' : '前景轮廓'}
        action={<Button className="mep-minor" disabled={!points.length} onClick={() => adjust(
          protect ? { protect: [] } : { subject: [], breakout: false, outline: 0, matte:null, cutout:false }
        )}>清除</Button>}>
        <p className="mep-hint">{protect ? '圈选区内保留原有色彩与细节。' : '沿主体边缘标记前景，其余区域作为背景。'}</p>
        <div className="mep-pair">
          <Button icon={drawing ? Check : Lasso} active={drawing} onClick={() => setTool(drawing ? null : key)}>
            {drawing ? '完成圈选' : points.length ? '编辑选区' : '开始圈选'}
          </Button>
          <Button disabled={!points.length} onClick={() => adjust(removePoint(key,points,points.length-1))}>撤回一点</Button>
        </div>
        {(drawing || !!points.length) && <p className="mep-hint">{points.length} 个点 · {points.length < 3 ? '请至少标记 3 个点' : '拖动调点，点击边线插点，右键删点。放大后按 Shift 拖动画面。'}</p>}
        {!protect && <>
          <Button className="mep-wide" disabled={busy || points.length < 3} onClick={()=>perform('refine')}>细化前景边缘</Button>
          <SwitchRow title="透明背景" disabled={points.length < 3} value={p.cutout} change={cutout=>cutout?
            history.update({format:'png',params:{...p,cutout,frame:'none',breakout:false}}):adjust({cutout})}/>
          <SwitchRow title="主体突破边框" disabled={points.length < 3} value={p.breakout} change={breakout => adjust({ breakout,cutout:false })}/>
          <Level label="描边宽度" max={30} unit="‰" disabled={points.length < 3} value={p.outline} change={outline => adjust({ outline }, 'outline')}/>
          <ColorRow title="描边颜色" value={p.outlineColor} change={outlineColor => adjust({ outlineColor }, 'outlineColor')}/>
        </>}
      </Section>
    })}
  </>
}

function Framing({ api, file, p, adjust, visible,history,isCurrent }) {
  const [meta,report]=useState(null)
  const latest=useRef(p),attempt=useRef(0)
  latest.current=p
  useEffect(()=>()=>{attempt.current++},[file.id])
  const details=meta?.id===file.id?meta:null
  const {frameOptions:o={}}=p
  const bySide=Number.isFinite(o.left)
  const set=(changes,key)=>adjust({frameOptions:{...o,...changes}},key)
  const fields=p.captionFields||defaultCaptionFields
  async function metadata() {
    const request=++attempt.current
    try {
      const info=await api.details(file)
      if(request!==attempt.current||!isCurrent())return
      const text=fieldCaption(info,latest.current.captionFields||defaultCaptionFields)
      report({...info,id:file.id})
      if(!text){api.toast(info.message||'这张照片没有可用的拍摄参数');return}
      if(!latest.current.caption)adjust({caption:text})
    }catch(e){api.toast(describe(e),'error')}
  }
  const suggestion=details&&fieldCaption(details,fields)
  return <>
    <Section title="画框">
      <Choice label="画框样式" value={p.frame} visible={visible} change={frame => adjust({ frame, cutout:frame==='none'&&p.cutout })}
        options={[['none','无'],['solid','纯色'],['glass','玻璃'],['card','信息卡']]}/>
      {(p.frame !== 'none' || p.breakout) && <Details visible={visible} revision={p.frame}>
        <SwitchRow title="分别调整四边" value={bySide} change={value=>{
          const next={...o}
          for(const side of ['left','right','top','bottom']){if(value)next[side]=p.frameWidth;else delete next[side]}
          adjust({frameOptions:next})
        }}/>
        {bySide?[['top','上'],['right','右'],['bottom','下'],['left','左']].map(([side,label])=>
          <Level key={side} label={label+'留白'} value={o[side]??p.frameWidth} max={40} reset={6} unit="%" change={n=>set({[side]:n},side)}/>):
        <Level label="留白宽度" value={p.frameWidth} max={30} reset={6} unit="%" change={frameWidth => adjust({ frameWidth }, 'frameWidth')}/>}
        <Level label="圆角" value={o.radius||0} max={30} unit="%" change={radius=>set({radius},'radius')}/>
        <Level label="阴影" value={o.shadow||0} max={30} change={shadow=>set({shadow},'shadow')}/>
        <SwitchRow title="渐变背景" value={o.gradient} change={gradient=>set({gradient})}/>
        {o.gradient&&<ColorRow title="渐变终点" value={o.endColor||'#debddc'} change={endColor=>set({endColor},'endColor')}/>}

        <ColorRow title={p.frame === 'glass' ? '玻璃底色' : '边框颜色'} value={p.frameColor} change={frameColor => adjust({ frameColor }, 'frameColor')}/>
      </Details>}
      {p.frame === 'card' && <Details visible={visible}>
        <Choice label="文字对齐" value={o.align||'center'} visible={visible} options={[['left','左'],['center','居中'],['right','右']]} change={align=>set({align})}/>
        <Level label="信息字号" unit="%" min={1} max={8} step={.1} reset={4.2} value={o.fontSize??4.2} change={fontSize=>set({fontSize},'fontSize')}/>
        <div className="mep-pair">
          {[['date','日期时间'],['place','地点'],['camera','拍摄参数'],['device','设备'],['weather','天气'],['filter','游戏滤镜'],['light','游戏灯光']].map(([name,label])=>
            <CheckRow key={name} title={label} value={fields.includes(name)} change={v=>adjust({captionFields:v?[...fields,name]:fields.filter(f=>f!==name)})}/>)}
        </div>
        <p className="mep-hint">模板和批量同步只为文字为空的照片填入勾选信息，保留已有文字。</p>
        <Row title="信息卡文字"><Button className="mep-minor" onClick={metadata}>{details?'重新读取':'填入拍摄参数'}</Button></Row>
        {details?.message&&<p role="status" className="mep-hint">{details.message}</p>}
        {suggestion&&suggestion!==p.caption&&<>
          <p className="mep-hint">{suggestion}</p>
          <Button onClick={()=>adjust({caption:suggestion})}>用读取结果替换文字</Button>
        </>}
        <textarea aria-label="信息卡文字" maxLength={160} rows={3} placeholder="相机、地点与日期…" value={p.caption}
          onChange={e => adjust({ caption: e.target.value }, 'caption')}/>
      </Details>}
    </Section>
    <Section title="文字水印">
      <input type="text" aria-label="水印内容" placeholder="输入署名或文字" maxLength={100} value={p.watermark}
        onChange={e => adjust({ watermark: e.target.value }, 'watermark')}/>
      <Row title="位置">
        <Select aria-label="水印位置" value={p.watermarkPosition} onChange={e => adjust({ watermarkPosition: e.target.value })}>
          {[['tl','左上'],['tr','右上'],['center','居中'],['bl','左下'],['br','右下']].map(([key, name]) =>
            <option key={key} value={key}>{name}</option>)}
        </Select>
      </Row>
      <ColorRow title="文字颜色" value={p.watermarkColor} change={watermarkColor => adjust({ watermarkColor }, 'watermarkColor')}/>
      <Level label="字号" unit="%" min={1} max={12} reset={4} value={p.watermarkSize} change={watermarkSize => adjust({ watermarkSize }, 'watermarkSize')}/>
      <Level label="不透明度" unit="%" reset={85} value={p.watermarkOpacity} change={watermarkOpacity => adjust({ watermarkOpacity }, 'watermarkOpacity')}/>
    </Section>
    <Styles key={file.id} {...{api,file,history}} kind="frame"/>
  </>
}

function FramePicker({p,pages,adjust,setTool}){
  const go=page=>{
    setTool(null)
    adjust({page:bounds(page,0,pages-1)})
  }
  return <Section title="选帧与翻页" action={<span>{p.page+1} / {pages}</span>}>
    <div className="mep-page-control">
      <Button title="上一帧" icon={ChevronLeft} disabled={!p.page} onClick={()=>go(p.page-1)}/>
      <input aria-label="当前帧或页" type="range" min="1" max={pages} value={p.page+1} onChange={e=>go(+e.target.value-1)}/>
      <Button title="下一帧" icon={ChevronRight} disabled={p.page+1>=pages} onClick={()=>go(p.page+1)}/>
    </div>
  </Section>
}
function Save({ api, video, history, preview, file, count, batch, batchTo, individual, setIndividual, allFrames, setAllFrames, pages, visible,files,keys,setKeys,busy,setBusy }) {
  const { params: p, format, quality, video: options } = history.now
  const [checking, check] = useState(false)
  const [measured, measuredTo] = useState(null)
  const estimate = measured?.id === file.id && measured.recipe === history.now ? measured.result : null
  const formatNote = useRef(null), scopeNote = useRef(null)
  const note = {group:'controls', axis:'none', visible, ms:useMotionTokens().ms.quick, decorative:true}
  useContentTransition(formatNote, format, note)
  useContentTransition(scopeNote, batch ? (individual ? 'individual' : 'all') : allFrames ? 'frames' : 'single', note)
  async function measure() {
    check(true)
    try {
      const result = await api.measure({ id: file.id, params: p, format, quality, referenceId: history.now.referenceId })
      measuredTo({ id: file.id, recipe: history.now, result })
    } catch(e) {
      if (e.name !== 'AbortError') api.toast(describe(e))
    } finally { check(false) }
  }
  const setVideo = changes => history.update({ video: { ...options, ...changes } }, changes.crf ? 'crf' : '')
  return <>
    <Section title={video ? '视频压缩 · MP4' : '图片压缩'}>
      {video ? <>
        <Choice label="视频高度" value={options.height} visible={visible} options={[[0,'原始'],[720,'720p'],[1080,'1080p'],[2160,'4K']]}
          change={height => setVideo({ height })}/>
        <Level label="恒定质量因子 CRF" value={options.crf} min={18} max={35} reset={23} change={crf => setVideo({ crf })}/>
        <p className="mep-hint">数值越小，画质越高，输出文件通常更大。</p>
        <SwitchRow title="保留音频" value={options.audio} change={audio => setVideo({ audio })}/>
      </> : <>
        <Choice label="图片格式" value={format} visible={visible} options={[['jpeg','JPEG'],['png','PNG'],['webp','WebP']]}
          change={format => history.update({ format })}/>
        {format !== 'png' && <Level label="画质" value={quality} min={1} max={100} reset={92} unit="%"
          change={quality => history.update({ quality }, 'quality')}/>}
        <ShareSize value={p.output} change={output=>history.adjust({output,maxEdge:0})}/>
        {!p.output&&<Row title="最长边">
          <Select aria-label="最长边" value={p.maxEdge} onChange={e => history.adjust({ maxEdge: +e.target.value })}>
            {[0, 1080, 1600, 2048, 2560, 3840, 4096, 7680, 8192].map(n =>
              <option key={n} value={n}>{n ? n + ' px' : '原始尺寸'}</option>)}
          </Select>
        </Row>}
        <p ref={formatNote} className="mep-hint mep-format-note">{format === 'jpeg' ? 'JPEG 不保留透明区域。' : format === 'png' ? 'PNG 无损压缩，保留透明区域。' : 'WebP 支持透明区域。'}</p>
      </>}
      <Row title="原文件"><span>{bytes(file.fileSize)}</span></Row>
      {!video && !!preview.data?.bytes && <>
        <Row title="当前预览"><span>{preview.data.width} × {preview.data.height} · {bytes(preview.data.bytes)}</span></Row>
        <p className="mep-hint">预览最长边 1600 px。可用完整导出尺寸试算当前照片，不会写入文件。</p>
        {estimate ? <Details visible={visible} group="feedback">
          <Row title="完整成图"><strong>{estimate.width} × {estimate.height} · {bytes(estimate.bytes)}</strong></Row>
          <p className="mep-hint">{estimate.bytes>file.fileSize?'比原文件大 '+bytes(estimate.bytes-file.fileSize)+'，可降低画质或尺寸。':'节省 '+bytes(file.fileSize-estimate.bytes)}{estimate.bytes>48*1024*1024?' 请保存到图库。':''}</p>
        </Details> : <Button icon={ScanLine} disabled={checking||preview.pending||!!preview.error} onClick={measure}>{checking?'正在试算…':'试算完整成图大小'}</Button>}
      </>}
    </Section>
    <Section title="导出范围">
      <Choice label="导出范围" visible={visible} value={batch} options={count > 1
        ? [[false, '仅当前'], [true, '同组' + (video ? '视频' : '图片') + ' ' + count + ' 项']] : [[false, '仅当前']]}
        change={value=>{batchTo(value);setAllFrames(false)}}/>
      {batch&&<Details visible={visible}><Choice label="批量参数" visible={visible} value={individual} options={video?[[false,'应用当前设置'],[true,'各自设置']]:[['sync','选项同步'],[false,'全部同步'],[true,'各自设置']]} change={setIndividual}/></Details>}
      {batch&&!video&&individual==='sync'&&<BatchPanel {...{api,file,files,keys,setKeys,busy,setBusy}} source={history.now}/>}
      {!video&&!batch&&pages>1&&<CheckRow title={'全部 '+pages+' 帧或页分别导出'} value={allFrames} change={setAllFrames}/>}
      <p ref={scopeNote} className="mep-hint">{batch&&individual==='sync'&&!video?(keys.length?'':'请勾选同步项。'):batch&&individual?'逐项读取编辑草稿，未编辑的文件使用默认参数。':allFrames?'逐帧导出编号静态图片，保留原动画和多页文件。':batch
        ? video ? '按当前设置批量转码，保留源文件。' : '同步所有可选参数，包括裁切和输出格式。选帧、选区、局部调色和消除记录沿用各自草稿。'
        : '导出为独立副本，原文件保持不变。'}</p>
    </Section>
  </>
}

const corners = { tl: [0, 0], tr: [1, 0], bl: [0, 1], br: [1, 1] }
const rectangle = (a, b) => ({
  x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y)
})

function ImageStage({ preview, p, area,portrait,adjust, tool, setTool, sample, compare, toggleCompare, faces, visible }) {
  const [zoom, zoomTo] = useState(1)
  const [pan, panTo] = useState({ x: 0, y: 0 })
  const [draft, draftTo] = useState(null)
  const [zoomSource, setZoomSource] = useState(null)
  const [gesture, setGesture] = useState(null)
  const picture = useRef(null), drag = useRef(null), infoRef = useRef(null)
  const galleryLevel = useMotionLevel('gallery')
  const tokens = useMotionTokens()
  const {frame,pending,error,retry,aligned}=preview
  const ratio=frame&&(frame.displayWidth||frame.width)/(frame.displayHeight||frame.height)
  const masking = tool === 'subject' || tool === 'protect'
  const liveDraft = gesture?.tool === tool ? draft : null
  const shape = masking ? liveDraft || p[tool] : []
  const crop = tool === 'crop' ? liveDraft || p.crop : tool==='portrait'?liveDraft||portrait.box:null
  const show = !compare&&aligned&&!error&&(!['sample','hue'].includes(tool)||!pending)
  const help = { portrait:portrait.mode.add?'拖动框选要修饰的区域':'可移动选框或拖动四角调整范围',local:area.target?.type==='polygon'?'依次点击确定选区':'在画面上拖动建立选区',heal:'涂抹后点击「开始消除」',hue:'点击画面选定 HSL 色域', faces: '检测到 '+(faces?.length??0)+' 张人脸', crop: '拖动框选画面', subject: shape.length>2?'拖动调整 · 右键删点':'沿前景轮廓依次点击', protect: '点击标记保护区域', sample: pending?'正在准备取色…':'点击画面取色' }
  const compareLoading = compare && !(aligned && frame?.compare)
  const hint = compareLoading ? '正在加载原图…' : frame?.compare ? '原图' : help[tool]
  useContentTransition(infoRef, hint, {group:'feedback',visible,axis:'none',ms:tokens.ms.quick})
  function cancelDrag(event) {
    const d = drag.current
    if (!d || (event && d.id !== event.pointerId)) return
    drag.current = null
    if (picture.current?.hasPointerCapture?.(d.id)) picture.current.releasePointerCapture(d.id)
    draftTo(null)
    setGesture(null)
  }
  function zoomAt(n, source = 'button') {
    cancelDrag()
    const next = bounds(n, 1, 6)
    zoomTo(next)
    // Keep a previously panned image inside its bounds when zooming back out.
    const dx = next <= 1 ? 0 : (picture.current?.offsetWidth || 0) * (next - 1) / 2
    const dy = next <= 1 ? 0 : (picture.current?.offsetHeight || 0) * (next - 1) / 2
    panTo(prev => prev.x || prev.y ? {x:bounds(prev.x,-dx,dx),y:bounds(prev.y,-dy,dy)} : prev)
    setZoomSource(visible && galleryLevel === 'full' ? source : null)
  }
  useLayoutEffect(() => {
    zoomAt(1, null)
  }, [tool, p.rotate, p.flipX, p.flipY, compare, p.page])
  useLayoutEffect(() => {
    if (!visible || !show || (drag.current && drag.current.params !== p)) cancelDrag()
    if (!visible || galleryLevel !== 'full') setZoomSource(null)
  }, [visible, show, galleryLevel, p])

  // Residual orientation between displayed pixels and target recipe geometry:
  // user sees rotate/flip feedback immediately while backend renders; once the
  // matching frame arrives, delta becomes 0 at the exact same commit.
  const geometryPending = !!frame && !aligned && !compare && !frame.compare && tool !== 'crop' && frame.page === (p.page ?? 0)
  let deltaRotate = 0
  if (geometryPending) {
    const raw = ((p.rotate || 0) - (frame.rotate || 0)) % 360
    deltaRotate = raw > 180 ? raw - 360 : raw < -180 ? raw + 360 : raw
  }
  const flipX = geometryPending && ((p.flipX || false) !== !!frame.flipX)
  const flipY = geometryPending && ((p.flipY || false) !== !!frame.flipY)
  const transformText = 'translate(-50%, -50%) translate(' + pan.x + 'px,' + pan.y + 'px) scale(' + zoom + ') rotate(' + deltaRotate + 'deg) scaleX(' + (flipX ? -1 : 1) + ') scaleY(' + (flipY ? -1 : 1) + ')'
  const smoothTransform = visible && !gesture && zoomSource !== 'direct' && galleryLevel === 'full' &&
    (zoomSource === 'button' || deltaRotate !== 0 || flipX || flipY)
  // A button zoom can be interrupted by an exact crop, a color pick or a pan.
  // Freeze at the rendered scale and center before starting the gesture.
  function takeOverZoom() {
    if (zoomSource !== 'button' || !picture.current || geometryPending) return {zoom,pan}
    setZoomSource('direct')
    const el = picture.current
    const width = parseFloat(getComputedStyle(el).width)
    const rect = el.getBoundingClientRect(), view = el.parentElement.getBoundingClientRect()
    if (!(width > 0 && rect.width > 0)) return {zoom,pan}
    const scale = bounds(rect.width / width, 1, 6)
    const center = {
      x: rect.left + rect.width / 2 - view.left - view.width / 2,
      y: rect.top + rect.height / 2 - view.top - view.height / 2
    }
    zoomTo(scale)
    panTo(center)
    return {zoom:scale,pan:center}
  }
  function at(e) {
    const box = picture.current.getBoundingClientRect()
    return { x: bounds((e.clientX - box.left) / box.width), y: bounds((e.clientY - box.top) / box.height) }
  }
  function begin(e) {
    if (!visible || !show || drag.current || e.button !== 0 || !e.isPrimary) return
    const origin = at(e)
    const info = { id: e.pointerId, origin, cx: e.clientX, cy: e.clientY, tool, params:p, ...takeOverZoom() }
    if (e.shiftKey && info.zoom>1) {
      info.panning=true
    } else if (tool === 'crop'||tool==='portrait') {
      info.corner = e.target.dataset.corner
      const corner = corners[info.corner]
      if (corner && crop) info.anchor = { x: crop.x + crop.w * (1 - corner[0]), y: crop.y + crop.h * (1 - corner[1]) }
      else if (crop && e.target.dataset.box) info.box = crop
      else info.anchor = origin
    } else if (masking) {
      const {width,height}=picture.current.getBoundingClientRect()
      info.insert=e.target.dataset.point===undefined
      info.index=info.insert?insertAt(shape,origin,width,height):+e.target.dataset.point
    } else if (tool === 'sample'||tool==='hue') {
      sample({ url: frame.url, ...origin })
      return
    } else if (info.zoom <= 1) return
    else info.panning=true
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = info
    setGesture(info)
  }
  function track(e, finish = false) {
    const d = drag.current
    if (!visible || !show || !d || d.id !== e.pointerId) return
    const pos = at(e)
    let next
    if (d.anchor) next = rectangle(d.anchor, pos)
    else if (d.box) next = {
      ...d.box,
      x: bounds(d.box.x + pos.x - d.origin.x, 0, 1 - d.box.w),
      y: bounds(d.box.y + pos.y - d.origin.y, 0, 1 - d.box.h)
    }
    else if (d.index != null) {
      next=updatePoint(p[tool],d.index,pos,d.insert)
    } else {
      const box = picture.current.getBoundingClientRect()
      const limitX = (d.zoom - 1) * box.width / d.zoom / 2
      const limitY = (d.zoom - 1) * box.height / d.zoom / 2
      panTo({ x: bounds(d.pan.x + e.clientX - d.cx, -limitX, limitX), y: bounds(d.pan.y + e.clientY - d.cy, -limitY, limitY) })
    }
    if (finish) {
      if(tool==='portrait'&&next?.w>.005&&next.h>.005)portrait.draw(next)
      else if (tool!=='portrait'&&next && (masking || (next.w > 0.005 && next.h > 0.005))) adjust({ [tool]: next })
      cancelDrag(e)
    } else if (next) draftTo(next)
  }
  return <>
    <div className="mep-view" onWheel={e => {
      if (visible && frame && e.deltaY) zoomAt(takeOverZoom().zoom + (e.deltaY > 0 ? -0.25 : 0.25), 'direct')
    }}>
      {frame &&
        <div className="mep-picture" ref={picture}
          style={{ '--mep-ratio': ratio, transform: transformText,
            transition: smoothTransform ? 'transform ' + tokens.ms.load + 'ms ' + tokens.ease.standard : 'none',
            cursor: gesture?.panning ? 'grabbing' : tool ? 'crosshair' : zoom > 1 ? 'grab' : 'default', '--mep-dot': (shape.length>50?9:12) / zoom + 'px' }}
          onTransitionEnd={e => { if (e.target===e.currentTarget && e.propertyName==='transform') setZoomSource(null) }}
          onPointerDown={begin} onPointerMove={track} onPointerUp={e => track(e, true)}
          onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag}>
          <PreviewImage frame={frame} allowFade={visible && !gesture && tool !== 'sample'}/>
          {!compare&&['local','heal'].includes(tool)&&<MaskCanvas p={p} area={area} enabled={visible&&!error&&(aligned||preview.canDraw)}/>}
          {show && tool==='faces' && <FaceBoxes faces={faces} visible={visible}/>}
          {show && crop && <div className="mep-selection" data-portrait={tool==='portrait'||undefined} data-box="true"
            style={{ left: percent(crop.x), top: percent(crop.y), width: percent(crop.w), height: percent(crop.h) }}>
            {Object.entries(corners).map(([name, [x, y]]) => <i className="mep-point" key={name} data-corner={name} data-dragged={gesture?.corner===name||undefined}
              style={{ left: percent(x), top: percent(y), cursor: x === y ? 'nwse-resize' : 'nesw-resize' }}/>)}
          </div>}
          {show && masking && <>
            <svg className="mep-polygon" viewBox="0 0 1000 1000" preserveAspectRatio="none">
              <polygon points={shape.map(v => (v.x * 1000) + ',' + (v.y * 1000)).join(' ')} vectorEffect="non-scaling-stroke"/>
            </svg>
            {shape.map((pt, i) => <i className="mep-point" key={i} data-point={i} data-dragged={gesture?.index===i||undefined}
              onContextMenu={e=>{e.preventDefault();adjust(removePoint(tool,p[tool],i))}} style={{ left: percent(pt.x), top: percent(pt.y) }}/>)}
          </>}
        </div>}
      {error && <div role="alert" className={'mep-notice'+(frame?' mep-preview-error':'')}><CircleX size={22}/><span>{error}</span>
        <Button onClick={() => compare?toggleCompare(false):retry()}>{compare ? '返回预览' : '重新加载'}</Button></div>}
    </div>
    {!error && hint && <div className="mep-info" ref={infoRef}>
      <span role="status">{hint}</span>
      {!compare && !frame?.compare && tool && <Button icon={Check} title="完成操作" onClick={() => setTool(null)}>完成</Button>}
    </div>}
    <div className="mep-zoom">
      <Button icon={Minus} title="缩小" disabled={!frame || zoom <= 1} onClick={() => zoomAt(zoom - 0.25)}/>
      <Button className="mep-factor" title="恢复适应窗口" disabled={!frame} onClick={() => zoomAt(1)}>{zoom === 1 ? '适应' : Math.round(zoom * 100) + '%'}</Button>
      <Button icon={Plus} title="放大" disabled={!frame || zoom >= 6} onClick={() => zoomAt(zoom + 0.25)}/>
      <Button icon={Maximize} title="适应窗口" disabled={!frame} onClick={() => zoomAt(1)}/>
    </div>
  </>
}

// The draft and first decode share one delay. A quick switch never flashes
// a spinner, and a late timer cannot replace the next file's content.
function useSlowPreview(key, waiting, delay) {
  const [slowKey, setSlowKey] = useState(null)
  useEffect(() => {
    if (!waiting) { setSlowKey(null); return }
    const timer = setTimeout(() => setSlowKey(key), delay)
    return () => clearTimeout(timer)
  }, [key, waiting, delay])
  return waiting && slowKey === key
}

function Workspace({ create,files, firstId, api, onPick, onBack, visible, active, origin }) {
  const {prefs}=useWorkbench()
  const tools=orderedTools(prefs).map(key=>tabs.find(([name])=>name===key))
  const [id, choose] = useState(firstId)
  const index = Math.max(0, files.findIndex(f => f.id === id))
  const file = files[index], video = file.fileType === 'video'
  const [tab, tabTo] = useState('tune')
  const [compare, toggleCompare] = useState(false)
  const [tool, chooseTool] = useState(null)
  const [batch, batchTo] = useState(false)
  const [templates,showTemplates]=useState(false)
  const [individual,setIndividual]=useState(video?false:'sync')
  const [keys,setKeys]=useState([...toneGroups,'output'])
  useEffect(()=>{setIndividual(video?false:'sync')},[video])
  const [allFrames,setAllFrames]=useState(false)
  const [busy, busyTo] = useState(false)
  const [pick,picked]=useState(null)
  const [swatches, recolor] = useState({})
  const [videoFailed, failedTo] = useState(false)
  const root = useRef(null)
  const videoPlayer = useRef(null)
  const toolsRef = useRef(null), bodyRef = useRef(null), toolOrigin = useRef(null)
  const messageRef = useRef(null), loadingRef = useRef(null)
  const tokens = useMotionTokens()
  useLayoutEffect(() => {
    if (!visible) videoPlayer.current?.pause()
  }, [visible])
  const history = useDraftHistory(file,startingRecipe(file),api,active)
  const [detected,setDetected]=useState(null)
  const faces=detected?.id===file.id && detected.params===history.now.params?detected.faces:null
  const current=useRef()
  const panel = video ? 'save' : tab
  useLayoutEffect(()=>{
    current.current={key:history.keyId,recipe:history.now,panel}
    return ()=>{current.current=null}
  },[history.keyId,history.now,panel])
  function isCurrent() {
    const latest = current.current
    return latest?.key === history.keyId && latest.recipe === history.now && latest.panel === panel
  }
  function setTool(next) {
    const focused = document.activeElement
    if (next && bodyRef.current?.contains(focused)) toolOrigin.current = focused
    if (!next && tool) {
      if (visible && focused?.closest('.mep-panel-head,.mep-info') && root.current?.contains(focused)) {
        const source = toolOrigin.current
        const target = source?.isConnected && !source.disabled ? source : toolsRef.current?.querySelector('[aria-pressed="true"]')
        target?.focus({preventScroll:true})
      }
      toolOrigin.current = null
    }
    chooseTool(next)
  }
  async function perform(type){
    if(busy||history.loading||!visible)return
    busyTo(true)
    try{
      const result=await api.subjectAction(type,file.id,history.now.params)
      if(!isCurrent())return
      toggleCompare(false)
      if(type==='faces'){
        setDetected({id:file.id,params:history.now.params,...result})
        setTool('faces')
      }else if(type==='segment'){
        history.update({params:{...history.now.params,...result,cutout:true,frame:'none',breakout:false},format:'png'})
        setTool(null)
      }else{
        history.adjust(result)
        setTool('subject')
      }
    }catch(e){if(isCurrent()&&e.name!=='AbortError')api.toast(describe(e),'error')}
    finally{busyTo(false)}
  }
  const { params: p, format, quality } = history.now
  const portrait=usePortrait(p,history.adjust,setTool,api)
  const area=useRegions({api,file,history,tool,setTool,setBusy:busyTo,busy})
  const displayHistory=area.erasing&&area.before?{...history,now:{...history.now,params:{...p,erasures:p.erasures?.filter(e=>e!==area.done.at(-1))}}}:history
  const preview=usePreview(api,file,displayHistory,tool,compare,active)
  const waiting=history.loading ? !history.failure : preview.pending&&!preview.frame
  const slow=useSlowPreview(history.keyId,visible&&waiting,tokens.timers.slowPreview)
  const colorKey=file.id+'-'+p.page
  const metadata=preview.frame?.pages?preview.frame:preview.data
  const pages=video?1:(metadata?.pages||1)
  const sourceWidth=metadata?.sourceWidth||file.width
  const sourceHeight=metadata?.sourceHeight||file.height
  const panelIndex = tabs.findIndex(([name]) => name === panel)
  const previousPanel = useRef(panelIndex), scrollPositions = useRef({})
  useContentTransition(bodyRef, panel, {visible:visible && !history.loading,
    direction:panelIndex < previousPanel.current ? -1 : 1, ms:tokens.ms.switch})
  useContentTransition(messageRef, history.message, {group:'feedback',visible,axis:'none',ms:tokens.ms.quick})
  useContentTransition(loadingRef, slow || history.failure, {group:'feedback',visible,axis:'none',ms:tokens.ms.quick})
  useLayoutEffect(() => {
    previousPanel.current = panelIndex
    if (!history.loading) bodyRef.current.scrollTop = scrollPositions.current[panel] || 0
  }, [panel, panelIndex, history.loading])
  const sameType = useMemo(() => files.filter(f => f.fileType === file.fileType), [files, file.fileType])
  const count = batch && panel === 'save' ? sameType.length : 1
  const drawing = !!tool && tool !== 'sample'
  const select = i => {
    if (!visible || !files[i] || index === i) return
    setTool(null); toggleCompare(false); batchTo(false); setAllFrames(false); failedTo(false)
    choose(files[i].id)
  }
  function enter(name) {
    setTool(null)
    toggleCompare(false)
    if(name==='heal')area.start('heal')
    tabTo(name)
    if (name !== 'save') {batchTo(false);setAllFrames(false)}
  }
  // A library refresh can replace or remove the current file independently
  // of the strip. Discard transient tools along with the departed draft.
  useLayoutEffect(() => {
    toolOrigin.current = null
    chooseTool(null); toggleCompare(false); batchTo(false); setAllFrames(false); failedTo(false)
    setDetected(null)
  }, [history.keyId])
  useLayoutEffect(() => {
    if (firstId != null) choose(firstId)
  }, [firstId])
  const keyState = useRef(null)
  keyState.current = { prefs, enter, visible, busy, index, tool, compare, video, select, history, setTool, toggleCompare }
  useEffect(() => {
    function key(e) {
      const s = keyState.current
      if (!s.visible || e.defaultPrevented || e.isComposing) return
      if (getLayerController()?.top()) return
      const rootEl = root.current
      if (!rootEl || rootEl.closest('[hidden]')) return
      if (e.key === 'Escape') {
        if (s.tool || s.compare) {
          s.setTool(null); s.toggleCompare(false)
          e.preventDefault(); e.stopPropagation()
        }
        return
      }
      const target = e.target instanceof Element ? e.target : null
      if (target && !rootEl.contains(target) && target !== document.body && target !== document.documentElement) return
      if (target?.closest('input,textarea,select,video,[contenteditable="true"],[data-me-portal-host]')) return
      const action=shortcut(e,s.prefs)
      if (!s.busy && !s.history.loading && ['undo','redo'].includes(action)) {
        s.history.step(action==='redo')
      } else if(!s.busy&&!s.video&&!s.history.loading&&tabs.some(([name])=>name===action)){
        s.enter(action)
      } else if (!target?.closest('button,[role="button"],[role="combobox"],[role="radio"],[role="switch"],[role="tab"]')) {
        if (e.key === 'ArrowRight') s.select(s.index + 1)
        else if (e.key === 'ArrowLeft') s.select(s.index - 1)
        else if (!s.busy && !s.history.loading && !s.video && action==='original') s.toggleCompare(!s.compare)
        else return
      } else return
      e.preventDefault(); e.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])
  async function sample(pos) {
    try {
      const color = await api.sample(pos)
      if (!isCurrent()) return
      if(tool==='hue'){
        if(nearestBand(color)){picked({color});setTool(null)}
        else api.toast('该点为灰色，请选取有颜色的像素')
        return
      }
      recolor(prev => ({ ...prev, [colorKey]: [...(prev[colorKey] || []), color].slice(-10) }))
    } catch (e) {
      if (!isCurrent() || e.name === 'AbortError') return
      api.toast(describe(e), 'error'); preview.retry()
    }
  }
  async function save() {
    if (busy || history.loading || !visible) return
    if (panel !== 'save') { enter('save'); return }
    const targets = count > 1 ? sameType : [file]
    const sync = count>1&&!video&&individual!==true
    const selectedKeys = individual==='sync'?keys:groups.map(([key])=>key)
    busyTo(true)
    try {
      await api.exportFiles({
        files:targets,video,recipe:history.now,partial:sync,
        allPages:!batch&&allFrames&&pages>1?pages:0,
        individual:count>1&&(sync||individual)?async (f,signal,adjusted)=>{
          if(f.id===file.id)return history.now
          if(sync)return (await prepareSync(api,f,history.now,selectedKeys,signal)).recipe
          const draft=await restoreDraft(f,api,signal)
          if(draft.adjusted)adjusted()
          return draft.value?.now||startingRecipe(f)
        }:undefined
      })
    } catch (e) { if (e?.name !== 'AbortError') api.toast(describe(e), 'error') }
    finally { busyTo(false) }
  }
  const common = { api, file, p, area,portrait,perform,isCurrent, faces, busy, adjust: history.adjust, tool, setTool, history, visible, active }
  const compareShown = compare && preview.aligned && !!preview.frame?.compare
  return <PanelLayout className="mep-layout" root={root} data-interactive={visible} data-file-id={file.id}>
    <div className="mep-main">
      <header className="mep-top">
        <Button title="返回整理" icon={ArrowLeft} onClick={onBack}/>
        <div className="mep-name" data-tip={file.fileName}><strong>{file.fileName}</strong>
          <small>{sourceWidth && sourceHeight ? sourceWidth + ' × ' + sourceHeight + '  ·  ' : ''}{bytes(file.fileSize)}
            <span ref={messageRef} role="status">{history.message&&' · '+history.message}</span>
          </small>
        </div>
        {!video&&<Button title="模板中心" icon={LayoutTemplate} disabled={history.loading||busy||drawing} onClick={()=>showTemplates(true)}/>}
        {create&&<Button icon={PanelsTopLeft} title={pages>1?'在工坊编辑动图':'送入工坊'} disabled={history.loading||busy}
          onClick={()=>create(video||pages>1?[file]:[file,...sameType.filter(f=>f.id!==file.id)],pages>1?'animation':undefined)}/>}
        <Button icon={Undo2} title={'撤销 ('+keyLabel(prefs,'undo')+')'} disabled={!history.past.length} onClick={() => history.step(false)}/>
        <Button icon={Redo2} title={'重做 ('+keyLabel(prefs,'redo')+')'} disabled={!history.future.length} onClick={() => history.step(true)}/>
        <Button icon={RotateCcw} title="恢复原始设置" disabled={history.now === history.initial} onClick={() => { setTool(null); history.edit(null, history.initial) }}/>
        {!video && <Button icon={Columns2} title={'查看原图 ('+keyLabel(prefs,'original')+')'} disabled={history.loading} active={compareShown} aria-busy={compare && !compareShown} onClick={() => toggleCompare(!compare)}>
          <span>{compare ? (compareShown ? '预览' : '加载原图…') : '原图'}</span></Button>}
      </header>
      {templates&&<TemplateCenter key={file.id} api={api} history={history} files={[file]} close={()=>showTemplates(false)}/>}
      <div className="mep-center">
        {!video && <nav className="mep-tools" aria-label="编辑工具" ref={toolsRef}>
          <NavIndicator containerRef={toolsRef} activeKey={panel} visible={visible} axis="y" className="mep"/>
          {tools.map(([name, text, Icon]) =>
            <Button icon={Icon} key={name} data-pinned={prefs.pinned.includes(name)||undefined} data-tip={prefs.keys[name]?text+' ('+keyLabel(prefs,name)+')':undefined} data-nav-key={name} data-me-no-press="" active={panel === name} onClick={() => enter(name)}>{text}</Button>)}
        </nav>}
        <div className="mep-stage" aria-busy={history.loading ? !history.failure : preview.pending}
          data-preview={preview.frame?.phase} data-page={preview.frame?.page}>
          {visible && !video && !history.failure && !preview.error && !preview.frame && !p.page &&
            <PhotoHandoff file={file} origin={origin}/>}
          {history.loading ? history.failure && <div className="mep-notice" ref={loadingRef}>
            <p role={history.failureKind}>{history.failure}</p>
            <Button onClick={() => {
              const target = toolsRef.current?.querySelector('[aria-pressed="true"]') || root.current.querySelector('.mep-thumb[aria-pressed="true"]')
              target?.focus({preventScroll:true})
              history.retry()
            }}>重新读取</Button>
            <Button onClick={onBack}>返回整理</Button>
          </div> : video ? videoFailed ? <div className="mep-notice" role="alert">宿主无法预览此视频，仍可尝试转码。</div> :
            <video ref={videoPlayer} src={api.photo(file)} key={file.id} controls preload="metadata" onError={() => failedTo(true)}/>
            : <ImageStage key={file.id} {...common} preview={preview} sample={sample} compare={compare} toggleCompare={toggleCompare}/>}
          {slow && <span className="mep-initial mep-loading" ref={loadingRef} role="status">
            <LoaderCircle size={14} className="me-spin"/>{history.loading ? '正在读取草稿…' : '正在准备首张预览…'}
          </span>}
        </div>
      </div>
      <div className="mep-bottom">
        <Button icon={Images} title="重新选图" onClick={onPick}/>
        <Strip files={files} index={index} select={select} api={api} book={history.book} visible={visible}/>
      </div>
    </div>
    <aside className="mep-panel">
      <div className="mep-panel-head"><h3>{video ? '视频导出' : tabs[panelIndex][1]}</h3>
        {tool && <Button icon={X} title="关闭当前操作" onClick={() => setTool(null)}>结束操作</Button>}
        {!tool && !history.loading && <span>{video ? 'MP4' : format.toUpperCase() + (format !== 'png' ? ' · ' + quality + '%' : '')}</span>}
      </div>
      <div className="mep-body" ref={bodyRef} aria-busy={history.loading&&!history.failure}
        onPointerDownCapture={e=>{if(e.target.matches('input[type="range"]'))cancelOwned(e.currentTarget)}}
        onScroll={e=>{if(!history.loading)scrollPositions.current[panel]=e.currentTarget.scrollTop}}>
        {history.loading ? slow && <div className="mep-section" aria-hidden="true">
          <Skeleton height={10} width="45%"/><Skeleton height={52}/><Skeleton height={10} width="65%"/><Skeleton height={10}/>
        </div> : <>
        {pages>1&&<FramePicker {...common} pages={pages}/>}
        {panel === 'tune' && <Tuning {...common} files={sameType} setBusy={busyTo}/>}
        {panel==='effects'&&<EffectsPanel effects={p.effects} subject={p.subject?.length>=3} change={(effects,key)=>history.adjust({effects},key)}/>}
        {panel==='portrait'&&<PortraitPanel {...common}/>}
        {panel === 'geometry' && <Geometry {...common} ratio={sourceWidth / sourceHeight || 1}/>}
        {panel === 'filters' && <Filters {...common}/>}
        {panel === 'color' && <PaletteTools key={colorKey} {...common} files={files} colors={swatches[colorKey] || []}
          setColors={palette => { if (isCurrent()) recolor(prev => ({ ...prev, [colorKey]: palette })) }}/>}
        {panel==='advanced'&&<Advanced {...common} pick={pick}/>}
        {panel === 'mask' && <Masks {...common}/>}
        {panel === 'local' && <LocalPanel {...common}/>}
        {panel === 'heal' && <HealPanel {...common}/>}
        {panel === 'frame' && <Framing {...common}/>}
        {panel === 'save' && <Save {...common} video={video} preview={preview} count={sameType.length} batch={batch} batchTo={batchTo} files={sameType} {...{individual,setIndividual,allFrames,setAllFrames,pages,keys,setKeys,busy,setBusy:busyTo}}/>}
        </>}
      </div>
      <footer className="mep-confirm">
        <Button className="mep-primary" icon={drawing ? Check : Download} disabled={history.loading || busy || (count>1&&individual==='sync'&&!keys.length) || (panel === 'save' && !video && !!preview.error)}
          onClick={area.erasing&&area.pending.length?()=>area.heal():drawing ? () => setTool(null) : save}>
          {area.erasing&&area.pending.length?'应用消除':drawing ? '完成并预览' : busy ? '正在处理…' : panel !== 'save' ? '导出设置' : count > 1 ? '批量导出 ' + count + ' 项' : video ? '压缩并另存' : allFrames&&pages>1?'逐帧导出 '+pages+' 项':'导出副本'}
        </Button>
      </footer>
    </aside>
  </PanelLayout>
}

export default function Editor({ create,files = [], initialId, api, onPick, onBack, visible = true, active = visible, origin }) {
  const editable = useMemo(() => files.filter(ready), [files])
  return <div className="me-editor">
    {editable.length ?
      <Workspace create={create} files={editable} firstId={initialId ?? editable[0].id} api={api} onPick={onPick} onBack={onBack} visible={visible} active={active} origin={origin}/> :
      <div className="mep-empty">
        <ImagePlus size={44} strokeWidth={1.3}/>
        <h3>{files.length ? '这些文件已移动或损坏' : '选择要编辑的照片或视频'}</h3>
        <p>在图库中选择一张照片，或同时选择多项进行批量处理。</p>
        <Button className="mep-primary" icon={Images} onClick={onPick}>从图库选择</Button>
      </div>}
  </div>
}
