import {useEffect,useRef,useState} from 'react'
import {applyToPhoto} from '../templates.js'
import {startingRecipe,presets} from '../recipe.js'
import {newProject} from '../studio.js'
import {gameTemplate} from '../art.js'
import {TEMPLATES} from './studio/templates.ts'
import {photoPreview,paper,stamp} from './studio/render.js'
import {effectCanvas} from './studio/effectCanvas.js'
import {movieOverlay} from './studio/movie.js'
import {paintCaption} from './studio/caption.js'
import {fieldCaption} from '../game.js'

export function slotCount(row){
  return gameTemplate(row.card)?.slots||TEMPLATES.find(t=>t.id===row.card)?.slots
}
export async function captionFor(api,item,file){
  const p=item.params
  if(p?.frame==='card'&&p.captionFields)return fieldCaption(await api.details(file),p.captionFields)
}
// Keep the sample local. An empty workshop can still demonstrate a layout
// without asking to read any library media the user hasn't selected.
function sample(w,h,i=0){
  const ctx=paper(w,h),sky=ctx.createLinearGradient(0,0,w*.4,h)
  const tones=[['#364466','#e99e9e','#ffd8aa'],['#426480','#9acfcf','#faeecd'],['#754963','#edbc97','#ffe1b2']][i%3]
  sky.addColorStop(0,tones[0]);sky.addColorStop(.66,tones[1]);sky.addColorStop(1,tones[2])
  ctx.fillStyle=sky;ctx.fillRect(0,0,w,h)
  ctx.fillStyle=tones[2];ctx.beginPath();ctx.arc(w*(.72-.2*(i%3)),h*.42,Math.min(w,h)*.12,0,2*Math.PI);ctx.fill()
  for(const [n,color] of ['#40405666','#38415eaa','#182c46'].entries()){
    ctx.beginPath();ctx.moveTo(0,h)
    for(let x=0;x<=w;x++)ctx.lineTo(x,h*(.6+.11*n+.085*Math.sin(x/w*7+n*2+i)+.033*Math.cos(x/w*15+n)))
    ctx.lineTo(w,h);ctx.closePath();ctx.fillStyle=color;ctx.fill()
  }
  return ctx.canvas
}
async function render(api,item,files,recipe,signal){
  const pics=files.filter(f=>f.fileType==='image'&&!f.isMissing)
  const first=pics[0]
  if(['tone','frame','effects'].includes(item.kind)&&first){
    const header=await captionFor(api,item,first)
    return api.picture(first.id,applyToPhoto(recipe||startingRecipe(first),item,header),520,signal)
  }
  if(item.kind==='photo'){
    const count=slotCount(item)||Math.max(1,Math.min(pics.length,9))
    const files=[],images=[],sizes=[]
    for(let i=0;i<count;i++){
      signal.throwIfAborted()
      const file=pics[i]
      const image=file?await api.picture(file.id,{},count===1?480:230,signal):sample(300,380,i)
      images.push(image);sizes.push({width:image.width,height:image.height})
      files.push(file||{fileName:'样例 '+(i+1),outfit:'春日画册',createdAt:'2026-04-01'})
    }
    const {ids,adjustments}=newProject('photo',files.map((_,i)=>i+1))
    const p={...item,ids,adjustments}
    const view=photoPreview(p,files,{images,sizes,details:{}},520)
    return stamp(view.canvas,p.marks,new Map())
  }
  const w=520,h=300,canvas=sample(w,h),ctx=canvas.getContext('2d')
  if(item.kind==='tone'||item.kind==='frame'){
    const colors=presets.find(([id])=>id===item.params.preset)
    if(colors){
      const tint=ctx.createLinearGradient(0,0,w,h)
      tint.addColorStop(0,colors[2]);tint.addColorStop(1,colors[3])
      ctx.globalAlpha=.6;ctx.fillStyle=tint;ctx.fillRect(0,0,w,h)
    }else{
      ctx.lineWidth=w*(item.params.frameWidth||5)/100;ctx.strokeStyle=item.params.frameColor||'white'
      ctx.strokeRect(0,0,w,h)
    }
    return canvas
  }
  if(item.kind==='effects')return effectCanvas(canvas,item.params.effects.map(f=>({...f,start:0,end:null})),900)
  if(item.kind==='subtitles')return paintCaption(canvas,{text:'光落在远山上'},item.params.subtitleStyle)
  effectCanvas(canvas,item.effects)
  if(item.kind!=='animation'){
    const {videoStyle,theme}=item.params||{videoStyle:item.videoStyle,theme:null}
    const layer=movieOverlay({videoStyle},{theme,title:'春日记忆',date:'2026.04.01'},[{createdAt:'2026-04-01'}],{width:w,height:h},theme?'intro':'')
    ctx.drawImage(layer,0,0)
  }
  return stamp(canvas,item.marks||[],new Map())
}
export function TemplatePreview({api,item,files,recipe}){
  const output=useRef(null)
  const [status,tell]=useState('')
  useEffect(()=>{
    const ac=new AbortController()
    const box=output.current
    box.replaceChildren()
    tell('正在预览…')
    const timer=setTimeout(()=>{
      render(api,item,files,recipe,ac.signal).then(image=>{
        if(ac.signal.aborted)return
        box.replaceChildren(image)
        tell('')
      },()=>{if(!ac.signal.aborted)tell('暂时无法预览此模板')})
    },115)
    return ()=>{clearTimeout(timer);ac.abort()}
  },[api,item,files,recipe])
  return <div className="mec-preview"><div ref={output}/>{status&&<span role="status">{status}</span>}</div>
}
