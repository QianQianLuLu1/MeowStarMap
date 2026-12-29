import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { init, use as registerCharts } from 'echarts/core'
import { BarChart, HeatmapChart } from 'echarts/charts'
import { GridComponent, CalendarComponent, TooltipComponent, VisualMapComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import CloudLayout from 'd3-cloud'
import {globeScale,nearestGlobeAngle,pickOnGlobe} from './globe.js'
import {insightKey} from './api.js'
import createGlobe from 'cobe'
import EmblaCarousel from 'embla-carousel'
import {animate,useIsPresent} from 'motion/react'
import {
  MotionPresence,DialogLayer,NavIndicator,Select,ProgressBar,
  useMotionLevel,useMotionTokens,useMotionBudget,useContentTransition,useModalOcclusion,
  budgetGate,activity,crossfadeImage,playOwned
} from './motion/index.js'
import {
  ArrowLeft, ArrowRight, CalendarDays, Camera, ChartNoAxesColumnIncreasing, Check,
  ChevronLeft, ChevronRight, Clock3, Compass, Earth, Heart, Images, MapPin, Maximize,
  Film, Minimize, Pause, Play, RefreshCw, Shuffle, SlidersHorizontal, Stamp, X
} from 'lucide-react'
import {Reports} from './report/Reports.jsx'
import './insights.css'

registerCharts([GridComponent, CalendarComponent, TooltipComponent, VisualMapComponent, BarChart, HeatmapChart, CanvasRenderer])

const format = n => n.toLocaleString('zh-CN')
const pad = n => String(n).padStart(2, '0')

// Chart, globe and media effects share one cap with the rest of the editor.
// If there is no slot, apply the actual data immediately and never queue it.
function claimEffect(pressure) {
  const release = budgetGate.tryAcquire(pressure)
  if (!release) return null
  const finish = activity.begin()
  return () => { finish(); release() }
}

function dateKey(value) {
  const d = new Date(value)
  return Number.isFinite(d.getTime()) ? [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-') : ''
}

function useLibrary(files, excludedIds) {
  return useMemo(() => {
    const images = [], favorites = [], index = new Map()
    const excluded = new Set(excludedIds)
    let videos = 0, records = 0
    for (const file of files) {
      if (file.isDeleted || file.deleted) continue
      records++
      if (file.isMissing || file.isCorrupted || excluded.has(file.id)) continue
      if (file.fileType !== 'image') { videos++; continue }
      index.set(file.id, file)
      images.push(file)
      if (file.isFavorite) favorites.push(file)
    }
    return { images, favorites, videos, records, index }
  }, [files, excludedIds])
}

function useReport(api, files) {
  const [clears, invalidate] = useState(0)
  const cached = useMemo(() => api.peekInsights?.(files), [api, files, clears])
  const key = useMemo(() => cached?.key ?? insightKey(files), [files, cached])
  const [data, setData] = useState(cached?.data ?? null)
  const [error, setError] = useState('')
  const [stopped, setStopped] = useState(false)
  const [initializing, setInitializing] = useState(cached?.data === undefined)
  const [progress, setProgress] = useState(null)
  const request = useRef(0)
  const load = useCallback(async (cachedOnly = false) => {
    const id = ++request.current
    if (!cachedOnly) setProgress(0)
    setError(''); setStopped(false)
    try {
      const result = await api.insights(n => {
        if (id === request.current && !cachedOnly) setProgress(Math.round(Math.max(0, Math.min(100, n))))
      }, { cachedOnly, files, key })
      if (id === request.current && result?.days && result?.places) {
        setData(result)
      }
    } catch (e) {
      if (!cachedOnly && id === request.current) {
        const isStopped = e?.name === 'AbortError'
        setStopped(isStopped)
        setError(isStopped ? '已停止本次统计，可重新生成洞察。' : (e?.message || '读取失败，请重试'))
      }
    } finally {
      if (id === request.current) {
        setProgress(null)
        if (cachedOnly) setInitializing(false)
      }
    }
  }, [api, files, key])
  useEffect(() => api.onPreviewClear?.(() => invalidate(n => n + 1)), [api])
  useLayoutEffect(() => {
    setProgress(null)
    setData(cached?.data ?? null)
    setInitializing(cached?.data === undefined)
    if (cached?.data === undefined) void load(true)
    return () => { request.current++ }
  }, [load, cached, clears])
  return { data, error, progress, stopped, initializing, load }
}

function Generate({ report, disabled }) {
  const { progress, data, load } = report
  return <button className={'mi-btn' + (!data ? ' mi-primary' : '')}
    onClick={() => load()} disabled={disabled || progress !== null}>
    {data || progress !== null ? <RefreshCw size={15} /> : <ChartNoAxesColumnIncreasing size={16} />}
    {progress !== null ? '正在统计 ' + progress + '%' : data ? '更新洞察' : '生成洞察'}
  </button>
}

function Progress({ report, visible }) {
  const ref = useRef(null)
  useContentTransition(ref, report.error || (report.progress !== null ? 'loading' : ''), {
    group: 'feedback', axis: 'none', visible
  })
  if (report.error) return <div ref={ref} className="mi-error" role={report.stopped ? 'status' : 'alert'}>{report.error}</div>
  if (report.progress === null) return null
  return <div ref={ref} className="mi-progress">
    <ProgressBar value={report.progress} max={100} label="读取拍摄信息进度" />
    <span role="status">正在本机读取照片信息（{report.progress}%），耗时取决于图库大小</span>
  </div>
}

function Tabs({ choices, value, onChange, label }) {
  const ref = useRef(null)
  function keys(event) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const buttons = Array.from(event.currentTarget.querySelectorAll('button:not(:disabled)'))
    if (!buttons.length) return
    event.preventDefault()
    event.stopPropagation()
    const current = buttons.indexOf(document.activeElement)
    let next = current
    if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = buttons.length - 1
    else next = (Math.max(0, current) + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next].focus({ preventScroll: true })
    buttons[next].click()
  }
  return <div className="mi-tabs" role="group" aria-label={label} ref={ref} onKeyDown={keys}>
    <NavIndicator containerRef={ref} activeKey={String(value)} className="mi" />
    {choices.map(([key, name]) => <button type="button" key={key} data-nav-key={key}
      tabIndex={value === key ? 0 : -1}
      onClick={() => onChange(key)} aria-pressed={value === key}>{name}</button>)}
  </div>
}

function Empty({ children, icon: Icon = Images }) {
  return <div className="mi-empty"><Icon size={28} strokeWidth={1.4} /><span>{children}</span></div>
}

function CoverPrint({ api, file, side, visible }) {
  const ref = useRef(null)
  const [loaded, setLoaded] = useState(false)
  useContentTransition(ref, loaded, {
    group: 'gallery', visible: visible && loaded, axis: side ? 'x' : 'y', direction: side || 1,
    opacity: .64, ms: useMotionTokens().ms.panel, decorative: true
  })
  return <img ref={ref} src={api.thumb(file, 'high')} alt="" decoding="async"
    loading="lazy" onLoad={() => setLoaded(true)} />
}

function FirstRun({ report, api, library, visible }) {
  const covers = (library.favorites.length >= 3 ? library.favorites : library.images).slice(0, 3)
  const total = library.images.length + library.videos
  return <div className="mi-start">
    <section>
      <p className="mi-kicker"><Camera size={17} /> 图库概览</p>
      <h2>{format(library.images.length)} 张照片<br/>{format(library.videos)} 段视频</h2>
      <p>{total
        ? '查看常用焦段、拍摄日历和地点足迹，制作年度或月度报告。游戏参数与实拍位置分开展示，全部统计都在本机完成。'
        : library.records ? '当前媒体均标记为缺失或损坏，生成洞察可查看分类统计。'
        : '图库还没有可用的照片或视频。请先导入媒体。'}</p>
      {library.records > 0 && <Generate report={report} />}
    </section>
    {covers.length > 0 && <div className="mi-prints" aria-hidden="true">
      {covers.map((file, i) => <CoverPrint key={file.id} api={api} file={file} visible={visible}
        side={covers.length === 1 ? 0 : [1, -1, 0][i]}/>)}
    </div>}
  </div>
}

function useTheme() {
  const [revision, setRevision] = useState(0)
  const node = useRef(null)
  useEffect(() => {
    const observer = new MutationObserver(() => setRevision(v => v + 1))
    const opts = { attributes: true, attributeFilter: ['data-theme', 'data-mode'] }
    observer.observe(document.documentElement, opts)
    const wrapper = node.current?.closest('[data-mode]')
    if (wrapper) observer.observe(wrapper, opts)
    return () => observer.disconnect()
  }, [])
  return [node, revision]
}

function colors(el) {
  const css = getComputedStyle(el)
  const prop = key => css.getPropertyValue('--me-' + key).trim()
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  function rgb(key, fallback) {
    canvas.clearRect(0, 0, 1, 1)
    canvas.fillStyle = prop(key) || css.getPropertyValue(fallback).trim()
    canvas.fillRect(0, 0, 1, 1)
    return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3)
  }
  const tint = rgb('accent', '--accent')
  const ink = rgb('text', '--text-primary')
  return {
    tint, ink, accent: 'rgb(' + tint + ')', muted: 'rgb(' + rgb('muted', '--text-secondary') + ')',
    text: 'rgb(' + ink + ')', wash: opacity => 'rgba(' + tint + ',' + opacity + ')',
    line: 'rgba(' + ink + ',0.1)', night: ink[1] > 140
  }
}

