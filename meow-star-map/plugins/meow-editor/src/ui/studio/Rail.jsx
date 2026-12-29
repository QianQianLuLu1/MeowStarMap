import {useLayoutEffect,useMemo,useRef,useState} from 'react'
import {Lock,LockOpen,Volume2,VolumeX,Eye,EyeOff} from 'lucide-react'
import {Timeline as Ruler} from '@xzdarcy/react-timeline-editor'
import '@xzdarcy/react-timeline-editor/dist/react-timeline-editor.css'
import {Button} from '../controls.jsx'
import {laneNames,trackState} from '../../timeline.js'

const effects={clip:{id:'clip',name:'剪辑片段'}}
function TrackStrip({t,edit,current,open}){
  return <div className="met-names">
    <small>轨道</small>
    {Object.entries(laneNames).map(([id,name])=>{
      const state=trackState(t,id)
      const change=key=>edit({tracks:{...t.tracks,[id]:{...state,[key]:!state[key]}}})
      return <div key={id} data-active={current===id}>
        <Button onClick={()=>open(id)} title={'编辑'+name}>{name}</Button>
        <Button onClick={()=>change('locked')} icon={state.locked?Lock:LockOpen}
          active={state.locked} title={(state.locked?'解锁':'锁定')+name}/>
        {id!=='music'&&<Button onClick={()=>change('hidden')} icon={state.hidden?EyeOff:Eye}
          active={state.hidden} title={(state.hidden?'显示':'隐藏')+name}/>}
        {id!=='subs'&&<Button onClick={()=>change('muted')} icon={state.muted?VolumeX:Volume2}
          active={state.muted} title={(state.muted?'取消静音':'静音')+name}/>}
      </div>
    })}
  </div>
}
export function Rail({layout,time,playing,current,selected,selectItem,seek,zoom,files,moveItem,open,t,edit}){
  const ref=useRef(null),left=useRef(0),box=useRef(null)
  const [available,resize]=useState(800)
  const [revision,refresh]=useState(0)
  useLayoutEffect(()=>{
    const read=()=>{if(box.current?.clientWidth)resize(box.current.clientWidth)}
    const observer=new ResizeObserver(read)
    observer.observe(box.current);read()
    return ()=>observer.disconnect()
  },[])
  const perSecond=Math.max(100,available-42)*1000/layout.duration*2**zoom
  const base=10**Math.floor(Math.log10(80/perSecond))
  const scale=[1,2,5,10].map(n=>n*base).find(s=>s*perSecond>=79.99)||base*10
  const width=scale*perSecond
  const data=useMemo(()=>Object.keys(laneNames).map(lane=>{
    const state=trackState(t,lane)
    const block=(i,at,end,name)=>({
      id:lane+'-'+i,i,lane,effectId:'clip',start:at/1000,end:Math.min(layout.duration,end)/1000,flexible:false,
      movable:!state.locked&&lane!=='music'&&(lane!=='main'||layout.rows.length>1),
      selected:lane===current&&selected===i,fileName:name,hidden:state.hidden
    })
    let actions
    if(lane==='music')actions=t.track?[block(0,0,layout.duration,t.track.name)]:[]
    else if(lane==='subs')actions=t.cues.flatMap((c,i)=>c.start>=layout.duration?[]:[block(i,c.start,c.end,c.text)])
    else actions=(lane==='main'?layout.rows:layout.overlays).filter(r=>r.lane===lane&&r.at<layout.duration)
      .map(r=>block(r.i,r.at,r.until-Math.round(r.cross*1000/30),files[r.clip.source].fileName))
    return {id:lane,actions}
  }),[layout,selected,files,t,current,revision])
  useLayoutEffect(()=>{
    const x=time/1000*perSecond
    ref.current?.setScrollLeft(zoom>0?Math.max(0,x-available/2):0)
  },[perSecond,available])
  useLayoutEffect(()=>{
    const ruler=ref.current
    ruler?.setTime(time/1000)
    const x=time/1000*width/scale
    if(playing&&ruler?.target&&(x<left.current||x>left.current+ruler.target.clientWidth-36))
      ruler.setScrollLeft(Math.max(0,x-30))
  },[time,playing,scale,width])
  const locate=t=>seek(Math.round(t*1000))
  return <div className="met-rail" aria-label="短片时间线">
    <TrackStrip {...{t,edit,current,open}}/>
    <div className="met-scale" ref={box}>
      <Ruler ref={ref} editorData={data} effects={effects} scale={scale} scaleWidth={width} scaleSplitCount={5}
        minScaleCount={Math.max(2,Math.ceil(layout.duration/(1000*scale)))} rowHeight={27} style={{width:'100%',height:'100%'}}
        startLeft={14} autoScroll autoReRender={false} onScroll={e=>{left.current=e.scrollLeft}}
        getScaleRender={s=>Number(s.toFixed(3))+'s'} getActionRender={a=><span className="met-action" data-selected={a.selected}
          data-lane={a.lane} data-muted={a.hidden} title={a.fileName}>{a.i+1} · {a.fileName}</span>}
        onCursorDrag={locate} onClickTimeArea={s=>{locate(s);return false}}
        onClickActionOnly={(_,e)=>{selectItem(e.action.lane,e.action.i);locate(e.time)}}
        onActionMoveEnd={({action,start})=>{
          moveItem(action.lane,action.i,Math.round(start*1000))
          refresh(n=>n+1)
        }}/>
    </div>
  </div>
}
