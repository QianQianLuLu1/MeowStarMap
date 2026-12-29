import {useMemo,useRef,useState} from 'react'
import {Pipette,RotateCcw,Trash2} from 'lucide-react'
import {bands,channels} from '../recipe.js'
import {curveValues,nearestBand} from '../tone.js'
import {Button,Level,Section,Choice} from './controls.jsx'
import {Select} from './motion/index.js'

const labels=['红','橙','黄','绿','青','蓝','紫','洋红']
const colors=['#ef5350','#f59135','#e2c338','#49ae74','#42b6bd','#4f79dd','#9854de','#d95196']
const titles=['色相','饱和度','明度']
const clamp=(x,lo=0,hi=255)=>Math.max(lo,Math.min(hi,x))
export function HSL({value={},change,tool,setTool,pick}){
  const [choice,select]=useState({id:bands[0],pick})
  const id=pick&&pick!==choice.pick?nearestBand(pick.color)||choice.id:choice.id
  const index=bands.indexOf(id),v=value[id]||[0,0,0]
  const set=(i,n)=>{
    const next=v.slice()
    next[i]=n
    const h={...value,[id]:next}
    if(!next.some(Boolean))delete h[id]
    change(h,id+'-'+i)
  }
  return <>
    <div className="mep-row">
      <strong>{labels[index]}色</strong>
      {setTool&&<Button title="点击照片选择色域" active={tool==='hue'} icon={Pipette} onClick={()=>setTool(tool==='hue'?null:'hue')}>定向取色</Button>}
      <Button title="重置当前色域" icon={RotateCcw} onClick={()=>{const next={...value};delete next[id];change(next)}}/>
    </div>
    <div className="me-band-picks">
      {bands.map((key,i)=><button key={key} type="button" style={{'--band':colors[i]}} aria-pressed={id===key}
        aria-label={labels[i]+'色域'} data-tip={labels[i]+'色'} data-edited={!!value[key]?.some(Boolean)} onClick={()=>select({id:key,pick})}/>)}
    </div>
    {titles.map((name,i)=><Level key={name} label={name} min={i?-100:-180} max={i?100:180} unit={i?'%':'°'} value={v[i]}
      change={n=>set(i,n)} tint={'linear-gradient(90deg,var(--me-line),'+colors[index]+')'}/>)}
  </>
}
const identity=[[0,0],[255,255]]
const curvePresets={原始:identity,提亮:[[0,0],[110,147],[255,255]],压暗:[[0,0],[148,108],[255,255]],
  'S 曲线':[[0,0],[64,45],[192,211],[255,255]],褪色:[[0,30],[128,133],[255,234]]}