// Reserve each chart's final size in CSS. Build the visible trend first,
// then the heavier heat maps as they approach the scroll viewport.
function useChartReady(node, visible, trend) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!visible || ready || !node.current) return
    if (typeof IntersectionObserver === 'undefined') { setReady(true); return }
    let frame = 0
    const observer = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame)
      if (!entry.isIntersecting) return
      if (trend) setReady(true)
      else frame = requestAnimationFrame(() => setReady(true))
    }, { rootMargin: '32px 0px' })
    observer.observe(node.current)
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [node, ready, visible, trend])
  return ready
}

function Chart({ options, onPick, label, className = '', visible, revealKey, trend = false }) {
  const [node, revision] = useTheme()
  const level = useMotionLevel('feedback')
  const tokens = useMotionTokens()
  const { pressure } = useMotionBudget()
  const click = useRef(onPick)
  click.current = onPick
  const chartRef = useRef(null)
  const previous = useRef(null)
  const ready = useChartReady(node, visible, trend)
  const canInterpolate = trend && visible && level === 'full' && pressure < 2
  useContentTransition(node, ready ? revealKey ?? true : null, {
    visible: visible && ready, group: 'feedback', axis: 'none', decorative: true, opacity: .72, ms: tokens.ms.quick
  })
  useLayoutEffect(() => {
    const el = node.current
    if (!el || !ready) return undefined
    const chart = init(el)
    chartRef.current = chart
    chart.on('click', event => { if (event.data != null) click.current?.(event.data, event.name) })
    const observer = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight) return
      if (chart.getWidth() !== el.clientWidth || chart.getHeight() !== el.clientHeight) {
        chart.resize({ animation: { duration: 0 } })
      }
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      chart.dispose()
      chartRef.current = previous.current = null
    }
  }, [ready])
  // Only the short trend series interpolates. Heat maps enter as a whole,
  // with no per-cell work on a resize, theme switch or unrelated re-render.
  useLayoutEffect(() => {
    const chart = chartRef.current
    if (!chart) return undefined
    const theme = colors(node.current)
    const next = options(theme)
    const signature = trend && JSON.stringify([next.xAxis.data, next.series[0].data])
    const changed = trend && previous.current !== null && previous.current !== signature
    previous.current = signature
    const release = changed && canInterpolate && claimEffect(pressure)
    if (release) chart.on('finished', release)
    chart.setOption({
      animation: !!release, animationDuration: tokens.ms.switch, animationDurationUpdate: tokens.ms.switch,
      animationEasing: 'cubicOut', animationEasingUpdate: 'cubicOut',
      textStyle: { color: theme.muted, fontFamily: 'inherit' }, color: [theme.accent], ...next
    }, { notMerge: !release })
    return () => {
      if (!release) return
      if (!chart.isDisposed()) chart.off('finished', release)
      release()
    }
  }, [ready, options, revision, canInterpolate, trend, tokens.ms.switch])
  return <div className={'mi-chart ' + className} ref={node} role="img" aria-busy={!ready} aria-label={label} />
}

function tooltip(formatter) {
  return { confine: true, renderMode: 'richText', formatter, transitionDuration: 0 }
}

function heat(theme, maximum, dimension) {
  return {
    type: 'continuous', show: false, min: 0, max: Math.max(1, maximum), dimension,
    inRange: { color: [theme.wash(0.05), theme.wash(0.4), theme.accent] }
  }
}

function Activity({ data, onDay, visible }) {
  const years = useMemo(() => [...new Set(data.months.map(([k]) => k.slice(0, 4)))].reverse(), [data])
  const [chosen, setYear] = useState('')
  const [period, setPeriod] = useState('month')
  const year = years.includes(chosen) ? chosen : years[0]
  const trend = useMemo(() => theme => {
    const counts = new Map()
    for (const [key, count] of data.months) {
      const k = period === 'year' ? key.slice(0, 4) : key
      counts.set(k, (counts.get(k) || 0) + count)
    }
    const keys = period === 'year' ? [...counts.keys()] :
      Array.from({ length: 12 }, (_, i) => year + '-' + pad(i + 1))
    const labels = keys.map(k => period === 'year' ? k : Number(k.slice(5)) + '月')
    return {
      grid: { left: 42, right: 14, top: 18, bottom: 24 },
      tooltip: tooltip(({ dataIndex }) => labels[dataIndex] + '    ' + (counts.get(keys[dataIndex]) || 0) + ' 项'),
      xAxis: { type: 'category', data: labels, axisLabel: { color: theme.muted }, axisTick: { show: false },
        axisLine: { lineStyle: { color: theme.line } } },
      yAxis: { type: 'value', minInterval: 1, axisLabel: { color: theme.muted },
        splitLine: { lineStyle: { color: theme.line } } },
      series: [{ type: 'bar', barMaxWidth: 42, data: keys.map(k => counts.get(k) || 0),
        itemStyle: { borderRadius: [6, 6, 0, 0], color: theme.accent }, cursor: period === 'year' ? 'pointer' : 'default' }]
    }
  }, [data, year, period])
  const activeDays = useMemo(() => data.days.filter(([d]) => d.slice(0, 4) === year), [data, year])
  const calendar = useMemo(() => theme => ({
    tooltip: tooltip(({ data: [day, count] }) => day + '    ' + count + ' 项'),
    calendar: {
      range: year, left: 30, right: 12, top: 28, bottom: 6, cellSize: ['auto', 'auto'],
      itemStyle: { color: theme.wash(0.075), borderColor: 'transparent', borderWidth: 0 },
      splitLine: { show: false }, yearLabel: { show: false },
      dayLabel: { nameMap: ['日', '一', '二', '三', '四', '五', '六'], firstDay: 1, color: theme.muted },
      monthLabel: { nameMap: 'ZH', color: theme.muted, margin: 8 }
    },
    visualMap: heat(theme, Math.max(...activeDays.map(d => d[1])), 1),
    series: [{ type: 'heatmap', coordinateSystem: 'calendar',
      data: activeDays.map(([day, count]) => [day, count]), itemStyle: { borderRadius: 3 } }]
  }), [activeDays, year])
  if (!year) return <Empty icon={Clock3}>没有可用日期</Empty>
  return <section className="mi-card mi-activity">
    <header><h3>拍摄趋势</h3><div className="mi-controls">
      <Select aria-label="拍摄年份" value={year} onChange={e => { setYear(e.target.value); setPeriod('month') }}>
        {years.map(v => <option key={v} value={v}>{v} 年</option>)}
      </Select>
      <Tabs choices={[['month', '月度'], ['year', '年度']]} label="趋势粒度" value={period} onChange={setPeriod} />
    </div></header>
    <Chart trend visible={visible} options={trend} label="拍摄趋势柱状图" onPick={(_, name) => {
      if (period === 'year' && years.includes(name)) { setYear(name); setPeriod('month') }
    }} />
    <header><h3>拍摄日历</h3><small>{year} 年共 {activeDays.length} 天</small></header>
    <div className="mi-calendar-scroll"><Chart visible={visible} revealKey={year} options={calendar} label={year + ' 年拍摄热力日历'}
      className="mi-calendar" onPick={([day]) => onDay(activeDays.find(d => d[0] === day))} /></div>
    <p className="mi-note">选择有照片的日期回看。优先使用 EXIF 拍摄时间，缺失时采用文件日期。</p>
  </section>
}

