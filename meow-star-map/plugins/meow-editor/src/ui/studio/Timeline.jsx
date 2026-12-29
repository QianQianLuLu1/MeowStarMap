import {useEffect,useMemo,useRef,useState} from 'react'
import {Play,Pause,ZoomIn,ZoomOut} from 'lucide-react'
import {Rail} from './Rail.jsx'
import {OverlayPanel,Locked} from './TrackPanels.jsx'
import {SubtitlePanel} from './Subtitles.jsx'
import {paintCaption} from './caption.js'
import {cueAt} from '../../subtitles.js'
import {StudioEffects} from '../Effects.jsx'
import {effectActive} from '../../effects.js'
import {MovieEffects} from './MovieEffects.jsx'
import {Button,Choice,CheckRow,SwitchRow,Section} from '../controls.jsx'
import {addOverlaySource} from '../../studio.js'
import {createTimeline,isVisibleAt,layoutTimeline,playLayers,trackState,musicGain,clipCount,maxClips} from '../../timeline.js'
import {Surface,Loading,useAsset} from './Surface.jsx'
import {LayersPanel,ExportButtons,move} from './Tools.jsx'
import {Pane} from './PhotoVideo.jsx'
import {ClipPanel,MusicPanel,ThemePanel,TimedMark,VideoOutput} from './MoviePanels.jsx'
import {movieSources,movieSize,moviePhase,movieOverlay,movieOutput} from './movie.js'
import './timeline.css'

