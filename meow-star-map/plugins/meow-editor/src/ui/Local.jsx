import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {Brush,Eraser,Eye,EyeOff,Layers,RotateCcw,Sparkles,Trash2,Undo2} from 'lucide-react'
import {geometryParams} from '../preview.js'
import {rasterMask,toSource,toView,referenceSize} from '../mask.js'
import {Button,Choice,Level,Section,SwitchRow} from './controls.jsx'
import {Select} from './motion/index.js'
import {HSL} from './Advanced.jsx'
import {onError} from './fileTools.js'

const names={brush:'画笔',polygon:'多边形',linear:'线性渐变',radial:'径向渐变',subject:'主体',background:'背景'}
const tools=Object.entries(names)
const clamp=x=>Math.min(1,Math.max(0,x))
export function useRegions({api,file,history,tool,setTool,setBusy,busy}){
  const {params:p}=history.now
  const {local=[],erasures=[],page=0}=p
  const [id,choose]=useState(null)
  const [brush,paint]=useState({size:9,remove:false,show:true,modify:false})
  const [pending,mark]=useState([])
  const [before,reveal]=useState(false)
  const [showHsl,expand]=useState(false)
  const [mode,modeTo]=useState('brush')
  const rows=local.filter(r=>r.page===page),done=erasures.filter(e=>e.page===page)
  const layer=rows.find(r=>r.id===id)||rows.at(-1)
  const erasing=tool==='heal'
  const target=erasing?{type:'brush',strokes:pending}:layer
  const live=useRef()
  const key=history.keyId
  useLayoutEffect(()=>{
    live.current={key,page,now:history.now}
    return ()=>{live.current=null}
  },[key,page,history.now])
  useEffect(()=>{mark([]);reveal(false);choose(null);paint(b=>({...b,remove:false,modify:false}))},[key,page])
  useEffect(()=>{if(!erasing)reveal(false)},[erasing])
  const current=()=>live.current?.key===key&&live.current.page===page&&live.current.now===history.now
  function update(patch,key){
    if(layer)history.adjust({local:local.map(r=>r.id===layer.id?{...r,...patch}:r)},key&&layer.id+key)
  }
  function start(type,item){
    choose(item?.id)
    setTool(type)
    reveal(false)
    paint(b=>({...b,remove:false,modify:false,show:true}))
  }
  async function create(type){
    if(local.length>=32)return api.toast('每张图片最多创建 32 个局部调整区域')
    const row={id:crypto.randomUUID(),type,page,strokes:[],feather:0,opacity:100,edits:{},name:names[type]+' '+(local.length+1)}
    if(type==='subject'||type==='background'){
      setBusy(true)
      try{
        const {matte}=await api.subjectAction('segment',file.id,p)
        if(!current())return
        row.type='subject';row.matte={data:matte.data};row.invert=type==='background';row.basis=geometryParams(p)
      }catch(e){onError(api,e);return}finally{setBusy(false)}
    }
    history.adjust({local:[...local,row]})
    start('local',row)
  }
  function stroke(next){
    if(erasing)mark([...pending,next])
    else update({strokes:[...layer.strokes,next]})
  }
  async function heal(retry=false){
    const last=done.at(-1)
    const strokes=retry?last.strokes.map(s=>({...s,size:s.erase?s.size:Math.min(100,s.size*1.16)})):pending
    if(busy||!strokes?.length)return
    const op={page,strokes}
    const next=retry?erasures.map(r=>r===last?op:r):[...erasures,op]
    setBusy(true)
    try{
      await api.subjectAction('repair',file.id,{page,erasures:next})
      if(!current())return
      history.adjust({erasures:next})
      mark([]);reveal(false)
      api.toast('已消除 · 可继续涂抹或查看修复前效果','success')
    }catch(e){onError(api,e)}finally{setBusy(false)}
  }
  return {brush,paint,target,erasing,update,stroke,create,heal,rows,layer,pending,mark,done,showHsl,expand,
    mode,modeTo,before,reveal,start,busy,remove:()=>{history.adjust({local:local.filter(r=>r.id!==layer.id)});setTool(null)}}
}
function BrushTools({area,canSwitch}){
  const {brush,paint}=area
  return <>
    {canSwitch&&<SwitchRow title="用画笔增减范围" value={brush.modify} change={modify=>paint({...brush,modify})}/>}
    {(!canSwitch||brush.modify)&&<>
      <div className="mep-pair">
        <Button icon={Brush} active={!brush.remove} onClick={()=>paint({...brush,remove:false})}>画笔</Button>
        <Button icon={Eraser} active={brush.remove} onClick={()=>paint({...brush,remove:true})}>橡皮擦</Button>
      </div>
      <Level label="画笔直径" value={brush.size} min={1} max={55} unit="%" reset={9} change={size=>paint({...brush,size})}/>
    </>}
    <SwitchRow title="显示蒙版" value={brush.show} change={show=>paint({...brush,show})}/>
  </>
}
export function HealPanel({area,tool,setTool}){
  const {pending,mark,done,busy,reveal,before,start,heal}=area
  return <Section title="AI 消除" action={done.length?<span className="mep-hint">已修复 {done.length} 次</span>:null}>
    <Button className="mep-wide" icon={Eraser} active={tool==='heal'} disabled={busy}
      onClick={()=>tool==='heal'?setTool(null):start('heal')}>{tool==='heal'?'结束涂抹':'涂抹要消除的区域'}</Button>
    {tool==='heal'&&<>
      <p className="mep-hint">稍微覆盖物体边缘，保留周围背景。分次处理距离较远的目标，修复更细致。</p>
      <BrushTools area={area}/>
      <div className="mep-pair">
        <Button icon={Undo2} disabled={!pending.length||busy} onClick={()=>mark(pending.slice(0,-1))}>撤回一笔</Button>
        <Button icon={Trash2} disabled={!pending.length||busy} onClick={()=>mark([])}>清空涂抹</Button>
      </div>
      <Button icon={Sparkles} className="mep-primary" disabled={busy||!pending.length} onClick={()=>heal()}>开始消除</Button>
      {!!done.length&&<>
        <Button icon={Eye} active={before} onClick={()=>reveal(!before)}>{before?'返回修复结果':'查看上次修复前'}</Button>
        <Button icon={RotateCcw} disabled={busy||!!pending.length} onClick={()=>heal(true)}>扩大范围重新生成</Button>
      </>}
    </>}
  </Section>
}
export function LocalPanel({area,tool,setTool,visible}){
  const {rows,layer,update,busy,create,mode,modeTo,start,remove,showHsl,expand}=area
  const drawing=tool==='local'
  const reset=()=>update({edits:{}})
  const change=(k,value,key=k)=>update({edits:{...layer.edits,[k]:value}},key)
  return <Section title="局部调色" action={layer?<Button className="mep-minor" onClick={reset}>重置调色</Button>:null}>
    <div className="mep-row">
      <Select aria-label="新选区类型" value={mode} onChange={e=>modeTo(e.target.value)}>
        {tools.map(([id,text])=><option key={id} value={id}>{text}</option>)}
      </Select>
      <Button icon={Layers} disabled={busy} onClick={()=>create(mode)}>新建选区</Button>
    </div>
    {!layer?<p className="mep-hint">用画笔或渐变调整光线，也可以离线识别主体与背景。</p>:<>
      <div className="mep-row">
        <Select aria-label="局部调整区域" value={layer.id} onChange={e=>start('local',rows.find(r=>r.id===e.target.value))}>
          {rows.map(l=><option key={l.id} value={l.id}>{l.name}{l.hidden?' · 已关闭':''}</option>)}
        </Select>
        <Button title={layer.hidden?'开启局部调整':'暂时关闭局部调整'} icon={layer.hidden?EyeOff:Eye} onClick={()=>update({hidden:!layer.hidden})}/>
        <Button title="删除选区" icon={Trash2} onClick={remove}/>
      </div>
      <Button className="mep-wide" active={drawing} onClick={()=>drawing?setTool(null):start('local',layer)}>{drawing?'完成选区':'编辑选区'}</Button>
      {drawing&&<>
        <BrushTools area={area} canSwitch={layer.type!=='brush'&&layer.type!=='subject'}/>
        <div className="mep-pair">
          <Button active={!!layer.invert} onClick={()=>update({invert:!layer.invert})}>反选</Button>
          <Button disabled={!layer.strokes.length&&!layer.points?.length&&!layer.line} onClick={()=>{
            if(layer.strokes.length)update({strokes:layer.strokes.slice(0,-1)})
            else if(layer.points)update({points:layer.points.slice(0,-2)})
            else update({line:null})
          }}>撤回一笔</Button>
        </div>
      </>}
      <Level label="羽化" value={layer.feather} change={feather=>update({feather},'feather')}/>
      <Level label="强度" unit="%" value={layer.opacity} reset={100} change={opacity=>update({opacity},'opacity')}/>
      {[['exposure','曝光'],['contrast','对比度'],['saturation','饱和度'],['temperature','色温']].map(([k,label],i)=>
        <Level key={k} label={label} min={i?-100:-3} max={i?100:3} step={i?1:.05} value={layer.edits[k]??0} change={n=>change(k,n)}/>)}
      <Choice label="局部 HSL" value={showHsl} visible={visible} options={[[false,'收起分色'],[true,'局部 HSL']]} change={expand}/>
      {showHsl&&<HSL value={layer.edits.hsl} change={(v,key)=>change('hsl',v,key)}/>}
    </>}
  </Section>
}
function paintMask(canvas,layer,p,show){
  const rect=canvas.getBoundingClientRect()
  if(!rect.width||!rect.height)return
  const scale=Math.min(1,880/Math.max(rect.width,rect.height))
  const w=Math.max(1,Math.round(rect.width*scale)),h=Math.max(1,Math.round(rect.height*scale))
  if(canvas.width!==w)canvas.width=w
  if(canvas.height!==h)canvas.height=h
  const g=canvas.getContext('2d')
  g.clearRect(0,0,w,h)
  if(!show)return
  const mask=rasterMask(layer,p,w,h),image=g.createImageData(w,h)
  for(let i=0;i<mask.length;i++){
    if(!mask[i])continue
    image.data[4*i]=255;image.data[4*i+1]=56;image.data[4*i+2]=98;image.data[4*i+3]=mask[i]*.5
  }
  g.putImageData(image,0,0)
  const coords=layer.type==='polygon'?layer.points:layer.line
  if(coords?.length){
    g.lineWidth=1.5;g.strokeStyle='#fff';g.fillStyle='#fff';g.beginPath()
    for(let i=0;i<coords.length;i+=2){
      const [x,y]=toView(p,coords[i],coords[i+1])
      g.lineTo(w*x,h*y);g.fillRect(w*x-3,h*y-3,6,6)
    }
    if(layer.type==='polygon'&&coords.length>=6)g.closePath()
    g.stroke()
  }
}
export function MaskCanvas({p,area,enabled}){
  const canvas=useRef(null),drag=useRef(null),cursor=useRef(null)
  const {brush,target,stroke,update,busy}=area
  const free=target?.type==='brush'||brush.modify||target?.type==='subject'
  useLayoutEffect(()=>{
    if(!target||!canvas.current)return
    const draw=()=>paintMask(canvas.current,target,p,brush.show)
    draw()
    const ro=new ResizeObserver(draw)
    ro.observe(canvas.current)
    return ()=>ro.disconnect()
  },[p,target,brush.show])
  if(!target)return null
  function at(e){
    const r=canvas.current.getBoundingClientRect()
    return toSource(p,clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height))
  }
  function begin(e){
    if(e.shiftKey||busy||!enabled||e.button!==0||!e.isPrimary)return
    e.stopPropagation()
    const points=at(e)
    if(!free&&target.type==='polygon'){update({points:[...(target.points||[]),...points]});return}
    const el=canvas.current
    el.setPointerCapture(e.pointerId)
    const box=el.getBoundingClientRect()
    const size=brush.size*Math.min(box.width,box.height)/referenceSize(p,box.width,box.height)
    drag.current={points,size,erase:brush.remove}
    track(e)
  }
  function track(e,finish=false){
    if(!canvas.current)return
    if(cursor.current&&free){
      const r=canvas.current.getBoundingClientRect()
      Object.assign(cursor.current.style,{left:(e.clientX-r.left)/r.width*100+'%',top:(e.clientY-r.top)/r.height*100+'%',
        width:brush.size*Math.min(canvas.current.offsetWidth,canvas.current.offsetHeight)/100+'px'})
    }
    const d=drag.current
    if(!d)return
    e.stopPropagation()
    const [x,y]=at(e)
    if(free){
      const last=d.points
      if((x!==last.at(-2)||y!==last.at(-1))&&last.length<79998)last.push(x,y)
    }
    const line=[d.points[0],d.points[1],x,y]
    if(finish){
      drag.current=null
      if(free)stroke(d)
      else update({line})
    }else paintMask(canvas.current,free?{...target,strokes:[...target.strokes,d]}:{...target,line},p,true)
  }
  const cancel=()=>{drag.current=null;if(canvas.current)paintMask(canvas.current,target,p,brush.show)}
  return <>
    <canvas ref={canvas} className="me-mask-layer" aria-label={area.erasing?'消除画笔':'局部蒙版'} onPointerDown={begin}
      onPointerMove={track} onPointerUp={e=>track(e,true)} onPointerCancel={cancel}
      onLostPointerCapture={()=>{if(drag.current)cancel()}}/>
    {free&&<i ref={cursor} className="me-brush-outline"/>}
  </>
}
