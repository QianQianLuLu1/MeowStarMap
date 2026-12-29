import {applyEffects} from '../effects.js'
import sharp from 'sharp'
import mux from 'node-webpmux'
import {renderRaster} from './image.mjs'
import {imageInput} from './inspect.mjs'
import {frameDelay,validateAnimation} from '../animation.js'

export async function frameInfo(path){
  const m=await (await imageInput(path)).metadata()
  const {width,height}=m.autoOrient??m
  const pages=m.pages||1
  // Limit the selected sequence, not the offset of a source frame.
  if(pages>100001)throw Error('源文件超过 100001 帧，请先拆分后再导入')
  const delay=Array.from({length:pages},(_,i)=>m.delay?.[i]??(pages===1?600:100))
  return {width,height,pages,delay,loop:m.loop??0,format:m.format}
}

// A GIF has a single bounded vertical raster. WebP is compressed one frame at a
// time, then multiplexed without libwebp's duplicate-frame removal.
export async function animation({sources,frames,options},progress){
  const {width,height,format,speed,transparent=false}=options
  validateAnimation(options,frames?.length)
  if(!Array.isArray(frames)||frames.some(f=>!Number.isSafeInteger(f?.source)||!sources[f.source]||
    !Number.isSafeInteger(f.page)||f.page<0||f.page>100000||!Number.isFinite(f.delay)||f.delay<0))throw Error('帧来源或时长无效')
  const loop=Number.isSafeInteger(options.loop)&&options.loop>=0&&options.loop<=65535?options.loop:0
  const quality=Number.isFinite(options.quality)?Math.max(1,Math.min(100,Math.round(options.quality))):90
  const bg=/^#[a-f0-9]{6}$/i.test(options.background)?options.background:'#ffffff'
  const fit=options.fit==='cover'?'cover':'contain',background=transparent?'#00000000':bg
  const delay=frames.map(f=>frameDelay(f.delay,speed,format))
  const webp=[],stride=width*height*4
  const pixels=format==='gif'?Buffer.allocUnsafe(stride*frames.length):null
  const effects=options.effects||[]
  let last,bytes=0,time=0
  const cap=128*1024**2
  for(const [i,{source,page}] of frames.entries()){
    let data
    if(last&&last.source===source&&last.page===page)data=last.data
    else{
      const {path,params,referencePath}=sources[source]
      const {framed}=await renderRaster({path,referencePath,params:{...params,page,maxEdge:fit==='cover'?0:Math.max(width,height)}})
      const image=sharp(framed.data,{raw:framed.raw}).resize(width,height,{fit,background})
      if(!transparent)image.flatten({background:bg})
      image.ensureAlpha()
      data=await (pixels||effects.length?image.raw():image.webp({quality,lossless:quality===100,effort:3})).toBuffer()
      last={source,page,data}
    }
    if(effects.length){
      data=applyEffects(Buffer.from(data),width,height,effects,time)
      if(!pixels)data=await sharp(data,{raw:{width,height,channels:4}}).webp({quality,lossless:quality===100,effort:3}).toBuffer()
      time+=delay[i]
    }
    if(pixels){
      if(data.length!==stride)throw Error('动图画面尺寸错误')
      data.copy(pixels,i*stride)
    }else{
      bytes+=data.length
      if(bytes>cap)throw Error('动图超过 128 MiB，请缩小尺寸')
      webp.push(await mux.Image.generateFrame({buffer:data,delay:delay[i],blend:false,dispose:true}))
    }
    progress?.({done:i+1,total:frames.length})
  }
  const buffer=pixels?await sharp(pixels,{raw:{width,height:height*frames.length,pageHeight:height,channels:4}})
    .gif({delay,loop,keepDuplicateFrames:true,colours:Math.max(2,Math.round(quality*2.56)),effort:5}).toBuffer()
    :await mux.Image.save(null,{frames:webp,width,height,loops:loop,bgColor:[0,0,0,0]})
  if(buffer.length>cap)throw Error('动图超过 128 MiB，请缩小尺寸')
  return {buffer:Buffer.from(buffer),width,height,format,pages:frames.length,delay,loop}
}
