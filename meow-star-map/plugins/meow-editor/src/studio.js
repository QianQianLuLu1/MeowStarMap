import {validEffects} from './effects.js'
import {gameTemplates,artMarkFields,artDefaults,validArt} from './art.js'
import {validOutput} from './output.js'
import {validateTimeline,remapTimeline,trackState,laneNames} from './timeline.js'
import {maxFrames} from './animation.js'
export const modes=[['photo','拼图'],['video','视频'],['animation','动图']]
export const families=['微软雅黑','宋体','楷体','黑体','Arial','Georgia','Consolas']
export const limits={photo:36,video:36,animation:maxFrames}
export const blankAdjustment=()=>({zoom:1,dx:0,dy:0,rotation:0,flipX:false,flipY:false})
const layouts=['default','justified','contact','compare','compareY','single','grid2','grid6','grid3','strip','stack2','cols2','rows3','cols3','oneTwo','oneTwoReverse']
const cards=[...gameTemplates.map(t=>t.id),'none','frame','watermark','filmCard','daylight','golden','night','magazine','polaroid','post','story','duo','duoStack','viewfinder','ink','cloud','original','memo','clip']
const id=n=>Number.isSafeInteger(n)&&n>0
const assert=(value,message='工坊文件格式不正确')=>{if(!value)throw Error(message)}
const rgb=s=>typeof s==='string'&&/^#[a-f0-9]{6}$/i.test(s)
const key=()=>crypto.randomUUID()
const between=(v,a,b)=>Number.isFinite(v)&&v>=a&&v<=b
const one=(value,list)=>list.includes(value)
function checkSources(kind,ids){
  assert(Object.hasOwn(limits,kind)&&Array.isArray(ids)&&ids.every(id))
  assert(ids.length<=limits[kind],'本模式最多使用 '+limits[kind]+' 项素材，请重新选择')
  assert(new Set(ids).size===ids.length,'素材不可重复，动图可在时间轴复制帧')
}
export function newProject(kind,ids=[]){
  checkSources(kind,ids)
  const animated=kind==='animation'
  return {
    v:2,effects:[],...structuredClone(artDefaults),timeline:null,output:null,id:key(),name:'',kind,template:false,ids:[...ids],edits:true,marks:[],
    adjustments:ids.map(blankAdjustment),frames:[],
    layoutId:'default',ratio:'auto',gap:10,padding:12,radius:8,background:'#ffffff',
    transparent:animated,card:'none',theme:'light',fields:['date','camera'],
    edge:animated?800:2400,quality:92,format:animated?'webp':'png',
    video:{height:1080,crf:23,audio:true},videoStyle:'plain',fit:'contain',speed:1,loop:0,keepLoop:true,delay:600
  }
}
export function changeSources(p,ids){
  checkSources(p.kind,ids)
  const previous=new Map(p.ids.map((id,i)=>[id,i]))
  const next=new Map(ids.map((id,i)=>[id,i]))
  const adjustments=ids.map(id=>p.adjustments[previous.get(id)]||blankAdjustment())
  const frames=p.frames.flatMap(f=>{
    const source=next.get(p.ids[f.source])
    return source==null?[]:[{...f,source}]
  })
  for(const [source,id] of ids.entries())if(p.frames.length&&p.kind==='animation'&&!previous.has(id))frames.push({source,page:0,delay:p.delay})
  assert(frames.length<=maxFrames,'时间轴最多 '+maxFrames+' 帧，请先删除一些帧')
  const timeline=p.timeline?remapTimeline(p.timeline,p.ids,ids):null
  return {...p,ids:[...ids],adjustments,frames,timeline,layoutId:ids.length===p.ids.length?p.layoutId:'default'}
}
export function addOverlaySource(p,lane,id,clip){
  const t=p.timeline,i=lane==='a'?0:1
  assert(p.kind==='video'&&p.ids.length&&t&&(lane==='a'||lane==='b'),'请先创建主轨')
  assert(!trackState(t,lane).locked,'叠加轨已锁定')
  const ids=p.ids.includes(id)?p.ids:[...p.ids,id]
  checkSources('video',ids)
  const adjustments=ids===p.ids?p.adjustments:[...p.adjustments,blankAdjustment()]
  const overlays=t.overlays||[[],[]]
  const clips=[...overlays[i],{...clip,source:ids.indexOf(id)}]
  return parseProject({...p,ids,adjustments,timeline:{...t,overlays:overlays.with(i,clips)}})
}
export function replaceSource(project,index,id){
  const ids=project.ids.with(index,id)
  if(project.ids[index]===id)return project
  if(project.timeline){
    const t=project.timeline
    for(const [n,lane] of [t.clips,...(t.overlays||[])].entries()){
      const name=['main','a','b'][n]
      if(trackState(t,name).locked&&lane.some(c=>c.source===index))throw Error(laneNames[name]+' 已锁定，无法替换所用素材')
    }
  }
  // Replace the slot itself, including all copies of a split clip. In/out
  // points are not portable to media of a different duration.
  const next=changeSources({...project,timeline:null},ids)
  if(project.kind==='animation')next.frames=project.frames.map(f=>f.source===index?{...f,page:0}:f)
  if(project.timeline){
    const reset=c=>c.source===index?{...c,start:0,end:c.at==null?null:c.duration}:c
    next.timeline={...project.timeline,clips:project.timeline.clips.map(reset),
      overlays:(project.timeline.overlays||[[],[]]).map(lane=>lane.map(reset))}
  }
  return next
}
export function sequenceFrames(info,expand,delay,pages=[]){
  const count=info.reduce((n,f)=>n+(expand?f.pages:1),0)
  assert(count<=maxFrames,'动图最多 '+maxFrames+' 帧，试试仅使用选中帧或减少素材')
  return info.flatMap((m,source)=>Array.from({length:expand?m.pages:1},(_,i)=>{
    const page=expand?i:(pages[source]||0)
    return {source,page,delay:m.pages>1&&expand?(m.delay?.[page]??100):delay}
  }))
}
export function addMark(p,kind,imageId=null){
  assert(p.marks.length<12,'最多添加 12 个水印图层')
  const mark={kind,imageId,text:kind==='text'?'喵星图':'',x:.78,y:.88-p.marks.length*.065,
    size:kind==='text'?5:20,rotation:0,color:'#ffffff',opacity:90,font:families[0],bold:true,shadow:true,hidden:false}
  return {...p,marks:[...p.marks,mark]}
}
const checkKeys=(obj,allowed)=>assert(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).every(k=>allowed.includes(k)))
const short=s=>typeof s==='string'&&s.length<=60
export function parseProject(p){
  assert([1,2].includes(p?.v)&&typeof p.template==='boolean'&&short(p.id)&&p.id&&short(p.name))
  checkSources(p.kind,p.ids)
  if(p.v===1)p={...structuredClone(artDefaults),output:null,timeline:null,...p,v:2}
  if(p.effects===undefined)p={...p,effects:[]}
  assert(validEffects(p.effects))
  assert(Array.isArray(p.marks)&&p.marks.length<=12&&validArt(p)&&validOutput(p.output,p.kind==='video'))
  if(p.timeline!=null){
    assert(!p.template&&p.kind==='video')
    validateTimeline(p.timeline,p.ids)
  }
  checkKeys(p,[...Object.keys(newProject(p.kind)),'favorite'])
  assert(p.favorite===undefined||p.template&&typeof p.favorite==='boolean')
  assert(!p.template||!p.ids.length)
  assert(Array.isArray(p.adjustments)&&p.adjustments.length===p.ids.length)
  for(const a of p.adjustments){
    checkKeys(a,Object.keys(blankAdjustment()))
    assert(between(a.zoom,1,6)&&between(a.dx,-5,5)&&between(a.dy,-5,5)&&between(a.rotation,-180,180)&&
      typeof a.flipX==='boolean'&&typeof a.flipY==='boolean')
  }
  for(const m of p.marks){
    checkKeys(m,[...artMarkFields,'start','end','kind','text','imageId','x','y','size','color','opacity','font','bold','hidden','rotation','shadow'])
    if(m.start!=null||m.end!=null){
      assert(p.kind==='video'&&between(m.start??0,0,86400000)&&(m.end==null||between(m.end,0,86400000)&&m.end>(m.start??0)))
    }
    assert(one(m.kind,p.kind==='photo'?['text','image','sticker','light']:['text','image'])&&(m.imageId===null||m.kind==='image'&&id(m.imageId))&&
      typeof m.text==='string'&&m.text.length<=180&&between(m.x,0,1)&&between(m.y,0,1)&&
      between(m.size,1,100)&&rgb(m.color)&&between(m.opacity,0,100)&&one(m.font,families)&&
      between(m.rotation,-180,180)&&[m.bold,m.hidden,m.shadow].every(x=>typeof x==='boolean'))
  }
  assert(Array.isArray(p.frames)&&p.frames.length<=maxFrames&&(p.kind==='animation'||!p.frames.length))
  for(const f of p.frames){
    checkKeys(f,['source','page','delay'])
    assert(Number.isSafeInteger(f.source)&&p.ids[f.source]&&Number.isSafeInteger(f.page)&&between(f.page,0,100000)&&between(f.delay,0,16777215))
  }
  assert(typeof p.edits==='boolean'&&typeof p.transparent==='boolean'&&one(p.layoutId,layouts)&&one(p.card,cards)&&
    one(p.ratio,['auto','1:1','4:5','3:4','4:3','9:16','16:9','3:2'])&&one(p.theme,['light','dark'])&&
    between(p.gap,0,60)&&between(p.padding,0,90)&&between(p.radius,0,160)&&rgb(p.background)&&
    Array.isArray(p.fields)&&p.fields.length<=4&&p.fields.every(f=>one(f,['date','location','device','camera'])))
  assert((p.format!=='jpeg'||!p.transparent)&&one(p.format,p.kind==='animation'?['webp','gif']:['jpeg','png','webp'])&&between(p.quality,1,100)&&
    between(p.edge,64,p.kind==='animation'?2048:6144)&&one(p.fit,['contain','cover'])&&between(p.speed,.1,8)&&
    typeof p.keepLoop==='boolean'&&Number.isInteger(p.loop)&&between(p.loop,0,65535)&&between(p.delay,10,655350))
  checkKeys(p.video,['height','crf','audio'])
  assert(one(p.video.height,[0,720,1080,2160])&&between(p.video.crf,18,35)&&typeof p.video.audio==='boolean'&&
    one(p.videoStyle,['plain','cinema','finder','date','news','border']))
  return p
}
export function asTemplate(p,name,portable=false){
  return parseProject({...p,id:key(),name:name.trim().slice(0,60),template:true,ids:[],frames:[],adjustments:[],timeline:null,
    marks:p.marks.map(m=>portable?{...m,imageId:null}:m)})
}
export function readTemplate(data){
  const p=parseProject(data)
  assert(p.template&&p.name.trim()&&p.marks.every(m=>m.imageId===null),'请选择工坊导出的模板文件')
  return {...p,id:key()}
}
export function applyTemplate(project,template){
  template=parseProject(template)
  assert(template.template&&template.kind===project.kind,'请选择相同类型的模板')
  const slots={story:3,duo:2,duoStack:2}[template.card]??gameTemplates.find(t=>t.id===template.card)?.slots
  assert(!slots||!project.ids.length||slots===project.ids.length,'这个模板需要 '+slots+' 张照片，请先调整素材数量')
  const {id,name,ids,adjustments,frames,timeline}=project
  const {favorite,...style}=template
  return {...style,id,name,ids,adjustments,frames,timeline,template:false}
}