function TagCloud({ tags, visible }) {
  const el = useRef(null)
  const [words, setWords] = useState([])
  const active = useRef(visible), resume = useRef(null)
  useLayoutEffect(() => {
    active.current = visible
    if (visible) resume.current?.()
  }, [visible])
  useContentTransition(el, words, { group: 'feedback', visible, axis: 'none', decorative: true })
  useEffect(() => {
    if (!tags.length) return undefined
    const layout = new CloudLayout().size([420, 206]).overflow(false)
    const placed = []
    let cursor = 0, frame = 0, stopped = false, inView = typeof IntersectionObserver === 'undefined'
    const shouldRun = () => !stopped && active.current && !document.hidden && inView && cursor < tags.length
    const schedule = () => {
      if (!frame && shouldRun()) frame = requestAnimationFrame(step)
    }
    const step = () => {
      frame = 0
      if (!shouldRun()) return
      const start = performance.now()
      while (cursor < tags.length && performance.now() - start < 5) {
        const [text, count] = tags[cursor++]
        const sprite = layout.getSprite(text, {
          datum: count, size: Math.min(13 + Math.round(24 * Math.sqrt(count / tags[0][1])), Math.floor(390 / text.length)),
          font: 'sans-serif', weight: 'bold', padding: 4, rotate: 0
        })
        const word = sprite && layout.place(sprite)
        if (word) placed.push(word)
      }
      if (cursor < tags.length) schedule()
      else setWords(placed)
    }
    const onVisibility = () => {
      if (document.hidden) { if (frame) cancelAnimationFrame(frame); frame = 0 }
      else schedule()
    }
    let observer
    if (typeof IntersectionObserver !== 'undefined' && el.current) {
      observer = new IntersectionObserver(([entry]) => {
        inView = !!entry?.isIntersecting
        if (!inView && frame) { cancelAnimationFrame(frame); frame = 0 }
        schedule()
      }, { threshold: 0.01 })
      observer.observe(el.current)
    }
    document.addEventListener('visibilitychange', onVisibility)
    resume.current = schedule
    schedule()
    return () => {
      stopped = true
      resume.current = null
      if (frame) cancelAnimationFrame(frame)
      observer?.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [tags])
  if (!tags.length) return <Empty>给照片添加标签后可查看词云</Empty>
  return <svg className="mi-cloud" ref={el} viewBox="-210 -103 420 206" role="img" aria-label="图库标签词云">
    {words.map(w => <text key={w.text} x={w.x} y={w.y} fontFamily={w.font}
      fontSize={w.size} fontWeight={w.weight} textAnchor="middle">
      <title>{w.text + ' · ' + w.datum + ' 项'}</title>{w.text}
    </text>)}
  </svg>
}

function Rank({ rows, onPick, empty = '暂无信息', visible }) {
  const ref = useRef(null)
  useContentTransition(ref, JSON.stringify(rows), {
    group: 'feedback', axis: 'none', visible, opacity: 0.8, decorative: true
  })
  if (!rows.length) return <Empty>{empty}</Empty>
  const Element = onPick ? 'button' : 'div'
  return <div className="mi-rank" ref={ref}>{rows.map(([label, n, key], i) =>
    <Element key={onPick ? key ?? label : i} className="mi-row" onClick={onPick ? () => onPick(i) : undefined}>
      <span title={label}>{label}</span><strong>{format(n)}</strong>
      <i><b style={{ scale: (n / rows[0][1]) + ' 1' }} /></i>
    </Element>)}</div>
}

function Parameters({ data, visible }) {
  const tabs = [['focal', '焦段'], ['apertures', '光圈'], ['devices', '相机'], ['weather', '天气'], ['filters','游戏滤镜'], ['lights','游戏灯光'], ['outfits', '套装']]
  const [field, setField] = useState(() => tabs.find(([key]) => data[key]?.length)?.[0] || 'focal')
  return <section className="mi-card">
    <header><h3>常用参数</h3><Select aria-label="查看常用参数" value={field} onChange={e => setField(e.target.value)}>
      {tabs.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
    </Select></header>
    <Rank visible={visible} rows={(data[field]||[]).slice(0, 5)} empty="当前图库没有这项拍摄信息" />
    {field === 'weather' && data.weather.length > 0 && <p className="mi-note">编号来自游戏照片的天气字段</p>}
  </section>
}

function ToneSample({ file, result, api, onEdit, visible }) {
  const ref = useRef(null)
  useContentTransition(ref, file.id, {
    group: 'feedback', axis: 'y', distance: 4, initial: true, visible, decorative: true
  })
  return <button ref={ref} onClick={() => onEdit(file)} data-tip={file.fileName + ' · 打开编辑器'}
    aria-label={'编辑 ' + file.fileName}>
    <img src={api.thumb(file)} alt={file.fileName} loading="lazy"/>
    {result.map((hex, i) => <span key={i} style={{ backgroundColor: hex }} title={hex} />)}
  </button>
}

function Tones({ images, api, onEdit, visible }) {
  const [rows, setRows] = useState([])
  const [running, setRunning] = useState(false)
  const [note, setNote] = useState('')
  const [noteRole, setNoteRole] = useState('status')
  const generation = useRef(0)
  useEffect(() => () => { generation.current++ }, [])
  const total = Math.min(12, images.length)
  if (!total) return null
  async function analyze() {
    const active = ++generation.current
    setRunning(true)
    setNote(''); setNoteRole('status')
    setRows([])
    try {
      const outcome = await api.foreground(async (signal, progress) => {
        let failures = 0, completed = 0, aborted = false
        for (let i = 0; i < total; i++) {
          if (active !== generation.current) return null
          signal.throwIfAborted()
          progress('提取拍摄色调', completed, total)
          const file = images[Math.round(i * (images.length - 1) / Math.max(1, total - 1))]
          try {
            const result = await api.palette(file.id, 5, signal)
            signal.throwIfAborted()
            if (result.length && active === generation.current) setRows(prev => [...prev, { file, result }])
            else failures++
          } catch (error) {
            if (signal.aborted || error.name === 'AbortError') { aborted = true; break }
            failures++
          }
          completed++
          progress('提取拍摄色调', completed, total)
        }
        return { failures, aborted }
      })
      if (outcome && active === generation.current) {
        if (outcome.failures) { setNoteRole('alert'); setNote(outcome.failures + ' 张照片无法提取颜色') }
        else if (outcome.aborted) { setNoteRole('status'); setNote('已停止提取') }
      }
    } catch (error) {
      if (active === generation.current) {
        const isStop = error?.name === 'AbortError'
        setNoteRole(isStop ? 'status' : 'alert')
        setNote(isStop ? '已停止提取' : (error?.message || '提取失败'))
      }
    } finally {
      if (active === generation.current) setRunning(false)
    }
  }
  return <section className="mi-card mi-tones">
    <header><h3>拍摄色调</h3><button className="mi-btn" onClick={running ? api.cancel : analyze}>
      {running ? '停止提取' : rows.length ? '重新提取' : '提取色调'}
    </button></header>
    <p className="mi-note">按时间顺序等距选取 {total} 张照片，展示每张照片最常见的 5 种颜色。{note && <span role={noteRole}>{note}</span>}</p>
    {rows.length > 0 && <div className="mi-tone-grid">{rows.map(({ file, result }) =>
      <ToneSample key={file.id} file={file} result={result} api={api} onEdit={onEdit} visible={visible} />)}</div>}
  </section>
}

function HeatGrid({ points, earth = false, onPick, visible }) {
  const options = useMemo(() => theme => {
    let rows = points
    const width = earth ? 36 : 28, height = earth ? 18 : 14
    if (earth) {
      const bins = new Map()
      for (const [lat, lon, count, label, id] of points) {
        const x = Math.min(width - 1, Math.floor((lon + 180) / 10))
        const y = Math.min(height - 1, Math.floor((lat + 90) / 10))
        const key = x + y * width
        if (!bins.has(key)) bins.set(key, [x, y, 0, label, id])
        bins.get(key)[2] += count
      }
      rows = [...bins.values()]
    }
    const axis = (n, key) => ({
      type: 'category', axisLine: { show: false }, axisTick: { show: false },
      data: Array.from({ length: n }, (_, i) => i),
      axisLabel: { show: earth, fontSize: 10, color: theme.muted, interval: 5,
        formatter: value => (Number(value) * 10 - (key === 'x' ? 180 : 90)) + '°' },
      splitArea: { show: true, areaStyle: { color: [theme.wash(0.035), theme.wash(0.07)] } }
    })
    return {
      grid: { top: 10, bottom: earth ? 26 : 10, left: earth ? 35 : 0, right: 0 },
      xAxis: axis(width, 'x'), yAxis: axis(height, 'y'),
      visualMap: heat(theme, Math.max(...rows.map(r => r[2])), 2),
      tooltip: tooltip(({ data: [, , n, label, , x, y] }) =>
        (label || '拍摄区域') + '    ' + n + ' 张' + (earth ? '' : '\nX ' + x + '    Y ' + y)),
      series: [{ type: 'heatmap', data: rows, itemStyle: { borderRadius: 3 } }]
    }
  }, [points, earth])
  return <Chart visible={visible} className="mi-heat" options={options} label={earth ? '实拍经纬度热力' : '游戏世界坐标热力'}
    onPick={row => onPick(row[4])} />
}

function globeAngles([lat, lon]) {
  return { phi: Math.PI * 1.5 - lon * Math.PI / 180, theta: lat * Math.PI / 180 }
}

function Globe({ earth, focus, onPick, visible }) {
  const [node, revision] = useTheme()
  const [available, setAvailable] = useState(true)
  const level = useMotionLevel('gallery')
  const tokens = useMotionTokens()
  const { pressure } = useMotionBudget()
  const camera = useRef(null)
  const settings = useRef(null)
  const lastPose = useRef(null)
  settings.current = { visible, pressure, level, tokens, onPick }
  useLayoutEffect(() => {
    const container = node.current
    if (!available) return
    const canvas = document.createElement('canvas')
    container.append(canvas)
    let globe, start, observer
    const pose = lastPose.current || globeAngles(earth[focus.index] || earth[0])
    let { phi, theta } = pose
    let flight = null
    const draw = (p, t) => {
      phi = p
      theta = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, t))
      lastPose.current = { phi, theta }
      globe?.update(lastPose.current)
    }
    const stop = (commit = false) => {
      if (!flight) return
      const current = flight
      flight = null
      current.animation.stop()
      current.release()
      if (commit) draw(current.phi, current.theta)
    }
    const aim = target => {
      stop()
      const p = nearestGlobeAngle(phi, target.phi)
      const t = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, target.theta))
      const delta = Math.hypot(p - phi, t - theta)
      const { level, visible, pressure, tokens } = settings.current
      const release = delta > 0.001 && level === 'full' && visible && claimEffect(pressure)
      if (!release) { draw(p, t); return }
      const fromP = phi, fromT = theta
      const duration = delta > 0.5 ? tokens.ms.nav : tokens.ms.release
      const animation = animate(0, 1, {
        duration: duration / 1000, ease: tokens.easePoints.standard,
        onUpdate: progress => draw(fromP + (p - fromP) * progress, fromT + (t - fromT) * progress),
        onComplete: () => { flight = null; release() }
      })
      flight = { phi: p, theta: t, animation, release }
    }
    camera.current = { aim, stop }
    try {
      if (!canvas.getContext('webgl2', { alpha: true }) && !canvas.getContext('webgl', { alpha: true })) {
        setAvailable(false)
      } else {
        const theme = colors(container)
        const tint = theme.tint.map(n => n / 255), ink = theme.ink.map(n => n / 255)
        const size = Math.max(1, container.clientWidth)
        globe = createGlobe(canvas, {
          width: size, height: size, devicePixelRatio: Math.min(2, devicePixelRatio || 1),
          phi, theta, dark: theme.night ? 1 : 0, diffuse: 1,
          mapSamples: 20000, mapBrightness: 3.6, shading: 0.18, scale: globeScale, markerElevation:0,
          baseColor: ink.map(n => theme.night ? n * 0.19 : 0.84 + n * 0.2),
          markerColor: tint, glowColor: tint, mapColor: ink, mapFade: 0.4, markerSurface: 1,
          markers: earth.map(([lat, lon, count]) => ({
            location: [lat, lon], size: 0.025 + Math.sqrt(count / earth[0][2]) * 0.055
          }))
        })
        observer = new ResizeObserver(() => {
          if (container.clientWidth > 0) globe.update({ width: container.clientWidth, height: container.clientWidth })
        })
        observer.observe(container)
        let down=null
        canvas.onpointerdown = e => {
          if(e.button!==0||!e.isPrimary||!settings.current.visible)return
          stop()
          down=start=e; canvas.setPointerCapture(e.pointerId)
        }
        canvas.onpointerup=e=>{
          if(!start||!down||down.pointerId!==e.pointerId)return
          const rect=canvas.getBoundingClientRect()
          const id=pickOnGlobe(earth,phi,theta,e.clientX-rect.left-rect.width/2,e.clientY-rect.top-rect.height/2,rect.width)
          if(id!=null && settings.current.visible)settings.current.onPick(id)
          start=down=null
        }
        canvas.onpointermove = e => {
          if (!start||start.pointerId!==e.pointerId||!settings.current.visible) return
          if(down && Math.hypot(e.clientX-down.clientX,e.clientY-down.clientY)>5)down=null
          if(down)return
          draw(phi + (e.clientX - start.clientX) / 140, theta + (e.clientY - start.clientY) / 140)
          start = e
        }
        canvas.onpointercancel = canvas.onlostpointercapture = () => { start = down = null }
        canvas.tabIndex = 0
        canvas.setAttribute('aria-label', '拖动或按方向键旋转地球，点击标记或按回车浏览照片')
        canvas.onkeydown = e => {
          if (!settings.current.visible || start) return
          if (e.key === 'Enter') {
            stop(true)
            const id = pickOnGlobe(earth, phi, theta, 0, 0, container.clientWidth)
            if (id != null) settings.current.onPick(id)
          }
          const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key]
          if (direction) {
            e.preventDefault()
            aim({ phi: (flight?.phi ?? phi) + direction[0] / 4, theta: (flight?.theta ?? theta) + direction[1] / 4 })
          }
        }
      }
    } catch { setAvailable(false) }
    return () => {
      observer?.disconnect()
      stop()
      camera.current = null
      globe?.destroy()
      container.replaceChildren()
    }
  }, [earth, revision, available])
  useLayoutEffect(() => {
    camera.current?.aim(globeAngles(earth[focus.index] || earth[0]))
  }, [earth, focus])
  useLayoutEffect(() => {
    if (level !== 'full' || !visible || pressure >= 2) camera.current?.stop(true)
  }, [level, visible, pressure])
  if (!available) return <><HeatGrid earth points={earth} onPick={onPick} visible={visible} />
    <p className="mi-note">当前设备不支持 WebGL，已显示经纬度热力</p></>
  return <>
    <div className="mi-globe" ref={node} />
    <p className="mi-note">拖动旋转，点击标记浏览照片。位置精度为 0.1°。</p>
  </>
}

