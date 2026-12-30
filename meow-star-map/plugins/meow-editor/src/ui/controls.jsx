import {useRef,useState} from 'react'
import {Switch,NavIndicator,useMotionTokens,useContentTransition} from './motion/index.js'
const bounds=(v,lo=0,hi=1)=>Math.min(hi,Math.max(lo,v))
const percent=n=>(n*100).toFixed(3)+'%'
function Button({ icon: Icon, title, children, active, className = '', ...props }) {
  return <button type="button" data-tip={title} aria-label={title} aria-pressed={active}
    className={'mep-btn ' + className} {...props}>{Icon && <Icon size={16} strokeWidth={1.8} aria-hidden/>}{children}</button>
}
function Row({ title, children }) {
  return <div className="mep-row"><span>{title}</span>{children}</div>
}
function Section({ title, action, children }) {
  return <section className="mep-section"><div className="mep-heading"><h4>{title}</h4>{action}</div>{children}</section>
}
// Mount dependent controls in their final layout. Disable a closing set by
// unmounting it immediately so focus and hit testing follow the current option.
function Details({ children, visible, revision = true, group = 'controls' }) {
  const ref = useRef(null)
  useContentTransition(ref, revision, {
    group, visible, initial: true, decorative: true, axis: 'none', opacity: .54, ms: useMotionTokens().ms.quick
  })
  return <div className="mep-details" ref={ref}>{children}</div>
}
function Choice({ label, value, options, change, visible }) {
  const container = useRef(null)
  function keys(e) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    const buttons = Array.from(e.currentTarget.querySelectorAll('button:not(:disabled)'))
    if (!buttons.length) return
    e.preventDefault()
    e.stopPropagation()
    const current = buttons.indexOf(document.activeElement)
    let next = current
    if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = buttons.length - 1
    else next = (Math.max(0, current) + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length
    buttons[next].focus({ preventScroll: true })
    buttons[next].click()
  }
  return <div role="group" ref={container} aria-label={label} className="mep-choice" onKeyDown={keys}>
    <NavIndicator containerRef={container} activeKey={String(value)} group="controls" visible={visible} className="mep-choice-indicator"/>
    {options.map(([id, name]) =>
      <Button key={id} data-nav-key={String(id)} data-me-no-press="" active={id === value} onClick={() => change(id)}>{name}</Button>)}
  </div>
}
function Level({ label, value, change, min = 0, max = 100, step = 1, unit = '', reset = 0, disabled, tint }) {
  const output = useRef(null)
  const [resets, changed] = useState(0)
  useContentTransition(output, resets, { group:'controls', visible:!disabled, decorative:true,
    axis:'none', opacity:.5, ms:useMotionTokens().ms.quick })
  const v = (value - min) / (max - min)
  const origin = bounds(-min / (max - min))
  const style = {
    '--mep-begin': percent(Math.min(origin, v)), '--mep-end': percent(Math.max(origin, v)),
    '--mep-track': tint
  }
  return <label className="mep-level" data-disabled={!!disabled} style={style}>
    <span>{label}</span><output ref={output}>{value > 0 && min < 0 ? '+' : ''}{value}{unit}</output>
    <input type="range" min={min} max={max} step={step} value={value} disabled={disabled}
      aria-label={label} data-tip={'双击重置为 ' + reset + unit} onDoubleClick={() => {
        if (!disabled && value !== reset) { change(reset); changed(n => n + 1) }
      }}
      onChange={e => change(+e.target.value)}/>
  </label>
}
function CheckRow({ title, value, change, disabled }) {
  return <label className="mep-check"><input type="checkbox" checked={value} disabled={disabled}
    onChange={e => change(e.target.checked)}/><span>{title}</span></label>
}
function SwitchRow({ title, value, change, disabled }) {
  return <label className="mep-check mep-switch"><span>{title}</span>
    <Switch size="sm" label={title} checked={!!value} onChange={change} disabled={disabled}/></label>
}
function ColorRow({ title, value, change }) {
  return <label className="mep-row">{title}<span className="mep-color">{value.toUpperCase()}
    <input type="color" aria-label={title} value={value} onChange={e => change(e.target.value)}/></span></label>
}


export {Button,Row,Section,Details,Choice,Level,CheckRow,SwitchRow,ColorRow}
