import {StudioEffects} from '../Effects.jsx'
import {effectCanvas} from './effectCanvas.js'
import {Canvas} from './Surface.jsx'
import {useEffect,useMemo,useRef,useState} from 'react'
import {ArrowLeft,ArrowRight,Play,Pause,Copy,Trash2,RefreshCw} from 'lucide-react'
import {frameDelay,validateAnimation,maxFrames} from '../../animation.js'
import {sequenceFrames} from '../../studio.js'
import {onError} from '../fileTools.js'
import {Row,Choice,Section,Button,SwitchRow,Level} from '../controls.jsx'
import {Pane} from './PhotoVideo.jsx'
import {OutputSettings,ExportButtons,move,NumberBox,Dropdown} from './Tools.jsx'
import {aspect,outputSize,ratios} from './geometry.js'
import {sourceRecipe} from './render.js'
import {Loading,useAsset} from './Surface.jsx'

async function readSequence(api,files,edits,signal,progress){
  const info=[],sources=[]
  for(const [i,f] of files.entries()){
    progress(i,files.length)
    const {params,referenceId}=await sourceRecipe(api,f,edits,signal)
    const meta=await api.frames(f.id,signal)
    info.push(meta);sources.push({id:f.id,params,referenceId})
  }
  return {sources,info,selected:sources.map(s=>s.params?.page||0)}
}
const seconds=ms=>(ms/1000).toFixed(2)+' 秒'
function CurrentFrame({frame,api,data,active,fit,options,time}){
  const source=data?.sources[frame?.source]
  const preview=useAsset(!!source&&active,[source,frame?.page],signal=>api.proof(source.id,
    {...source,params:{...source.params,page:frame.page}},850,signal))
  const picture=useAsset(!!preview.value&&active&&!!options.effects?.length,[preview.value,options,time],async signal=>{
    const source=new Image()
    source.src=preview.value
    await source.decode()
    signal.throwIfAborted()
    const {width,height}=outputSize(options.width/options.height,Math.min(850,Math.max(options.width,options.height)))
    const canvas=document.createElement('canvas')
    canvas.width=width;canvas.height=height
    const ctx=canvas.getContext('2d')
    if(!options.transparent){ctx.fillStyle=options.background;ctx.fillRect(0,0,width,height)}
    const scale=(fit==='cover'?Math.max:Math.min)(width/source.width,height/source.height)
    const w=source.width*scale,h=source.height*scale
    ctx.drawImage(source,(width-w)/2,(height-h)/2,w,h)
    return effectCanvas(canvas,options.effects,time)
  })
  if(options.effects?.length&&preview.value)return picture.value?<Canvas canvas={picture.value}/>:<Loading source={picture}/>
  return preview.value?<img src={preview.value} alt="当前动图帧" style={{objectFit:fit}}/>:<Loading source={preview}/>
}
function Timeline({frames,select,index,change,files,format,speed}){
  const ref=useRef(null),drag=useRef(-1)
  const reorder=(from,to)=>{
    if(from<0||from===to)return
    change(move(frames,from,to));select(to)
  }
  useEffect(()=>{
    const el=ref.current?.children[index]
    if(el)el.scrollIntoView({block:'nearest',inline:'nearest'})
  },[index])
  return <div className="mes-timeline" ref={ref} aria-label="动图时间轴">
    {frames.map((f,i)=><button key={i} aria-pressed={index===i} draggable
      data-tip={(files[f.source]?.fileName||'素材')+' · 原第 '+(f.page+1)+' 帧'}
      aria-label={'选择第 '+(i+1)+' 帧'}
      onDragStart={e=>{drag.current=i;e.dataTransfer.setData('text/plain',String(i))}}
      onDragOver={e=>e.preventDefault()} onDragEnd={()=>{drag.current=-1}}
      onDrop={e=>{e.preventDefault();reorder(drag.current,i);drag.current=-1}}
      onClick={()=>select(i)}>
      <b>{i+1}</b><small>{frameDelay(f.delay,speed,format)} ms</small>
    </button>)}
  </div>
}
function sequenceData(p,data){
  if(!data)return {}
  try{
    const {info,sources,selected}=data
    const frames=p.frames.length?p.frames:sequenceFrames(info,info.length===1&&info[0].pages<=maxFrames,p.delay,selected)
    const first=info[0]
    const params=sources[0].params
    const rotated=Math.abs(params?.rotate||0)%180===90
    const cropped=first.width*(params?.crop?.w||1)/(first.height*(params?.crop?.h||1))
    const ratio=aspect(p.ratio,rotated?1/cropped:cropped)
    const loop=p.keepLoop&&info.length===1?first.loop:p.loop
    const dims=outputSize(ratio,p.edge)
    const options={...dims,effects:p.effects,loop,speed:p.speed,format:p.format,quality:p.quality,fit:p.fit,background:p.background,transparent:p.transparent}
    let warning=''
    try{validateAnimation(options,frames.length)}catch(e){warning=e.message}
    if(frames.some(f=>f.page>=info[f.source]?.pages||!sources[f.source]))warning='帧已超出原图范围，请重新读取帧序'
    if(info.length===1&&first.pages>maxFrames&&!p.frames.length)warning='原片超过 480 帧，请设置起止范围后提取'
    const total=frames.reduce((n,f)=>n+frameDelay(f.delay,p.speed,p.format),0)
    return {sequence:{frames,options,sources},warning,ratio,total}
  }catch(e){return {error:e.message}}
}
export function Animation(props){
  const {project:p,write,api,files,active,setIndex}=props
  const source=useAsset(active&&!!files.length,[files,p.edits],(signal,progress)=>readSequence(api,files,p.edits,signal,progress))
  const [tab,tabTo]=useState('time'),[cursor,set]=useState(0),[play,show]=useState(null),[busy,spin]=useState(false)
  const [start,from]=useState(1),[end,to]=useState(maxFrames)
  const {sequence,ratio,total,warning,error}=useMemo(()=>sequenceData(p,source.value),[p,source.value])
  const frames=sequence?.frames||[],index=Math.max(0,Math.min(frames.length-1,cursor)),frame=frames[index]
  const first=source.value?.info[0],single=source.value?.info.length===1
  useEffect(()=>{if(frame)setIndex(frame.source)},[frame?.source,setIndex])
  useEffect(()=>{from(1);to(maxFrames)},[p.ids[0]])
  useEffect(()=>{if(!active||play&&play.sequence!==sequence)show(null)},[active,sequence,play])
  const playing=!!play&&play.sequence===sequence&&active
  const change=frames=>{write({frames});show(null)}
  const select=i=>{set(i);setIndex(frames[i]?.source||0);show(null)}
  const focusSource=i=>{
    const target=frames.findIndex(f=>f.source===i)
    if(target>=0)select(target)
    else{setIndex(i);show(null);api.toast('这项素材暂无帧，可重新读取帧序')}
  }
  const swap=i=>{change(move(frames,index,i));set(i)}
  const rebuild=expand=>{
    try{
      change(sequenceFrames(source.value.info,expand,p.delay,source.value.selected));set(0)
    }catch(e){onError(api,e)}
  }
  const playNow=async()=>{
    if(playing){show(null);return}
    spin(true)
    try{
      const options={...sequence.options,...outputSize(ratio,Math.min(420,p.edge))}
      const url=await api.playSequence({...sequence,options})
      show({url,sequence})
    }catch(e){onError(api,e)}finally{spin(false)}
  }
  const submit=toLibrary=>api.exportWork({kind:'animation',toLibrary,produce:async(signal,progress)=>{
    const latest=await readSequence(api,files,p.edits,signal,progress)
    if(JSON.stringify(latest)!==JSON.stringify(source.value))throw Error('素材或草稿已变化，请刷新后重试')
    return sequence
  }})
  return <Pane props={{...props,focusSource}}
    stage={!sequence?<Loading source={error?{error}:source}/>:<div className="mes-anime" style={{aspectRatio:ratio,'--mes-ratio':ratio,backgroundColor:p.transparent?undefined:p.background}}>
      {playing?<img src={play.url} alt="动图播放预览"/>:<CurrentFrame options={sequence.options} time={frames.slice(0,index).reduce((n,f)=>n+frameDelay(f.delay,p.speed,p.format),0)} frame={frame} api={api} data={source.value} active={active} fit={p.fit}/>}
    </div>}
    position={sequence&&<>
      <div className="mes-foot">
        <Button title={playing?'停止播放':'播放动图'} icon={playing?Pause:Play} disabled={!!warning||busy} onClick={playNow}>{playing?'停止':'播放'}</Button>
        <span>{index+1} / {frames.length} 帧 · {seconds(total)}</span>
        <span className="mes-flex">{sequence.options.width} × {sequence.options.height}</span>
        <Button title="刷新帧信息" icon={RefreshCw} onClick={source.retry}/>
      </div>
      <Timeline {...{frames,index,select,change,files,format:p.format,speed:p.speed}}/>
    </>}
    side={<><Choice label="动图工具" value={tab} change={tabTo} options={[[ 'time','时间轴'],['options','播放设置'],['fx','特效'],['output','导出']]}/>
      {warning&&<p className="mes-warning" role="status">{warning}</p>}
      {tab==='fx'?<StudioEffects {...props} duration={total}/>:tab==='time'?<>
        <Section title="帧来源">
          <SwitchRow title="使用编辑草稿" value={p.edits} change={edits=>write({edits})}/>
          {!!source.value&&<div className="mep-pair">
            <Button onClick={()=>rebuild(true)}>展开原始帧</Button>
            <Button onClick={()=>rebuild(false)}>每图一帧</Button>
          </div>}
          {single&&first.pages>1&&<>
            <NumberBox title="起始帧" value={Math.min(start,first.pages)} min={1} max={first.pages} change={from}/>
            <NumberBox title="结束帧" value={Math.min(end,first.pages)} min={1} max={first.pages} change={to}/>
            <Button className="mep-wide" disabled={start>Math.min(end,first.pages)||Math.min(end,first.pages)-start>=maxFrames}
              onClick={()=>{
                change(Array.from({length:Math.min(end,first.pages)-start+1},(_,i)=>({source:0,page:start+i-1,delay:first.delay[start+i-1]??p.delay})));set(0)
              }}>提取这段帧序</Button>
          </>}
          <p className="mep-hint">拖动时间轴可重排帧。重新提取会替换当前帧序，可撤销。</p>
        </Section>
        {frame&&<Section title={'第 '+(index+1)+' 帧'} action={<Button title="删除此帧" disabled={frames.length<2} icon={Trash2} onClick={()=>change(frames.filter((_,i)=>i!==index))}/>}>
          <p className="mep-hint">{files[frame.source]?.fileName} · 原第 {frame.page+1} 帧</p>
          <NumberBox key={index} title="本帧时长" value={frame.delay} min={10} max={655350} unit="ms" change={delay=>change(frames.map((f,i)=>i===index?{...f,delay}:f))}/>
          <div className="mep-pair">
            <Button icon={ArrowLeft} disabled={!index} onClick={()=>swap(index-1)}>前移</Button>
            <Button icon={ArrowRight} disabled={index>=frames.length-1} onClick={()=>swap(index+1)}>后移</Button>
          </div>
          <div className="mep-pair">
            <Button icon={Copy} disabled={frames.length>=maxFrames} onClick={()=>{change([...frames.slice(0,index),frame,...frames.slice(index)]);set(index+1)}}>复制帧</Button>
            <Button onClick={()=>change([...frames].reverse())}>倒序</Button>
          </div>
        </Section>}
      </>:tab==='options'?<Section title="播放设置">
        <Level label="播放倍速" min={.1} max={8} step={.1} unit="×" value={p.speed} reset={1} change={speed=>write({speed},'speed')}/>
        {single&&<SwitchRow title="沿用原图循环次数" value={p.keepLoop} change={keepLoop=>write({keepLoop})}/>}
        {(!single||!p.keepLoop)&&<NumberBox title="循环次数" min={0} max={65535} value={p.loop} change={loop=>write({loop})}/>}
        <p className="mep-hint">{sequence?.options.loop?'播放 '+sequence.options.loop+' 次':'0 表示无限循环'}。播放预览按当前设置生成缩小版动图。</p>
        <NumberBox title="统一时长" value={p.delay} min={10} max={655350} unit="ms" change={delay=>write({delay})}/>
        <Button className="mep-wide" disabled={!frames.length} onClick={()=>change(frames.map(f=>({...f,delay:p.delay})))}>应用时长到所有帧</Button>
        <Dropdown title="画布比例" value={p.ratio} items={ratios.map(r=>[r,r==='auto'?'首张比例':r])} change={ratio=>write({ratio})}/>
        <Choice label="动图取景" value={p.fit} options={[[ 'contain','完整显示'],['cover','铺满裁切']]} change={fit=>write({fit})}/>
        <Row title="总时长">{seconds(total||0)}</Row>
      </Section>:<OutputSettings {...props}/>}
    </>}
    save={<ExportButtons api={api} submit={submit} ready={!!sequence&&!warning&&!busy}/>}/>
}