function Footprints({ data, onPick, visible }) {
  const [group, setGroup] = useState(data.worlds.length || !data.earth.length ? 'game' : 'gps')
  const [kind, setKind] = useState('globe')
  const [worldKey, setWorldKey] = useState('')
  const [focus, setFocus] = useState({ index: 0 })
  const map = useRef(null)
  const world = data.worlds.find(w => w.key === worldKey) || data.worlds[0]
  const game = group === 'game'
  useContentTransition(map, game ? 'game:' + world?.key : kind, {
    visible, axis: 'none', opacity: 0.55
  })
  const places = game ? data.places.filter(p => p.key.startsWith('game:' + (world?.key || 'unknown') + ':')) : []
  const ranks = game ? places.slice(0, 8).map(p => [p.name, p.count, p.key])
    : data.earth.slice(0, 8).map(p => [p[3], p[2], p[4]])
  return <div className="mi-columns">
    <section className="mi-card">
      <header><h3>{game ? '游戏足迹' : '实拍足迹'}</h3>
        <Tabs label="坐标类型" choices={[['game', '游戏'], ['gps', '实拍 GPS']]} value={group} onChange={setGroup} />
      </header>
      {game ? world ? <>
        <header><Select aria-label="选择游戏世界" value={world.key} onChange={e => setWorldKey(e.target.value)}>
          {data.worlds.map(w => <option key={w.key} value={w.key}>{w.name} · {w.count} 张</option>)}
        </Select><small>世界坐标 XY</small></header>
        <div ref={map}><HeatGrid points={world.bins} onPick={onPick} visible={visible} /></div>
        <p className="mi-note">颜色越深，拍摄越多。选择一个区域可打开代表照片。</p>
      </> : <Empty icon={Compass}>没有可解码的游戏坐标</Empty> : data.earth.length ? <>
        <header><small>{data.gpsShots} 张含定位的照片</small>
          <Tabs label="足迹视图" choices={[['globe', '地球'], ['heat', '热力']]} value={kind} onChange={setKind} /></header>
        <div className="mi-footprint-map" ref={map}>
          {kind === 'globe' ? <Globe earth={data.earth} focus={focus} onPick={onPick} visible={visible} /> : <>
            <HeatGrid points={data.earth} earth onPick={onPick} visible={visible} />
            <p className="mi-note">横轴为经度，纵轴为纬度。每格为 10° × 10° 的拍摄区域。</p>
          </>}
        </div>
      </> : <Empty icon={Earth}>实拍照片中没有 GPS 位置</Empty>}
    </section>
    <section className="mi-card">
      <header><h3>常去地点</h3><small>{game ? '已识别地点' : '按坐标归集'}</small></header>
      <Rank visible={visible} rows={ranks} empty="暂无可识别地点" onPick={i => {
        if (game) onPick(places[i].ids[0])
        else { setKind('globe'); setFocus({ index: i }); onPick(data.earth[i][4]) }
      }} />
    </section>
  </div>
}

