import sharp from 'sharp'
import {inpaint} from './ai.mjs'
import {imageInput} from './inspect.mjs'
import {rasterMask} from '../mask.js'

export function activeErasures(p){
  if(!p.erasures?.length)return []
  if(!Array.isArray(p.erasures)||p.erasures.length>64)throw Error('一张图片最多保留 64 次消除操作')
  return p.erasures.filter(e=>e.page===(p.page||0))
}

// Cache only the painted rectangle, never the original or the surrounding context.
function selection(op,w,h){
  const alpha=rasterMask({...op,type:'brush',invert:false},{},w,h)
  let x0=w,y0=h,x1=-1,y1=-1
  for(let k=0;k<alpha.length;k++)if(alpha[k]){
    const x=k%w,y=Math.floor(k/w)
    if(x<x0)x0=x
    if(x>x1)x1=x
    if(y<y0)y0=y
    if(y>y1)y1=y
  }
  if(x1<x0)throw Error('请先在画面上涂抹需要消除的区域')
  const pad=Math.max(128,Math.round((512-Math.max(x1-x0,y1-y0))/2))
  const left=Math.max(0,x0-pad),top=Math.max(0,y0-pad)
  const width=Math.min(w,x1+pad+1)-left,height=Math.min(h,y1+pad+1)-top
  const area={left,top,width,height}
  const box={left:x0,top:y0,width:x1-x0+1,height:y1-y0+1}
  return {area,alpha,box}
}
function applyPatch(data,raw,patch){
  const {left,top,width,height,rgba}=patch
  if(left<0||top<0||left+width>raw.width||top+height>raw.height||rgba.length!==4*width*height)
    throw Error('消除缓存已失效，请重试')
  for(let y=0,k=0;y<height;y++){
    let i=((top+y)*raw.width+left)*4
    for(let x=0;x<width;x++,i+=4,k+=4){
      const alpha=rgba[k+3]/255
      if(alpha)for(let j=0;j<3;j++)data[i+j]=Math.round(data[i+j]*(1-alpha)+rgba[k+j]*alpha)
    }
  }
}
async function pixels(source){
  const {data,info}=await source.autoOrient().toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true})
  return {data,raw:{width:info.width,height:info.height,channels:4}}
}
export async function prepareRepairs(path,p,previous=[]){
  const ops=activeErasures(p)
  if(!ops.length)return []
  const {data,raw}=await pixels(await imageInput(path,p.page))
  if(Math.min(raw.width,raw.height)<4)throw Error('图片过小，无法消除')
  const patches=[]
  for(const [i,op] of ops.entries()){
    if(previous[i]){
      applyPatch(data,raw,previous[i])
      patches.push(previous[i])
      continue
    }
    const {area,alpha,box}=selection(op,raw.width,raw.height)
    const scale=Math.min(1,1024/Math.max(area.width,area.height))
    const width=Math.max(1,Math.round(scale*area.width)),height=Math.max(1,Math.round(scale*area.height))
    const input=await sharp(data,{raw}).extract(area).resize(width,height,{fit:'fill'}).raw().toBuffer()
    const mask=await sharp(alpha,{raw:{...raw,channels:1}}).extract(area).resize(width,height,{fit:'fill'}).greyscale().raw().toBuffer()
    if(!mask.some(v=>v>=32))throw Error('选区太小，请扩大画笔')
    if(mask.every(v=>v>0))throw Error('请在选区周围保留部分背景')
    const result=await inpaint(input,mask,width,height)
    const rgba=await sharp(result,{raw:{width,height,channels:4}})
      .resize(area.width,area.height,{fit:'fill'}).extract({...box,left:box.left-area.left,top:box.top-area.top}).raw().toBuffer()
    for(let y=0;y<box.height;y++)for(let x=0;x<box.width;x++){
      rgba[4*(y*box.width+x)+3]=alpha[(box.top+y)*raw.width+box.left+x]
    }
    const patch={...box,rgba}
    applyPatch(data,raw,patch)
    patches.push(patch)
    if(patches.reduce((n,r)=>n+r.rgba.length,0)>96*1024**2)throw Error('消除范围太大，请先导出副本再继续调整')
  }
  return patches
}
export async function repairedInput(input,repairs){
  const {data,raw}=await pixels(input)
  for(const patch of repairs)applyPatch(data,raw,patch)
  return sharp(data,{raw})
}
