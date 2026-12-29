import {Diamond,ImagePlus,Plus,Scissors,Trash2} from 'lucide-react'
import {Button,Choice,Level,Section} from '../controls.jsx'
import {onError} from '../fileTools.js'
import {Dropdown,NumberBox} from './Tools.jsx'
import {basePose,defaultOverlay,clipCount,maxClips,placeOverlay,poseAt,putKey,splitClip,trackState} from '../../timeline.js'

export function Locked({t,lane,children}){
  const locked=trackState(t,lane).locked
  return <>
    {locked&&<p className="met-locked" role="status">轨道已锁定，点击时间线左侧的锁图标解锁。</p>}
    <fieldset className="met-tools" disabled={locked}>{children}</fieldset>
  </>
}
export function VideoPoints({row,update,time}){
  const {clip:c,source,end,at,until,rate}=row
  const here=Math.min(end,c.start+Math.round((time-at)*rate))
  return <>
    <NumberBox title="素材入点" unit="ms" value={c.start} min={0} max={Math.max(0,end-1)} change={start=>update({start})}/>
    <NumberBox title="素材出点" unit="ms" value={end} min={c.start+1} max={source.duration} change={end=>update({end})}/>
    <div className="mep-pair">
      <Button disabled={time<at||time>=until||here>=end} onClick={()=>update({start:here})}>设为入点</Button>
      <Button disabled={time<=at||time>until||here<=c.start} onClick={()=>update({end:here})}>设为出点</Button>
    </div>
    <Button onClick={()=>update({start:0,end:null})}>恢复整段</Button>
    <Level label="播放速度" unit="×" min={.25} max={4} step={.05} reset={1} value={rate} change={rate=>update({rate},'rate')}/>
  </>
}
export function TransformPanel({api,row,update,time,seek}){
  const {clip:c,at,length,until}=row,keys=c.keys||[]
  const outside=time<at||time>until
  const raw=time===until?1:Math.max(0,Math.min(1,(time-at)/length))
  const index=keys.findIndex(k=>Math.round(k.at*length)===time-at||time===until&&k.at===1)
  const pos=index<0?raw:keys[index].at
  const pose=poseAt(c,pos),standard=row.lane==='main'?basePose:defaultOverlay
  function store(patch,key,force=false){
    if(keys.length||force){
      try{update({keys:putKey(c,pos,patch)},key&&key+'-'+pos)}catch(e){onError(api,e)}
    }else update({pose:{...pose,...patch}},key)
  }
  const fields=[['x','水平位置',0,100],['y','垂直位置',0,100],['scale','画面缩放',5,300],
    ['rotation','画面旋转',-180,180],['opacity','画面不透明度',0,100]]
  return <Section title="画面与关键帧" action={<Button onClick={()=>update({pose:{...standard},keys:[]})}>复位</Button>}>
    <div className="mep-pair">
      <Button icon={Diamond} disabled={outside||index>=0||keys.length>=128} onClick={()=>store({},null,true)}>添加关键帧</Button>
      <Button icon={Trash2} disabled={index<0} onClick={()=>update({keys:keys.toSpliced(index,1),pose})}>删除关键帧</Button>
    </div>
    {!!keys.length&&<div className="met-keys">{keys.map((point,i)=><Button active={index===i} key={i}
      title={'跳到关键帧 '+(i+1)} onClick={()=>seek(Math.min(until,at+Math.round(point.at*length)))}>
      {(point.at*length/1000).toFixed(2)}s</Button>)}</div>}
    <p className="mep-hint">{outside?'点击时间线上的当前片段以定位播放头。':keys.length?'移动播放头后调节参数可生成关键帧，两帧间平滑变化。':'默认调整整段。先在起点添加关键帧，再移动播放头调整参数。'}</p>
    {fields.map(([k,label,min,max])=>{
      const mul=k==='rotation'?1:100
      return <Level key={k} label={label} min={min} max={max} value={Math.round(pose[k]*mul)}
        reset={Math.round(standard[k]*mul)} unit={mul===1?'°':'%'} disabled={outside&&!!keys.length}
        change={v=>store({[k]:v/mul},k)}/>
    })}
  </Section>
}
export function OverlayPanel({api,t,lane,setLane,edit,layout,time,seek,files,sources,index,setIndex,selected,choose,pickOverlay}){
  const side=lane==='a'?0:1,clips=t.overlays[side]
  const i=Math.max(0,Math.min(selected,clips.length-1))
  const row=layout.overlays?.find(r=>r.lane===lane&&r.i===i)
  const full=clipCount(t)>=maxClips
  const commit=(list,key)=>edit({overlays:t.overlays.with(side,list)},key&&lane+'-'+key+'-'+i)
  const update=(patch,key)=>commit(clips.with(i,{...clips[i],...patch}),key)
  function replace(n,remove,parts,focus){
    const next=clips.toSpliced(n,remove,...parts)
    if(commit(next)&&next.length)choose(lane,focus,next[focus].at,next[focus].source)
  }
  function add(){
    try{
      const clip=placeOverlay(layout,lane,index,time,sources[index])
      replace(clips.length,0,[clip],clips.length)
    }catch(e){onError(api,e)}
  }
  function split(){
    try{replace(i,1,splitClip(row,time-row.at),i+1)}catch(e){onError(api,e)}
  }
  return <>
    <div className="met-lane"><Choice label="叠加轨道" options={[[ 'a','叠加 1'],['b','叠加 2']]} value={lane} change={setLane}/></div>
    <Locked {...{t,lane}}>
      <Section title={'叠加 '+(side+1)+' · '+clips.length+' 段'}>
        {!!files.length&&<Dropdown title="叠加素材" items={files.map((f,i)=>[i,f.fileName])} value={index} change={v=>setIndex(+v)}/>}
        <Button icon={Plus} disabled={!layout.duration||full} onClick={add}>添加到叠加轨</Button>
        <Button icon={ImagePlus} disabled={!layout.duration||full} onClick={()=>pickOverlay(source=>placeOverlay(layout,lane,0,time,source))}>从图库直接叠加</Button>
        <p className="mep-hint">从图库直接叠加可保留主轨。新片段从播放头后的空白处开始，默认最长 3 秒。叠加 2 位于最上方。</p>
        {row&&<>
          <Dropdown title="叠加片段" items={clips.map((c,n)=>[n,(n+1)+' · '+files[c.source].fileName])} value={i}
            change={n=>choose(lane,+n,clips[n].at,clips[n].source)}/>
          <NumberBox title="叠加起点" unit="ms" min={0} max={Math.max(0,layout.duration-1)} value={row.clip.at} change={at=>update({at})}/>
          {row.video?<VideoPoints {...{row,time,update}}/>:<NumberBox title="叠加时长" unit="ms" min={100} max={3600000}
            value={row.length} change={duration=>update({duration,end:duration})}/>}
          <div className="mep-pair">
            <Button icon={Scissors} disabled={full} onClick={split}>分割叠加</Button>
            <Button icon={Trash2} onClick={()=>replace(i,1,[],Math.max(0,i-1))}>删除叠加</Button>
          </div>
          {row.until>layout.duration&&<p role="alert" className="mep-hint">超出主轨的部分不会出现在成片中。</p>}
        </>}
      </Section>
      {row&&<TransformPanel {...{api,row,update,time,seek}}/>}
    </Locked>
  </>
}