export function Insights({ api, files, onEdit, visible = true, active = true }) {
  const report = useReport(api, files)
  const { data } = report
  const library = useLibrary(files, data?.excludedIds)
  const [tab, setTab] = useState('overview')
  const [day, setDay] = useState(null)
  const body = useRef(null), details = useRef(null)
  useContentTransition(body, data ? 'report' : report.initializing ? 'loading' : 'intro', {
    group: 'feedback', axis: 'none', visible
  })
  useContentTransition(details, tab, { visible, axis: 'x', direction: tab === 'places' ? 1 : -1 })
  function open(id) {
    const place=data.places.find(p=>p.key.startsWith('gps:')&&p.ids.includes(id))
    const images=place?.ids.map(i=>library.index.get(i)).filter(Boolean)
    if(images?.length){setDay({name:place.name,images});return}
    const file = library.index.get(id)
    if (file) onEdit(file)
    else api.toast('照片已不在当前图库，请更新洞察', 'error')
  }
  function showDay(row) {
    if (!row) return
    const images = row[2].map(id => library.index.get(id)).filter(Boolean)
    if (images.length) setDay({ name: row[0], images })
    else api.toast('这天没有可回看的照片')
  }
  return <div className="mi-root">
    <div className="mi-wrap">
      <div className="mi-header">
        <div><h2>拍摄洞察</h2>{data?.generatedAt && <small>统计于 {new Date(data.generatedAt).toLocaleString('zh-CN')}</small>}</div>
        {data && <div className="mi-controls">
          <Tabs label="洞察类型" choices={[['overview', '总览'], ['places', '拍摄足迹'], ['reports','年月报告']]} value={tab} onChange={setTab} />
          <Generate report={report} disabled={!library.records} />
        </div>}
      </div>
      <Progress report={report} visible={visible} />
      <div className="mi-content" ref={body}>
      {!data && report.initializing ? <div className="mi-card" role="status" style={{minHeight:180,display:'flex',alignItems:'center',justifyContent:'center'}}>正在读取本地洞察缓存…</div> :
        !data ? <FirstRun report={report} api={api} library={library} visible={visible} /> : <>
        {tab!=='reports'&&<div className="mi-summary">
          {[[Images, '照片', data.images], [Clock3, '视频', data.videos], [Heart, '收藏', data.favorites],
            [CalendarDays, '拍摄天数', data.days.length]].map(([Icon, label, n]) =>
            <div key={label}><Icon size={18} strokeWidth={1.7} /><span>{label}</span><b>{format(n)}</b></div>)}
        </div>}
        <div className="mi-content mi-details" ref={details}>
        {tab === 'reports' ? <Reports api={api} data={data} library={library} active={active}/> : tab === 'overview' ? <><div className="mi-columns">
          <Activity data={data} onDay={showDay} visible={visible} />
          <div className="mi-side">
            <Parameters data={data} visible={visible} />
            <section className="mi-card"><header><h3>标签词云</h3></header><TagCloud tags={data.tags} visible={visible} /></section>
          </div>
        </div>{data.images > 0 && <Tones visible={visible} key={data.generatedAt} images={library.images} api={api} onEdit={onEdit} />}</> :
          <Footprints data={data} onPick={open} visible={visible} />}
        </div>
        <p className="mi-note">已解码 {format(data.gameShots)} 张游戏照片，{format(data.exifShots)} 张附有 EXIF。
          {data.missing > 0 && '已跳过 '+data.missing+' 项（缺失 '+data.skipped.missing+'，损坏 '+data.skipped.corrupted+'，读取失败 '+data.skipped.readFailed+'）。'}
          {data.decodeFailed > 0 && '有 '+data.decodeFailed+' 张未完成游戏解码，已使用普通照片信息，可更新洞察重试。'}</p>
      </>}
      </div>
    </div>
    <MotionPresence>
      {day && <DialogLayer key="day-story" label={day.name + ' 回顾'} onDismiss={() => setDay(null)} panelClassName="me-dialog-story">
        <Story key={day.name} api={api} onEdit={onEdit} items={day.images}
          title={day.name} onClose={() => setDay(null)} visible={active} />
      </DialogLayer>}
    </MotionPresence>
  </div>
}

