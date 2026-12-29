import {subtitleDefaults,checkCues,validStyle} from './subtitles.js'
// Project times are milliseconds. Convert all boundaries to integral frame
// positions exactly once for both playback and rendering.
export const maxClips=72
export const themes=[['warm','温馨回忆'],['dream','梦幻相册'],['cinema','电影回放'],['simple','简约画报']]
export const transitions=[['cut','硬切'],['fade','叠化'],['black','淡黑'],['dip','淡入淡出'],['slide','滑入'],['push','平推'],['wipe','擦除'],['zoom','缩放']]
export const maxAudio=128*1024**2
export const audioExtensions=['mp3','wav','m4a','flac']
const initialClip=(source,memory)=>({source,start:0,end:null,duration:3000,transition:memory?'fade':'cut',overlap:500})
export const basePose={x:.5,y:.5,scale:1,rotation:0,opacity:1}
export const defaultOverlay={...basePose,scale:.36,x:.76,y:.25}
export const laneNames={main:'主画面',a:'叠加 1',b:'叠加 2',subs:'字幕',music:'配乐'}
export const trackState=(t,id)=>({locked:false,hidden:false,muted:false,...t.tracks?.[id]})
export function overlayClip(source,at,duration){
  return {...initialClip(source,false),at,duration,end:duration,pose:{...defaultOverlay}}
}
export function placeOverlay(layout,lane,index,time,source){
  let at=Math.round(Math.round(time*.03)*1000/30),limit=layout.duration
  for(const row of layout.overlays){
    if(row.lane!==lane||row.until<=at)continue
    if(row.at-at>=100){limit=Math.min(limit,row.at);break}
    at=row.until
  }
  const duration=Math.min(3000,limit-at,source.duration??Infinity)
  if(duration<100)throw Error('播放头后没有足够的空白时段，请移动播放头或换一条轨道')
  return overlayClip(index,at,duration)
}
export function putKey(c,at,patch){
  const others=(c.keys||[]).filter(k=>k.at!==at)
  if(others.length>=128)throw Error('每个片段最多 128 个关键帧')
  return [...others,{at,...poseAt(c,at),...patch}].sort((a,b)=>a.at-b.at)
}
export const clipCount=t=>t.clips.length+(t.overlays||[]).reduce((sum,a)=>sum+a.length,0)
export function musicGain(t,time,duration){
  if(trackState(t,'music').muted)return 0
  return t.musicVolume/100*(t.musicFadeIn?Math.min(1,time/t.musicFadeIn):1)*
    (t.musicFadeOut?Math.max(0,Math.min(1,(duration-time)/t.musicFadeOut)):1)
}
const props=Object.keys(basePose)
export function poseAt(c,fraction){
  const points=c.keys||[]
  const copy=o=>Object.fromEntries(props.map(k=>[k,o[k]]))
  if(!points.length)return {...(c.pose||basePose)}
  if(fraction<=points[0].at)return copy(points[0])
  for(let i=1;i<points.length;i++)if(fraction<=points[i].at){
    const a=points[i-1],b=points[i],f=(fraction-a.at)/(b.at-a.at)
    return Object.fromEntries(props.map(k=>[k,a[k]+(b[k]-a[k])*f]))
  }
  return copy(points.at(-1))
}
export function createTimeline(ids=[],memory=false){
  return {clips:ids.map((_,i)=>initialClip(i,memory)),track:null,originalVolume:100,musicVolume:35,fps:30,
    overlays:[[],[]],tracks:{},cues:[],subtitleStyle:{...subtitleDefaults},musicFadeIn:0,musicFadeOut:0,
    theme:memory?'warm':null,title:'',date:'',credit:'喵星图',loop:true}
}
export function remapTimeline(timeline,previousIds,ids){
  if(!timeline)return createTimeline(ids)
  const map=new Map(ids.map((id,i)=>[id,i]))
  if(trackState(timeline,'main').locked&&ids.some(id=>!previousIds.includes(id)))throw Error('主画面已锁定，请先解锁再添加素材')
  for(const [n,lane] of [timeline.clips,...(timeline.overlays||[])].entries()){
    const name=['main','a','b'][n]
    if(trackState(timeline,name).locked&&lane.some(c=>!map.has(previousIds[c.source])))throw Error(laneNames[name]+' 已锁定，无法移除所用素材')
  }
  const remap=c=>map.has(previousIds[c.source])?[{...c,source:map.get(previousIds[c.source])}]:[]
  const clips=timeline.clips.flatMap(remap)
  const overlays=(timeline.overlays||[[],[]]).map(lane=>lane.flatMap(remap))
  for(const [i,id] of ids.entries())if(!previousIds.includes(id))clips.push(initialClip(i,!!timeline.theme))
  // A deleted clip can leave its source on the shelf. Removing the final
  // active source must still leave a valid project that the user can edit.
  if(!clips.length&&ids.length)clips.push(initialClip(0,!!timeline.theme))
  if(clipCount({clips,overlays})>maxClips)throw Error('时间线最多 72 个片段，请先移除一些片段')
  return {...timeline,clips,overlays}
}
const number=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max
const keys=(o,allowed)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.includes(k))
export function validTrack(track){
  return !!(keys(track,['key','name','extension','size'])&&typeof track.key==='string'&&/^[a-f0-9]{64}$/.test(track.key)&&
    typeof track.name==='string'&&track.name.length<=180&&!/[\\/]/.test(track.name)&&audioExtensions.includes(track.extension)&&number(track.size,1,maxAudio))
}
const real=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max
function validatePose(p,key=false){
  return keys(p,key?[...props,'at']:props)&&real(p.x,0,1)&&real(p.y,0,1)&&real(p.scale,.05,3)&&
    real(p.opacity,0,1)&&real(p.rotation,-180,180)&&(!key||real(p.at,0,1))
}
export function validateTimeline(t,ids){
  if(t==null)return true
  if(!keys(t,Object.keys(createTimeline()))||!Array.isArray(t.clips)||t.clips.length>maxClips||!!ids.length!==!!t.clips.length||
    t.fps!==30||!number(t.originalVolume,0,100)||!number(t.musicVolume,0,100)||typeof t.loop!=='boolean'||
    t.track!==null&&!validTrack(t.track)||t.theme!==null&&!themes.some(([k])=>k===t.theme)||
    ![t.title,t.credit,t.date].every(s=>typeof s==='string'&&s.length<=100))throw Error('时间线项目数据无效')
  const lanes=t.overlays??[[],[]]
  if(!Array.isArray(lanes)||lanes.length!==2||!lanes.every(Array.isArray)||clipCount(t)>maxClips)throw Error('两条叠加轨与主轨合计最多 72 个片段')
  if(!keys(t.tracks??{},Object.keys(laneNames))||Object.values(t.tracks??{}).some(v=>
    !keys(v,['hidden','locked','muted'])||Object.values(v).some(x=>typeof x!=='boolean')))throw Error('轨道开关无效')
  checkCues(t.cues??[])
  if(!validStyle(t.subtitleStyle??subtitleDefaults)||![t.musicFadeIn??0,t.musicFadeOut??0].every(n=>number(n,0,60000)))throw Error('字幕样式或配乐时长无效')
  for(const [lane,clips] of [t.clips,...lanes].entries())for(const c of clips){
    const fields=[...Object.keys(initialClip(0)),'rate','keys','pose']
    if(lane)fields.push('at')
    if(!keys(c,fields)||lane&&!number(c.at,0,86400000)||!real(c.rate??1,.25,4)||
      c.pose!=null&&!validatePose(c.pose)||c.keys!=null&&(!Array.isArray(c.keys)||c.keys.length>128||
        c.keys.some((point,i)=>!validatePose(point,true)||i>0&&point.at<=c.keys[i-1].at))||!number(c.source,0,ids.length-1)||!number(c.start,0,86400000)||
      !(c.end===null||number(c.end,c.start+1,86400000))||!number(c.duration,100,3600000)||
      !transitions.some(([k])=>k===c.transition)||!number(c.overlap,0,5000))throw Error('片段或转场设置无效')
  }
  return true
}
export function layoutTimeline(t,sources){
  validateTimeline(t,sources)
  const ms=f=>Math.round(f*1000/t.fps)
  const row=(clip,i,lane)=>{
    const source=sources[clip.source],video=source.fileType==='video'
    const end=video?Math.min(clip.end??source.duration,source.duration):clip.duration
    const rate=video?clip.rate??1:1
    const length=video?(end-clip.start)/rate:end
    if(!Number.isFinite(length)||length<=0||length>86400000)throw Error('片段 '+(i+1)+' 时长无效，请重新选择素材')
    return {clip,i,source,video,end,length,rate,lane,track:trackState(t,lane),frames:Math.max(1,Math.round(length*t.fps/1000))}
  }
  const rows=t.clips.map((clip,i)=>row(clip,i,'main'))
  let total=0
  for(const [i,r] of rows.entries()){
    const next=rows[i+1]
    const edge=Math.round(r.clip.overlap*t.fps/1000)
    const tail=next?Math.max(0,Math.min(edge,Math.floor((r.frames-1)/2),Math.floor((next.frames-1)/2))):0
    r.cross=['fade','slide','push','wipe','zoom'].includes(r.clip.transition)?tail:0
    r.transitionIn=rows[i-1]?.clip.transition||'cut'
    r.dip=r.clip.transition==='black'||r.clip.transition==='dip'?tail:0
    r.enter=rows[i-1]?.cross||0
    r.inDip=rows[i-1]?.dip||0
    r.from=total
    r.at=ms(total)
    r.until=ms(total+r.frames)
    total+=r.frames-r.cross
  }
  if(total>86400*30)throw Error('短片总时长超过 24 小时')
  const overlays=[]
  for(const [lane,clips] of (t.overlays||[]).entries()){
    const parts=clips.map((clip,i)=>{
      const r=row(clip,i,lane?'b':'a'),from=Math.round(clip.at*30/1000)
      return {...r,from,at:ms(from),until:ms(from+r.frames),cross:0,enter:0,inDip:0,dip:0}
    }).sort((a,b)=>a.from-b.from)
    for(let j=1;j<parts.length;j++)if(parts[j-1].until>parts[j].at)throw Error('同一叠加轨的片段不能重叠，请调整开始时间')
    overlays.push(...parts)
  }
  return {rows,overlays,frames:total,duration:ms(total)}
}
export function splitClip(row,elapsed){
  const {clip,length}=row
  if(!Number.isSafeInteger(elapsed)||elapsed<100||length-elapsed<100)throw Error('请将播放头移到片段内，切点两侧至少留 0.1 秒')
  const left={...clip,transition:'cut'},right={...clip}
  if(row.video){left.end=clip.start+Math.round(elapsed*row.rate);right.start=left.end}
  else{left.duration=elapsed;right.duration=length-elapsed}
  if(clip.at!=null)right.at=clip.at+elapsed
  if(clip.keys?.length){
    const mid=elapsed/length,cut=poseAt(clip,mid)
    left.keys=[...clip.keys.filter(k=>k.at<mid).map(k=>({...k,at:k.at/mid})),{...cut,at:1}]
    right.keys=[{...cut,at:0},...clip.keys.filter(k=>k.at>mid).map(k=>({...k,at:(k.at-mid)/(1-mid)}))]
    if(Math.max(left.keys.length,right.keys.length)>128)throw Error('分割后关键帧超过上限')
  }
  return [left,right]
}
export function isVisibleAt(m,time){
  return !m.hidden&&time>=(m.start??0)&&time<(m.end??Infinity)
}
export function playLayers(layout,time){
  const at=Math.max(0,Math.min(time,layout.duration-1))
  return [...layout.rows,...layout.overlays].filter(r=>r.at<=at&&r.until>at).map(r=>{
    const f=at*.03-r.from
    const speed=(n,count)=>count?Math.min(1,Math.max(0,n/count)):1
    const darkIn=speed(f,r.inDip),darkOut=speed(r.frames-f,r.dip)
    const enter=speed(f,r.enter),leave=speed(r.frames-f,r.cross)
    const fraction=Math.min(1,Math.max(0,(at-r.at)/r.length))
    const pose=poseAt(r.clip,fraction)
    let opacity=darkIn*darkOut,clipRight=0
    if(r.transitionIn==='slide'||r.transitionIn==='push')pose.x+=1-enter
    else if(r.transitionIn==='wipe')clipRight=1-enter
    else{
      if(r.transitionIn==='zoom')pose.scale*=.55+.45*enter
      opacity*=enter
    }
    if(r.clip.transition==='push')pose.x-=1-leave
    return {...r,pose,clipRight,opacity:r.track.hidden?0:opacity*pose.opacity,
      gain:r.track.muted?0:enter*leave*darkIn*darkOut,position:((at-r.at)*r.rate+r.clip.start)/1000}
  })
}