const lineColors={rgb:'var(--me-text)',r:'#ec6861',g:'#4bb072',b:'#5881f4'}
function Graph({points,channel,change}){
  const drag=useRef(null)
  const line=useMemo(()=>Array.from(curveValues(points),(y,x)=>x+','+(255-y)).join(' '),[points])
  const [idx,pick]=useState(0)
  const current=points[idx]?idx:0
  function coord(e){
    const box=e.currentTarget.getBoundingClientRect()
    return [clamp(Math.round((e.clientX-box.left)*255/box.width)),clamp(255-Math.round((e.clientY-box.top)*255/box.height))]
  }
  function move(i,x,y,base=points){
    if(!base[i])return
    const next=base.slice()
    const xx=i===0?0:i===base.length-1?255:clamp(x,base[i-1][0]+1,base[i+1][0]-1)
    next[i]=[xx,clamp(y)]
    change(next,'curve-'+channel+'-'+i)
    if(drag.current)drag.current.points=next
  }
  function begin(e){
    if(e.button!==0||!e.isPrimary)return
    const [x,y]=coord(e)
    let i=points.findIndex(pt=>Math.abs(x-pt[0])<=6)
    let list=points
    if(i<0){
      if(points.length>=32)return
      i=points.findIndex(pt=>pt[0]>x)
      list=points.toSpliced(i,0,[x,y]);change(list,'curve-'+channel+'-'+i)
    }
    pick(i)
    drag.current={i,points:list}
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function remove(index){
    if(index<=0||index>=points.length-1)return
    change(points.toSpliced(index,1));pick(0)
  }
  const [x,y]=points[current]
  return <>
    <svg className="me-tone-graph" viewBox="0 0 255 255" role="group" aria-label="曲线编辑区"
      style={{'--curve':lineColors[channel]}} onPointerDown={begin}
      onPointerMove={e=>{const d=drag.current;if(d)move(d.i,...coord(e),d.points)}}
      onPointerUp={()=>{drag.current=null}} onLostPointerCapture={()=>{drag.current=null}}>
      <path d="M0 255L255 0" stroke="var(--me-line)" strokeDasharray="5 5"/>
      <polyline points={line} fill="none" stroke="var(--curve)" strokeWidth="2.2"/>
      {points.map(([px,py],i)=><circle key={i} cx={px} cy={255-py} r={i===current?6:4.5} fill={i===current?'var(--curve)':'var(--me-bg)'}
        stroke="var(--curve)" strokeWidth="2" role="button" aria-label={'曲线点 '+(i+1)} tabIndex={0}
        onFocus={()=>pick(i)} onContextMenu={e=>{e.preventDefault();remove(i)}}
        onKeyDown={e=>{
          if(e.key==='Delete')remove(i)
          if(!e.key.startsWith('Arrow'))return
          e.stopPropagation();e.preventDefault()
          move(i,px+(e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0),py+(e.key==='ArrowUp'?1:e.key==='ArrowDown'?-1:0))
        }}/>)}
    </svg>
    <div className="mep-row me-curve-numbers">
      <label>输入 <input aria-label="曲线输入" type="number" min="0" max="255" disabled={!current||current===points.length-1}
        value={x} onChange={e=>move(current,Math.round(+e.target.value),y)}/></label>
      <label>输出 <input aria-label="曲线输出" type="number" min="0" max="255" value={y} onChange={e=>move(current,x,Math.round(+e.target.value))}/></label>
      <Button title="删除控制点" icon={Trash2} disabled={!current||current===points.length-1} onClick={()=>remove(current)}/>
    </div>
  </>
}
export function Advanced({p,adjust,visible,tool,setTool,pick}){
  const [channel,choose]=useState('rgb')
  const points=p.curves?.[channel]||identity
  function change(list,key){
    const curves={...p.curves,[channel]:list}
    if(JSON.stringify(list)===JSON.stringify(identity))delete curves[channel]
    adjust({curves},key)
  }
  return <>
    <Section title="HSL 分色" action={<Button className="mep-minor" onClick={()=>adjust({hsl:{}})}>全部复位</Button>}>
      <HSL value={p.hsl} change={(hsl,key)=>adjust({hsl},key)} {...{tool,setTool,pick}}/>
    </Section>
    <Section title="色调曲线" action={<Button className="mep-minor" onClick={()=>adjust({curves:{}})}>全部复位</Button>}>
      <Choice label="曲线通道" visible={visible} options={channels.map((k,i)=>[k,['RGB','红','绿','蓝'][i]])} value={channel} change={choose}/>
      <Select aria-label="曲线预设" value={Object.keys(curvePresets).find(k=>JSON.stringify(curvePresets[k])===JSON.stringify(points))||''}
        onChange={e=>{if(e.target.value)change(curvePresets[e.target.value])}}>
        <option value="" disabled>自定义曲线</option>
        {Object.keys(curvePresets).map(k=><option key={k}>{k}</option>)}
      </Select>
      <Graph key={channel} channel={channel} points={points} change={change}/>
      <p className="mep-hint">点击添加控制点，拖动调整，右键删除。方向键可微调选中点。</p>
    </Section>
  </>
}