const tabs=[['edit','剪辑'],['overlay','叠加'],['subs','字幕'],['music','配乐'],['card','模板'],['marks','水印'],['fx','特效'],['output','导出']]
const clock=ms=>Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+'.'+String(Math.floor(ms/100)%10)
function usePlayback(ref,position,playing,volume,rate){
  useEffect(()=>{
    const el=ref.current
    if(!el)return
    const update=()=>{
      const pos=position
      el.playbackRate=rate
      if(Math.abs(el.currentTime-pos)>(playing?.18:.01))el.currentTime=pos
      el.muted=volume<=0
      el.volume=volume
      if(playing&&el.paused&&!el.ended)el.play().catch(()=>{})
      if(!playing&&!el.paused)el.pause()
    }
    if(el.readyState)update()
    else el.addEventListener('loadedmetadata',update,{once:true})
    return ()=>el.removeEventListener('loadedmetadata',update)
  },[position,playing,volume,rate])
  useEffect(()=>{
    const el=ref.current
    return ()=>el?.pause()
  },[])
}
function layerStyle({pose,opacity,clipRight,lane},fit){
  return {objectFit:lane==='main'?fit:'contain',opacity,
    transform:'translate('+(pose.x-.5)*100+'%,'+(pose.y-.5)*100+'%) rotate('+pose.rotation+'deg) scale('+pose.scale+')',
    clipPath:clipRight?'inset(0 '+clipRight*100+'% 0 0)':undefined}
}
function VideoFrame({layer,playing,fit,volume}){
  const ref=useRef(null)
  usePlayback(ref,layer.position,playing,volume*layer.gain,layer.rate)
  return <video className="met-frame" ref={ref} src={layer.source.src} playsInline preload="auto"
    style={layerStyle(layer,fit)}/>
}
function AudioTrack({blob,playing,time,t,duration,fail}){
  // The desktop host permits library videos only in <audio>/<video>. Decode
  // the user-selected local bytes directly for preview without object URLs.
  const [loaded,ready]=useState(null),source=useRef(null)
  useEffect(()=>{
    let live=true
    const ctx=new AudioContext({sampleRate:24000})
    const gain=ctx.createGain()
    gain.connect(ctx.destination)
    blob.arrayBuffer().then(data=>ctx.decodeAudioData(data)).then(buffer=>{
      if(live)ready({ctx,gain,buffer,blob})
    }).catch(()=>{if(live)fail()})
    return ()=>{
      live=false
      source.current?.node.stop()
      source.current=null
      void ctx.close()
    }
  },[blob])
  useEffect(()=>{
    if(!loaded||loaded.blob!==blob)return
    const {ctx,buffer,gain}=loaded
    gain.gain.value=musicGain(t,time,duration)
    const pos=time/1000,old=source.current
    if(playing&&old&&old.node.loop===t.loop&&Math.abs(ctx.currentTime-old.began-pos)<.2)return
    old?.node.stop()
    source.current=null
    if(!playing||!buffer.duration||!t.loop&&pos>=buffer.duration)return
    if(ctx.state==='suspended')void ctx.resume().catch(fail)
    const node=ctx.createBufferSource()
    node.buffer=buffer
    node.loop=t.loop
    node.connect(gain)
    node.start(0,pos%buffer.duration)
    source.current={node,began:ctx.currentTime-pos}
  },[loaded,playing,time,t,duration,blob])
  return <span hidden data-preview-audio={loaded?.blob===blob?playing?'playing':'ready':'loading'}/>
}
function MoviePreview({props,p,t,layout,time,playing,size,tab,tabTo}){
  const visible=p.marks.map(m=>isVisibleAt(m,time)?'1':'0').join('')
  const marks=useMemo(()=>p.marks.map((m,i)=>visible[i]==='1'?m:{...m,hidden:true}),[p.marks,visible])
  const phase=moviePhase(t,layout.duration,time)
  const cue=trackState(t,'subs').hidden?null:cueAt(t.cues,time)
  const canvas=useMemo(()=>paintCaption(movieOverlay(p,t,props.files,size,phase),cue,t.subtitleStyle),
    [size.width,size.height,p.videoStyle,phase,t.theme,t.title,t.credit,t.date,props.files,cue,t.subtitleStyle])
  const layers=playLayers(layout,time)
  const active=layers[0]
  const white=active&&(time<active.at+active.inDip*1000/30?layout.rows[active.i-1]?.clip.transition==='dip':
    active.dip&&active.clip.transition==='dip'&&time>active.until-active.dip*1000/30)
  return <Surface {...props} project={{...p,marks}} canvas={canvas} label="视频水印预览" mark={tab==='marks'?props.mark:-1}
    selectMark={index=>{props.selectMark(index);tabTo('marks')}}>
    <div className="met-frame" style={{background:white?'white':'black'}}/>
    {layers.map(layer=>layer.video?<VideoFrame key={layer.lane+layer.i+layer.source.src} layer={layer} playing={playing} fit={size.fit}
      volume={p.video.audio?t.originalVolume/100:0}/>:<img key={layer.lane+layer.i} alt="" src={layer.source.src}
        className="met-frame" style={layerStyle(layer,size.fit)}/>)}
    {p.effects?.some(f=>effectActive(f,time))&&<MovieEffects {...{layers,size,effects:p.effects,time,white}}/>}
  </Surface>
}
export function Timeline(props){
  const {api,files,project:p,write,active,visible,setIndex,mark,changeMark}=props
  const [tab,tabTo]=useState(p.timeline&&!p.timeline.theme?'edit':'card')
  const [playing,play]=useState(false),[loop,repeat]=useState(false),[pos,setPosition]=useState(0)
  const [selection,select]=useState(0),[zoom,setZoom]=useState(0)
  const [lane,setLane]=useState('a'),[part,setPart]=useState(0),[subtitle,setSubtitle]=useState(0)
  const t=useMemo(()=>({...createTimeline(p.ids),...p.timeline}),[p.timeline,p.ids])
  const source=useAsset(active&&!!files.length,[files,p.edits],(signal,progress)=>movieSources(api,files,p.edits,signal,progress))
  const music=useAsset(active&&!!t.track,[t.track?.key],signal=>api.openMusic(t.track,signal))
  const layout=useMemo(()=>{
    if(source.value)try{return layoutTimeline(t,source.value)}catch(e){return {rows:[],duration:0,error:e.message}}
    return {rows:[],duration:0}
  },[source.value,t])
  const {duration,rows}=layout,ready=!!rows.length
  const time=Math.min(duration,pos),selected=Math.min(selection,Math.max(0,rows.length-1))
  const size=movieSize(p,rows[0]?.source)
  const edit=(changes,key)=>{
    const next={...t,...changes}
    try{if(source.value)layoutTimeline(next,source.value)}
    catch(e){api.toast(e.message,'error');return false}
    play(false);write({timeline:next},key&&'timeline-'+key)
    return true
  }
  const seek=value=>{play(false);setPosition(Math.min(duration,Math.max(0,value)))}
  const choose=(i,clips)=>{
    const next=clips?layoutTimeline({...t,clips},source.value).rows:rows
    if(!next[i])return
    play(false);select(i);setPosition(next[i].at);setIndex(next[i].clip.source)
  }
  const chooseOverlay=(track,i,at,source)=>{
    tabTo('overlay');setLane(track);setPart(i)
    if(at!=null)seek(at)
    if(source!=null)setIndex(source)
  }
  const pickOverlay=make=>props.pickOverlay(id=>{
    const clip=make(source.value[p.ids.indexOf(id)]||{})
    const next=addOverlaySource({...p,timeline:t},lane,id,clip)
    play(false);write(next)
    chooseOverlay(lane,t.overlays[lane==='a'?0:1].length,clip.at,next.ids.indexOf(id))
  })
  const chooseCue=(i,at)=>{tabTo('subs');setSubtitle(i);if(at!=null)seek(at)}
  const open=id=>{
    if(id==='a'||id==='b'){tabTo('overlay');setLane(id);setPart(0)}
    else tabTo(id==='main'?'edit':id)
  }
  const selectItem=(track,i)=>{
    if(track==='main'){tabTo('edit');choose(i)}
    else if(track==='subs')chooseCue(i)
    else if(track==='music')tabTo('music')
    else chooseOverlay(track,i,undefined,t.overlays[track==='a'?0:1][i].source)
  }
  const focusSource=i=>{
    if(tab==='overlay'){setIndex(i);return}
    const match=rows.findIndex(r=>r.clip.source===i)
    if(match>=0)choose(match)
    else if(ready&&!trackState(t,'main').locked&&clipCount(t)<maxClips){
      const clips=[...t.clips,{...createTimeline([0]).clips[0],source:i}]
      if(edit({clips}))choose(clips.length-1,clips)
    }else setIndex(i)
  }
  const moveItem=(track,i,ms)=>{
    if(trackState(t,track).locked||track==='music')return
    const at=Math.min(duration-1,Math.max(0,ms))
    if(track==='main'){
      let to=0
      for(const r of rows)if(r.at<=at+1)to=r.i
      const clips=move(t.clips,i,to)
      if(i!==to&&edit({clips})){tabTo('edit');choose(to,clips)}
    }else if(track==='subs'){
      const c=t.cues[i],end=at+c.end-c.start
      const cues=t.cues.with(i,{...c,start:at,end}).sort((a,b)=>a.start-b.start)
      if(edit({cues}))chooseCue(cues.findIndex(c=>c.start===at),at)
    }else{
      const n=track==='a'?0:1,clips=t.overlays[n],clip=clips[i]
      if(edit({overlays:t.overlays.with(n,clips.with(i,{...clip,at}))}))chooseOverlay(track,i,at,clip.source)
    }
  }
  const current=tab==='overlay'?lane:tab==='music'||tab==='subs'?tab:'main'
  const item=tab==='overlay'?Math.max(0,Math.min(part,t.overlays[lane==='a'?0:1].length-1)):
    tab==='subs'?Math.max(0,Math.min(subtitle,t.cues.length-1)):tab==='music'?0:selected
  useEffect(()=>{
    if(!visible||!active||!ready)play(false)
  },[visible,active,ready])
  useEffect(()=>{
    if(!playing||!duration)return
    let id,previous=performance.now(),elapsed=time>=duration?0:time
    const tick=now=>{
      elapsed+=now-previous;previous=now
      if(elapsed>=duration&&!loop){play(false);setPosition(duration);return}
      elapsed%=duration
      setPosition(Math.floor(elapsed))
      id=requestAnimationFrame(tick)
    }
    id=requestAnimationFrame(tick)
    return ()=>cancelAnimationFrame(id)
  },[playing,duration,loop])
  const submit=toLibrary=>{
    play(false)
    return api.exportMovie({toLibrary,produce:(signal,progress)=>movieOutput(api,p,t,files,source.value,layout,size,signal,progress)})
  }
  return <Pane props={{...props,focusSource}} stage={ready?<>
    <MoviePreview {...{props,p,t,layout,time,playing,size,tab,tabTo}}/>
    {!!music.value&&<AudioTrack blob={music.value} {...{playing,time,t,duration}} fail={()=>api.toast('当前客户端无法试听，请检查配乐格式','error')}/>}
    {music.error&&<div className="mes-alert" role="alert">{music.error}</div>}
  </>:<Loading source={layout.error?{error:layout.error,retry:source.retry}:source}/>}
    position={ready&&<>
      <div className="mes-foot met-controls">
        <Button icon={playing?Pause:Play} title={playing?'暂停视频':'播放视频'} onClick={()=>play(!playing)}/>
        <span>{clock(time)} / {clock(duration)}</span>
        <input type="range" min={0} max={duration} step={1} className="mes-flex" aria-label="视频进度" value={time}
          onChange={e=>seek(+e.target.value)}/>
        <CheckRow title="循环预览" value={loop} change={repeat}/>
        <Button icon={ZoomOut} title="缩小时间线" disabled={zoom<=-2} onClick={()=>setZoom(zoom-1)}/>
        <Button icon={ZoomIn} title="放大时间线" disabled={zoom>=6} onClick={()=>setZoom(zoom+1)}/>
      </div>
      <Rail {...{layout,time,playing,current,selected:item,seek,zoom,files,moveItem,selectItem,open,t,edit}}/>
    </>}
    side={<><Choice label="视频工具" options={tabs} value={tab} change={tabTo}/>
      {source.error&&files.some(f=>f.fileType==='image')&&<Section title="照片来源">
        <SwitchRow title="使用编辑草稿" value={p.edits} change={edits=>write({edits})}/>
      </Section>}
      {tab==='edit'?<Locked t={t} lane="main"><ClipPanel {...{api,row:rows[selected],t,edit,time,seek,choose,p,write,files,layout,reset:source.retry}}/></Locked>:
        tab==='overlay'?<OverlayPanel {...{api,t,lane,edit,layout,time,seek,files,setIndex,index:props.index,selected:part,sources:source.value,
          choose:chooseOverlay,setLane:open,pickOverlay}}/>:
        tab==='subs'?<Locked t={t} lane="subs"><SubtitlePanel {...{api,t,edit,time,duration,index:subtitle,choose:chooseCue,name:p.name}}/></Locked>:
        tab==='fx'?<StudioEffects {...props} duration={duration}/>:
        tab==='card'?<ThemePanel {...{p,t,edit,write}}/>:
        tab==='music'?<MusicPanel {...{api,p,t,edit,write,music}}/>:
        tab==='marks'?<><TimedMark {...{m:p.marks[mark],mark,changeMark,duration,time}}/><LayersPanel {...props}/></>:
        <VideoOutput {...{p,write,size}}/>}
    </>} save={<ExportButtons api={api} ready={ready&&(!t.track||!t.musicVolume||trackState(t,'music').muted||!!music.value)} submit={submit}/>}/>
}