// Blur a tiny, display-only copy once. Resizing or compositing a slide then
// scales a bitmap instead of filtering the whole viewport on every frame.
function softBackdrop(image, edge) {
  try {
    const buffer = image.ownerDocument.createElement('canvas')
    const ratio = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight))
    const width = buffer.width = Math.max(1, Math.round(image.naturalWidth * ratio))
    const height = buffer.height = Math.max(1, Math.round(image.naturalHeight * ratio))
    const ctx = buffer.getContext('2d')
    if (!ctx || !('filter' in ctx)) return image
    const radius = Math.max(width, height) / 50
    ctx.filter = 'blur(' + radius + 'px) brightness(60%)'
    ctx.drawImage(image, 0, 0, width, height)
    return buffer
  } catch { return image }
}

// Decode the next low-resolution backdrop offscreen. Only the newest request
// can replace it, and at most two layers coexist while the foreground slides.
function StoryBackdrop({ src, mediaId, visible, level }) {
  const holder = useRef(null), current = useRef(null), policy = useRef(null)
  const { pressure } = useMotionBudget()
  const tokens = useMotionTokens()
  const enabled = visible && level === 'full' && pressure < 2
  policy.current = { enabled, pressure, tokens }
  useLayoutEffect(() => {
    if (!enabled) current.current?.commit()
  }, [enabled])
  useLayoutEffect(() => {
    const el = holder.current
    let alive = true
    const image = new Image()
    image.alt = ''
    image.decoding = 'async'
    image.src = src
    image.decode().then(() => {
      if (!alive) return
      const { enabled, pressure, tokens } = policy.current
      const layer = softBackdrop(image, tokens.limits.backdropEdge)
      layer.dataset.mediaId = mediaId
      current.current?.commit()
      const release = enabled && el.childElementCount && layer.animate && claimEffect(pressure)
      let adopted = false
      current.current = crossfadeImage(el, layer, {
        level: release ? 'full' : 'off', ms: tokens.ms.switch, tokens,
        tracker: { begin() { adopted = true; return release } }
      })
      if (release && !adopted) release()
    }, () => {
      if (!alive) return
      current.current?.commit()
      el.replaceChildren()
    })
    return () => {
      alive = false
      current.current?.commit()
      current.current = null
    }
  }, [src, mediaId])
  return <div className="mi-haze" ref={holder} aria-hidden="true" />
}

// Keep one foreground image per mounted slide. A late full-resolution decode
// can only promote its own thumbnail, never the current slide of a new batch.
function StoryPhoto({ file, api, active }) {
  const small = api.thumb(file, 'low'), full = api.photo(file)
  const [ready, setReady] = useState(false)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    if (ready || !active || full === small) return
    let alive = true
    const image = new Image()
    image.decoding = 'async'
    image.src = full
    image.decode().then(() => { if (alive) setReady(true) }, () => {})
    return () => {
      alive = false
      if (!image.complete) image.removeAttribute('src')
    }
  }, [ready, active, small, full])
  return <img src={ready || missing ? full : small} alt={file.fileName} draggable={false}
    decoding="async" onError={() => setMissing(true)} />
}

