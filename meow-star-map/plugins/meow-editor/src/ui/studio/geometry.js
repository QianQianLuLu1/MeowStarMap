// Layout presets adapted from nikki-photostudio-plugin (MIT), with
// resolution-independent geometry and Flickr's justified-layout for mixed ratios.
import justified from 'justified-layout'
import {LAYOUTS,autoLayoutFor,layoutOptionsFor} from './layouts.ts'

export const ratios=['auto','1:1','4:5','3:4','4:3','9:16','16:9','3:2']
export const aspect=(ratio,fallback=1)=>ratio==='auto'?fallback:ratio.split(':').reduce((a,b)=>Number(a)/Number(b))
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v))
export function outputSize(ratio,edge){
  const r=clamp(ratio,1/100,100)
  return {width:Math.max(1,Math.round(edge*Math.min(1,r))),height:Math.max(1,Math.round(edge*Math.min(1,1/r)))}
}
export function layoutOptions(n){
  const basic=n<=9?layoutOptionsFor(n).map(id=>[id,LAYOUTS.find(l=>l.id===id).label]):[['strip','长图']]
  if(n>=2)basic.push(['justified','自适应排版'],['contact','接触印样'])
  if(n===2)basic.push(['compare','左右对照'],['compareY','上下对照'])
  return basic
}
export function layoutId(p){
  const n=p.ids.length
  return layoutOptions(n).some(([key])=>key===p.layoutId)?p.layoutId:n>9?'justified':autoLayoutFor(n)
}

export function geometry(sizes,p,edge){
  const n=sizes.length
  if(!n||n!==p.ids.length)throw Error('请选择可用素材')
  const key=layoutId(p)
  const layout=LAYOUTS.find(l=>l.id===key)
  const ratios=sizes.map((s,i)=>{
    const r=s.width/s.height,angle=p.adjustments[i]?.rotation||0
    return clamp(Math.abs(angle)===90?1/r:r,.04,25)
  })
  const g=p.gap*2,b=p.padding*2
  let w=2400,h,cells=[]
  const cols=layout?.cols||Math.ceil(Math.sqrt(n))
  if(key==='strip'||key==='single'){
    let y=b
    const inner=w-2*b
    cells=ratios.map(r=>{
      const height=inner/r
      const c={x:b,y,w:inner,h:height}
      y+=height+g
      return c
    })
    h=y-g+b
  }else if(key==='justified'){
    const data=justified(ratios,{containerWidth:w,containerPadding:b,boxSpacing:g,
      targetRowHeight:w/cols,showWidows:true,widowLayoutStyle:'justify'})
    cells=data.boxes.map(box=>({x:box.left,y:box.top,w:box.width,h:box.height}))
    h=data.containerHeight
  }else if(key==='oneTwo'||key==='oneTwoReverse'){
    const bottom=key==='oneTwoReverse',side=(w-2*b-g)/2,short=.85*side
    h=2*b+side+short+g
    const pair=[0,1].map(i=>({x:b+i*(side+g),y:bottom?b:b+short+g,w:side,h:side}))
    const single={x:b,y:bottom?b+side+g:b,w:w-2*b,h:short}
    cells=bottom?[...pair,single]:[single,...pair]
  }else if(key==='compare'||key==='compareY'){
    const x=key==='compare'?2:1,y=key==='compare'?1:2
    const width=(w-2*b-g*(x-1))/x,height=width/ratios[0]
    h=2*b+y*height+g*(y-1)
    cells=ratios.map((_,i)=>({x:b+i*(x-1)*(width+g),y:b+i*(y-1)*(height+g),w:width,h:height}))
  }else{
    const rows=Math.ceil(n/cols)
    const cw=(w-b*2-g*(cols-1))/cols,ch=key==='rows3'?cw*9/16:cw
    h=rows*ch+g*(rows-1)+b*2
    cells=ratios.map((_,i)=>{
      const row=Math.floor(i/cols),count=key==='contact'?cols:Math.min(cols,n-row*cols)
      const width=(w-2*b-g*(count-1))/count
      return {x:b+(i%cols)*(width+g),y:b+row*(ch+g),w:width,h:ch}
    })
  }
  if(cells.length!==n||!Number.isFinite(h)||h<=0)throw Error('无法完成排版，请切换布局')
  const {width,height}=outputSize(aspect(p.ratio,w/h),edge)
  const sx=width/w,sy=height/h
  cells=cells.map(c=>({x:c.x*sx,y:c.y*sy,w:c.w*sx,h:c.h*sy}))
  return {width,height,cells,radius:p.radius*Math.min(sx,sy)}
}
