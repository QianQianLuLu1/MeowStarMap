import {checkMedia,encodeCanvas,loadMarks,sourceRecipe,stamp,videoLayer} from './render.js'
import {isVisibleAt,themes,trackState} from '../../timeline.js'
import {cueAt} from '../../subtitles.js'
import {paintCaption} from './caption.js'

function videoInfo(src,signal){
  return new Promise((resolve,reject)=>{
    const media=document.createElement('video')
    const abort=()=>finish(new DOMException('已取消','AbortError'))
    const timer=setTimeout(()=>finish(Error('视频读取超时，请重试')),25000)
    function finish(error){
      clearTimeout(timer)
      signal.removeEventListener('abort',abort)
      const duration=Math.round(media.duration*1000)
      if(error)reject(error)
      else if(!Number.isFinite(duration)||duration<1||!media.videoWidth)reject(Error('无法读取视频时长'))
      else resolve({src,duration,width:media.videoWidth,height:media.videoHeight,fileType:'video'})
      media.onloadedmetadata=media.onerror=null
      media.removeAttribute('src')
      media.load()
    }
    media.onloadedmetadata=()=>finish()
    media.onerror=()=>finish(Error('客户端无法读取此视频，请检查编码格式'))
    signal.addEventListener('abort',abort,{once:true})
    media.preload='metadata'
    media.src=src
  })
}
export async function movieSources(api,files,edits,signal,progress){
  const sources=[]
  for(const [i,file] of files.entries()){
    signal.throwIfAborted()
    progress(i,files.length)
    checkMedia(file)
    if(file.fileType==='video')sources.push(await videoInfo(api.photo(file),signal))
    else{
      const recipe=await sourceRecipe(api,file,edits,signal)
      const image=await api.picture(file.id,recipe,files.length>12?720:1280,signal)
      sources.push({src:image.src,fileType:'image',width:image.naturalWidth,height:image.naturalHeight,recipe})
    }
  }
  return sources
}
export function movieSize(p,first){
  if(p.output)return p.output
  if(!first)return {width:1280,height:720,fit:'contain'}
  const {width:w,height:h}=first
  const single=p.ids.length===1&&first.fileType==='video'
  const ratio=single||!p.video.height?w/h:w>=h?16/9:9/16
  const height=p.video.height?(single?Math.min(h,p.video.height):p.video.height*(ratio<1?1/ratio:1)):h
  const even=v=>Math.max(2,Math.round(v/2)*2)
  const limit=Math.min(1,8192/height,8192/(height*ratio),Math.sqrt(16770000/(height*height*ratio)))
  return {width:even(height*ratio*limit),height:even(height*limit),fit:p.fit}
}
function memoryDates(files){
  const dates=files.map(f=>new Date(f.createdAt)).filter(d=>Number.isFinite(+d)).sort((a,b)=>a-b)
  const show=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('.')
  return dates.length?[...new Set([show(dates[0]),show(dates.at(-1))])].join(' — '):''
}
const palettes={
  warm:['#ffe4bd','#fffbee','Georgia,"Microsoft YaHei"'],
  dream:['#e6c7ff','#fffaff','KaiTi,serif'],
  cinema:['#f1c886','#ffffff','SimSun,serif'],
  simple:['#ffffff','#ffffff','"Microsoft YaHei",sans-serif']
}
export function moviePhase(t,duration,time){
  if(!t.theme)return ''
  const section=Math.min(3000,Math.floor(duration/2))
  return time<section?'intro':time>=duration-section?'outro':'body'
}
export function movieOverlay(p,t,files,size,phase){
  const {width:w,height:h}=size
  const canvas=videoLayer(p.videoStyle,files[0],w,h)
  if(!phase)return canvas
  const ctx=canvas.getContext('2d'),s=Math.min(w,h)
  const [accent,text,font]=palettes[t.theme]
  ctx.save()
  if(t.theme==='cinema'){
    ctx.fillStyle='#121018'
    ctx.fillRect(0,0,w,h*.085)
    ctx.fillRect(0,h*.915,w,h*.085)
  }else if(t.theme==='warm'){
    ctx.strokeStyle='#fff3e5e5';ctx.lineWidth=s*.035;ctx.strokeRect(0,0,w,h)
  }else if(t.theme==='dream'){
    const mist=ctx.createLinearGradient(0,h*.6,w,h)
    mist.addColorStop(0,'#fdafd62b');mist.addColorStop(.5,'#fff0');mist.addColorStop(1,'#c6b6ff52')
    ctx.fillStyle=mist;ctx.fillRect(0,0,w,h)
  }
  if(phase==='intro'||phase==='outro'&&t.credit.trim()){
    const minimal=t.theme==='simple',x=minimal?w*.08:w/2,y=minimal?h*.78:h*.52
    const shade=ctx.createLinearGradient(0,0,0,h)
    shade.addColorStop(0,'#0000');shade.addColorStop(minimal?.8:.5,'#16132288');shade.addColorStop(1,'#0000')
    ctx.fillStyle=shade;ctx.fillRect(0,0,w,h)
    ctx.textAlign=minimal?'left':'center'
    ctx.fillStyle=accent
    ctx.fillRect(minimal?x:x-.047*s,y-s*.122,.094*s,s*.004)
    ctx.fillStyle=text
    ctx.font='600 '+s*(phase==='intro'?.068:.05)+'px '+font
    ctx.fillText(phase==='intro'?t.title||themes.find(([key])=>key===t.theme)?.[1]:t.credit,x,y,w*.84)
    if(phase==='intro'){
      ctx.font='500 '+s*.03+'px '+font
      ctx.fillText(t.date||memoryDates(files),x,y+s*.067,w*.84)
    }
  }
  ctx.restore()
  return canvas
}
export async function movieOutput(api,p,t,files,sources,layout,size,signal,progress){
  const {duration}=layout
  for(const [i,source] of sources.entries()){
    if(source.fileType!=='image')continue
    const recipe=await sourceRecipe(api,files[i],p.edits,signal)
    if(JSON.stringify(recipe)!==JSON.stringify(source.recipe))throw Error('照片草稿已变化，请在剪辑页刷新素材后导出')
  }
  const marks=p.marks.filter(m=>!m.hidden&&(m.start||0)<duration)
  const times=new Set([0,duration])
  const cues=trackState(t,'subs').hidden?[]:(t.cues||[]).filter(c=>c.start<duration&&c.text.trim())
  for(const c of cues){times.add(c.start);times.add(Math.min(c.end,duration))}
  if(t.theme){
    const span=Math.min(3000,Math.floor(duration/2))
    times.add(span);times.add(duration-span)
  }
  for(const m of marks){if(m.start)times.add(m.start);if(m.end&&m.end<duration)times.add(m.end)}
  const boundaries=[...times].sort((a,b)=>a-b)
  const images=await loadMarks(api,{...p,marks},signal,true)
  const blobs=[],layers=[]
  let sum=0
  for(let i=0;i<boundaries.length-1;i++){
    signal.throwIfAborted()
    const start=boundaries[i],end=boundaries[i+1]
    const visible=marks.filter(m=>isVisibleAt(m,start))
    const phase=moviePhase(t,duration,start)
    const cue=cueAt(cues,start)
    if(!visible.length&&!phase&&p.videoStyle==='plain'&&!cue)continue
    progress('合成定时图层',i,boundaries.length-1)
    const base=paintCaption(movieOverlay(p,t,files,size,phase),cue,t.subtitleStyle)
    const canvas=stamp(base,visible,images)
    const blob=await encodeCanvas(canvas)
    base.width=canvas.width=0
    sum+=blob.size
    if(blob.size>16*1024**2||sum>96*1024**2)throw Error('图层数据过大，请降低分辨率或减少定时图层')
    blobs.push(blob);layers.push({bytes:blob.size,start,end})
  }
  const inputs=sources.map(({duration,recipe},i)=>({id:files[i].id,duration,params:recipe?.params,referenceId:recipe?.referenceId}))
  return {options:{sources:inputs,timeline:t,layers,effects:p.effects||[],video:p.video,...size},ink:new Blob(blobs)}
}