const BATCH = 36
function Story({ api, items, title, onEdit, onClose, visible = true }) {
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [onScreen, setOnScreen] = useState(true)
  const container = useRef(null)
  const viewport = useRef(null)
  const carousel = useRef(null)
  const caption = useRef(null), bounds = useRef(null), toggle = useRef(null), swipe = useRef(null)
  const galleryLevel = useMotionLevel('gallery')
  const tokens = useMotionTokens()
  const { pressure } = useMotionBudget()
  const isPresent = useIsPresent()
  const covered = useModalOcclusion(container)
  const active = visible && isPresent && !covered
  const inView = active && onScreen
  const index = Math.max(0, Math.min(position, items.length - 1))
  const offset = Math.floor(index / BATCH) * BATCH
  const slides = useMemo(() => items.slice(offset, offset + BATCH), [items, offset])
  const current = items[index]
  const immersive = Boolean(onClose) || expanded
  const viewLabel = onClose ? '关闭回顾' : expanded ? '恢复视图' : '沉浸回顾'
  const playLabel = playing ? '暂停' : '自动播放'
  const changeView = () => {
    if (onClose) return onClose()
    bounds.current = container.current?.getBoundingClientRect()
    setExpanded(value => !value)
  }
  const move = useCallback(n => setPosition(pos => (pos + n + items.length) % items.length), [items.length])
  useContentTransition(caption, current?.id, {
    group: 'gallery', axis: 'none', opacity: 0.44, ms: tokens.ms.switch, visible: inView
  })
  const glide = galleryLevel === 'full' && inView && pressure < 2
  useLayoutEffect(() => {
    if (!viewport.current || !slides.length) return undefined
    const instance = EmblaCarousel(viewport.current, {
      startIndex: Math.max(0, index - offset), loop: false,
      duration: glide ? tokens.media.emblaDuration : 0, watchDrag: glide
    })
    instance.on('select', () => setPosition(offset + instance.selectedScrollSnap()))
    instance.on('pointerDown', () => setPlaying(false))
    carousel.current = instance
    return () => { instance.destroy(); carousel.current = null; swipe.current = null }
  }, [offset, slides, glide, tokens.media.emblaDuration])
  useLayoutEffect(() => {
    const currentSnap = carousel.current?.selectedScrollSnap()
    if (currentSnap !== index - offset) {
      // Adjacent slide moves glide; wrap/batch jumps never rewind through a
      // whole strip of slides.
      const track = carousel.current?.scrollProgress() * (slides.length - 1)
      const jump = !glide || Math.abs((index - offset) - (currentSnap ?? 0)) > 1 ||
        Math.abs((index - offset) - track) > 1.05
      carousel.current?.scrollTo(index - offset, jump)
    }
  }, [index, offset, glide, slides.length])
  // Stop playing flag when leaving full, exiting presence, hidden page or
  // covered by another page modal. Suspend timers while offscreen/hidden.
  useEffect(() => {
    if (playing && (galleryLevel !== 'full' || !active)) setPlaying(false)
  }, [playing, galleryLevel, active])
  const canRun = playing && items.length > 1 && glide
  useEffect(() => {
    if (!canRun) return undefined
    const timer = setTimeout(() => { move(1) }, tokens.timers.autoplay)
    return () => clearTimeout(timer)
  }, [canRun, index, move, tokens])
  useEffect(() => {
    const el = container.current
    if (!el || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting), { threshold: 0.05 })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  // Capture the live visual rectangle before changing layout, then invert
  // only the outer frame. Embla retains sole ownership of its slide strip.
  useLayoutEffect(() => {
    const el = container.current, from = bounds.current
    bounds.current = null
    if (!el || !from || onClose) return undefined
    carousel.current?.reInit()
    const target = expanded ? el : toggle.current
    target?.focus({ preventScroll: true })
    const to = el.getBoundingClientRect()
    if (!inView || galleryLevel === 'off' || !to.width || !to.height) return undefined
    const full = galleryLevel === 'full'
    const frames = full ? [
      { translate: `${from.left - to.left}px ${from.top - to.top}px`, scale: `${from.width / to.width} ${from.height / to.height}` },
      { translate: '0px 0px', scale: '1 1' }
    ] : [{ opacity: 0.8 }, { opacity: 1 }]
    const effect = playOwned(el, frames, {
      duration: full ? tokens.ms.panel : tokens.ms.reduced, easing: tokens.ease.standard
    }, { decorative: true, pressure })
    return () => effect?.cancel()
  }, [expanded, galleryLevel, inView, pressure])
  // Embla's drag release has its own inertia even at duration 0. Keep swipe
  // input in reduced/off mode but commit a single step directly on release.
  function beginSwipe(e) {
    if (glide || !inView || !e.isPrimary || e.button !== 0) return
    swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function finishSwipe(e) {
    const start = swipe.current
    if (!start || start.id !== e.pointerId) return
    swipe.current = null
    const dx = e.clientX - start.x
    if (Math.abs(dx) >= 32 && Math.abs(dx) > Math.abs(e.clientY - start.y)) move(dx < 0 ? 1 : -1)
  }
  if (!current) return <Empty>暂无可回顾的照片</Empty>
  return <div ref={container} tabIndex={0} className={'mi-story' + (expanded && !onClose ? ' mi-expanded' : '')}
    role="region" aria-label={title} onKeyDown={event => {
      if (event.defaultPrevented || event.target?.closest?.('input,textarea,select,[role="combobox"]')) return
      if (event.key === 'Escape' && !onClose && expanded) changeView()
      else if (event.key === 'ArrowLeft') move(-1)
      else if (event.key === 'ArrowRight') move(1)
      else if (event.key === ' ' && event.target === container.current && items.length > 1 && galleryLevel === 'full') setPlaying(p => !p)
      else return
      event.preventDefault(); event.stopPropagation()
    }}>
    {pressure < 2 && <StoryBackdrop key={offset} src={api.thumb(current, 'low')} mediaId={current.id}
      visible={inView} level={galleryLevel} />}
    <div className="mi-viewport" ref={viewport} onPointerDown={beginSwipe} onPointerUp={finishSwipe}
      onLostPointerCapture={() => { swipe.current = null }} onPointerCancel={() => { swipe.current = null }}>
      <div>{slides.map((file, i) => <div key={file.id} className="mi-slide"
        aria-current={index - offset === i ? 'true' : undefined} aria-hidden={index - offset !== i}>
        {Math.abs(i - (index - offset)) <= 1 &&
          <StoryPhoto key={JSON.stringify([file.filePath, file.modifiedAt, file.fileSize])} api={api} file={file} active={inView} />}
      </div>)}</div>
    </div>
    <div className="mi-story-head"><span>{title}　{index + 1} / {format(items.length)}</span>
      <button ref={toggle} data-tip={viewLabel} aria-label={viewLabel}
        data-me-initial-focus={onClose ? '' : undefined}
        aria-expanded={onClose ? undefined : immersive} onClick={changeView}>
        {onClose ? <X size={19} /> : expanded ? <Minimize size={19}/> : <Maximize size={19} />}
      </button>
    </div>
    {items.length > 1 && <>
      <button className="mi-prev" data-tip="上一张" aria-label="上一张" onClick={() => move(-1)}><ChevronLeft size={24} /></button>
      <button className="mi-next" data-tip="下一张" aria-label="下一张" onClick={() => move(1)}><ChevronRight size={24} /></button>
    </>}
    <div className="mi-story-foot">
      <div ref={caption}><strong>{current.fileName}</strong><small>{dateKey(current.createdAt)}
        {current.isFavorite ? '　·　已收藏' : ''}</small></div>
      {items.length > 1 && <button aria-label={playLabel}
        data-tip={galleryLevel !== 'full' ? '当前动效档位已停用自动播放' : playLabel}
        disabled={galleryLevel !== 'full'} onClick={() => setPlaying(!playing)}>
        {playing ? <Pause size={19} /> : <Play size={19} />}
      </button>}
      <button onClick={() => { if (onClose) onClose(); else if (expanded) setExpanded(false); onEdit(current) }}><SlidersHorizontal size={16} /> 编辑</button>
    </div>
  </div>
}

function StampPulse({ visible, onDone }) {
  const pulse = useRef(null)
  const level = useMotionLevel('feedback')
  const { pressure } = useMotionBudget()
  const tokens = useMotionTokens()
  const active = visible && level === 'full' && pressure < 2
  useLayoutEffect(() => {
    if (!active) { onDone(); return undefined }
    const effect = playOwned(pulse.current, [
      { scale: '0.84', opacity: 0, easing: 'ease-in' },
      { scale: '0.48', opacity: 1, offset: 0.28, easing: tokens.ease.standard },
      { scale: '1', opacity: 0 }
    ], { duration: tokens.ms.nav }, { decorative: true, pressure, onFinish: onDone })
    if (!effect) onDone()
    return () => effect?.cancel()
  }, [active])
  return <span ref={pulse} className="mi-pulse" aria-hidden="true" />
}

function Seal({ done, disabled, toggle, visible }) {
  const [pulse, setPulse] = useState(false)
  const label = done ? '取消盖章' : '盖章收集'
  return <button className="mi-seal" aria-pressed={done} data-tip={label} aria-label={label}
    disabled={disabled} onClick={async () => setPulse(!!(await toggle()))}>
    {done ? <Check size={17} /> : <Stamp size={17} />}
    {done && pulse && <StampPulse visible={visible} onDone={() => setPulse(false)} />}
  </button>
}

const STAMPS_KEY = 'memories.stamps.v1'
function MemoryButton({items,title,create}){
  if(!create||!items.length)return null
  const rows=items.length<=36?items:Array.from({length:36},(_,i)=>items[Math.round(i*(items.length-1)/35)])
  return <button className="mi-btn" onClick={()=>create(rows,'memory',title)}>
    <Film size={15}/>生成回忆视频{items.length>36?' · 选取 36 张':''}
  </button>
}
function StampBook({ api, report, library, onEdit, visible, active, create }) {
  const [stamps, setStamps] = useState(new Set())
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState('all')
  const [limit, setLimit] = useState(24)
  const [place, setPlace] = useState(null)
  const cards = useRef(null)
  const places = report.data?.places || []
  const count = places.filter(p => stamps.has(p.key)).length
  const matching = places.filter(p => filter === 'all' || stamps.has(p.key) === (filter === 'done'))
  const photos = useMemo(() => place?.ids.map(id => library.index.get(id)).filter(Boolean) || [], [library.index, place])
  useContentTransition(cards, places.length ? filter : '', { group: 'gallery', visible, axis: 'none' })
  useEffect(() => {
    let mounted = true
    api.storage.get(STAMPS_KEY).then(items => {
      if (!mounted) return
      if (Array.isArray(items)) setStamps(new Set(items))
      setReady(true)
    }).catch(() => { if (mounted) api.toast('无法读取集邮记录', 'error') })
    return () => { mounted = false }
  }, [])
  async function toggle(key) {
    const next = new Set(stamps)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setBusy(true)
    try {
      await api.storage.set(STAMPS_KEY, [...next])
      setStamps(next)
      api.toast(next.has(key) ? '已盖章收藏此地点' : '已取消盖章', 'status')
      return next.has(key)
    } catch (error) { api.toast(error?.message || '集邮记录保存失败', 'error') }
    finally { setBusy(false) }
  }
  return <>
    <section className="mi-card mi-book">
      <header><h3><MapPin size={17} /> 地点集邮</h3><Generate report={report} disabled={!library.records} /></header>
      <Progress report={report} visible={visible} />
      {report.initializing ? <div className="mi-empty" role="status">正在读取本地缓存…</div> :
        !report.data ? <Empty icon={Stamp}>生成洞察后，游戏拍摄地点和实拍位置会出现在这里。</Empty> :
        !places.length ? <Empty icon={MapPin}>尚未找到游戏地点或 GPS 信息</Empty> : <>
          <div className="mi-meter"><ProgressBar value={count} max={places.length} label="地点集邮进度" />
            <span>收集了 {count} / {places.length} 枚</span>
            <Tabs label="集邮筛选" value={filter} onChange={v => { setFilter(v); setLimit(24) }}
              choices={[['all', '全部'], ['done', '已盖章'], ['todo', '待收集']]} />
          </div>
          <div className="mi-postcards" ref={cards}>
            {matching.slice(0, limit).map(p => {
              const cover = library.index.get(p.ids[0])
              const done = stamps.has(p.key)
              return <article className="mi-postcard" key={p.key} data-stamped={done}>
                <button className="mi-cover" disabled={!cover} aria-label={'回顾 ' + p.name} data-tip={'回顾 ' + p.name} onClick={() => setPlace(p)}>
                  {cover && <img src={api.thumb(cover)} alt="" loading="lazy" decoding="async" />}
                  <span>{p.key.startsWith('game:') ? '游戏' : '实拍'} · {format(p.count)} 张</span>
                </button>
                <footer>
                  <div><strong title={p.name}>{p.name}</strong><small>{p.first ? p.first + ' 首次拍摄' : '拍摄日期未知'}</small></div>
                  <Seal done={done} disabled={!ready || busy} toggle={() => toggle(p.key)} visible={visible} />
                </footer>
              </article>
            })}
          </div>
          {!matching.length && <Empty icon={Stamp}>{filter === 'done' ? '点击地点右下角的印章开始收集' : '当前地点已全部收集'}</Empty>}
          {matching.length > limit && <button className="mi-btn mi-more" onClick={() => setLimit(n => n + 24)}>查看更多地点 <ArrowRight size={15}/></button>}
        </>}
    </section>
    <MotionPresence>
      {place && <DialogLayer key="place-story" label={place.name + ' 回顾'} onDismiss={() => setPlace(null)} panelClassName="me-dialog-story">
        <MemoryButton items={photos} title={place.name} create={create}/>
        <Story title={place.name} api={api} items={photos}
          onEdit={onEdit} onClose={() => setPlace(null)} visible={active} />
      </DialogLayer>}
    </MotionPresence>
  </>
}

function randomize(images) {
  const result = [...images]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const tmp = result[i]
    result[i] = result[j]
    result[j] = tmp
  }
  return result
}

export function Memories({ api, files, onEdit, create, visible = true, active = true }) {
  const report = useReport(api, files)
  const library = useLibrary(files, report.data?.excludedIds)
  const [mode, setMode] = useState(library.favorites.length ? 'favorites' : 'random')
  const [seed, setSeed] = useState(0)
  const today = dateKey(Date.now())
  const history = useMemo(() => {
    if (mode !== 'history') return []
    const sameDate = day => day.slice(5) === today.slice(5) && day < today
    if (!report.data) return library.images.filter(file => sameDate(dateKey(file.createdAt)))
    return report.data.days.filter(([day]) => sameDate(day)).flatMap(([, , ids]) =>
      ids.map(id => library.index.get(id)).filter(Boolean))
  }, [report.data, library, today, mode])
  const random = useMemo(() => mode === 'random' ? randomize(library.images) : [], [library, seed, mode])
  const choices = [
    ['favorites', '我的收藏', library.favorites], ['history', '那年今日', history],
    ['random', '随机回放', random], ['stamps', '地点集邮', []]
  ]
  const [, title, items] = choices.find(([id]) => id === mode)
  const body = useRef(null)
  useContentTransition(body, mode === 'stamps' ? mode : report.initializing ? 'loading' : mode + seed, {
    visible, axis: 'none', opacity: 0.58, group: 'gallery'
  })
  return <div className="mi-root">
    <div className="mi-wrap mi-memories">
      <div className="mi-header">
        <h2>时光回顾</h2>
        <Tabs choices={choices} value={mode} onChange={setMode} label="回顾方式" />
      </div>
      <div className="mi-content" ref={body}>
      {mode === 'stamps' ? <StampBook create={create} api={api} library={library} report={report} onEdit={onEdit} visible={visible} active={active} /> :
        report.initializing ? <div className="mi-card mi-none" role="status"><Empty>正在读取本地回顾缓存…</Empty></div> :
        items.length ? <>
          <Story key={mode + seed} items={items} title={title} api={api} onEdit={onEdit} visible={visible} />
          <div className="mi-under">
            <span><ArrowLeft size={14} /><ArrowRight size={14}/> 方向键切换照片</span>
            <MemoryButton items={items} title={title} create={create}/>
            {mode === 'history' && <span>{today.slice(5).replace('-', ' 月 ')} 日</span>}
            {mode === 'random' && <button className="mi-btn" onClick={() => setSeed(n => n + 1)}><Shuffle size={15}/>重新排列</button>}
          </div>
        </> : <div className="mi-card mi-none">
          <Empty icon={mode === 'favorites' ? Heart : CalendarDays}>
            {!library.images.length ? '图库中没有可回顾的照片' : mode === 'favorites' ? '收藏照片后，可以在这里回放。' :
              '往年的今天还没有留下照片。'}
          </Empty>
          {library.images.length > 0 && <button className="mi-btn" onClick={() => setMode('random')}><Shuffle size={15}/> 随机回放</button>}
        </div>}
      </div>
    </div>
  </div>
}
