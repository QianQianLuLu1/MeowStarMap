import {applyEffects} from '../effects.js'
import sharp from 'sharp'
import {retouch} from './portrait.mjs'
import {activeErasures,prepareRepairs,repairedInput} from './repair.mjs'
import {rasterMask} from '../mask.js'
import {inflateSync} from 'node:zlib'
import {detectFaces,segment} from './ai.mjs'
import {imageInput} from './inspect.mjs'
import {bloomStrength} from '../looks.js'
import {targetSize} from '../output.js'
import {geometryParams} from '../preview.js'
import {num,toneSettings,adjustHsl,hasHsl} from '../tone.js'
import { wcagContrast } from 'culori'
import { refineSubject, toneAdjust, transferColor } from './vision.mjs'

export { analyzeImage, palette } from './vision.mjs'

const colour = (s, fallback = '#ffffff') => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s) ? s : fallback
function points(value) {
  if (!Array.isArray(value) || value.length < 3) return []
  if (value.length > 8192) throw new Error('选区过于复杂，请重新标记')
  return value.map(p => {
    if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) throw new Error('选区坐标无效')
    return { x: num(p.x, 0, 1), y: num(p.y, 0, 1) }
  })
}
function cropRect(size, crop) {
  if (!crop) return { left: 0, top: 0, width: size.width, height: size.height }
  const left = Math.min(size.width - 1, Math.round(num(crop.x, 0, 1) * size.width))
  const top = Math.min(size.height - 1, Math.round(num(crop.y, 0, 1) * size.height))
  const width = Math.min(size.width - left, Math.round(num(crop.w, 0, 1) * size.width))
  const height = Math.min(size.height - top, Math.round(num(crop.h, 0, 1) * size.height))
  if (!width || !height) throw new Error('裁切范围太小，请重新取景')
  return { left, top, width, height }
}
function frameStyle(p){
  return ['solid', 'card', 'glass'].includes(p.frame) ? p.frame
    : p.breakout && p.subject.length ? 'solid' : 'none'
}
function layout(width, height, p) {
  const short = Math.min(width, height)
  const frame = frameStyle(p)
  const pad = frame === 'none' ? 0 : Math.round(short * num(p.frameWidth, 0, 30, 6) / 100)
  const inset=side=>frame==='none'||!Number.isFinite(p.frameOptions?.[side])?pad:Math.round(short*num(p.frameOptions[side],0,40)/100)
  const top=inset('top'),bottom=inset('bottom'),left=inset('left'),right=inset('right')
  const footer = frame === 'card' ? Math.round(short * 0.125) : 0
  return {frame,short,top,bottom,left,right,footer,width:width+left+right,height:height+top+bottom+footer}
}

async function geometry(path, p, preview) {
  let input = await imageInput(path, p.page)
  const meta = await input.metadata()
  const pages=meta.pages||1
  if((p.page??0)>=pages)throw Error('所选帧或页超出范围')
  const source = meta.autoOrient ?? meta
  if(activeErasures(p).length)input=await repairedInput(input,p._repairs||await prepareRepairs(path,p))
  const crop = cropRect(source, p.crop)
  const angle = [90, 180, 270].includes(p.rotate) ? p.rotate : 0
  const swap = angle % 180 !== 0
  const full = layout(swap ? crop.height : crop.width, swap ? crop.width : crop.height, p)
  const limit = Math.min(num(p.maxEdge, 0, 16384) || Infinity, preview ? 1600 : Infinity)
  const scale = Math.min(1, limit / Math.max(full.width, full.height))
  input.autoOrient().extract(crop)
  if (scale < 1) {
    input.resize(Math.max(1, Math.round(crop.width * scale)), Math.max(1, Math.round(crop.height * scale)),
      { fit: 'fill', kernel: sharp.kernel.lanczos3 })
  }
  // Sharp flips before a quarter turn. Swap the axes so the controls
  // always refer to the displayed result.
  input.rotate(angle).flop(Boolean(swap ? p.flipY : p.flipX)).flip(Boolean(swap ? p.flipX : p.flipY))
  const { data, info } = await input.toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const raw = { width: info.width, height: info.height, channels: 4 }
  return { data, raw, limit, pages, sourceWidth:source.width, sourceHeight:source.height }
}

function svg(width, height, body) {
  return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '">' + body + '</svg>')
}
const polyline = (pts, w, h) => pts.map(({ x, y }) => (x * w).toFixed(2) + ',' + (y * h).toFixed(2)).join(' ')

// Derive a blurred light map from visible highlights only. Never blur alpha or reuse a cached raster in place.
async function diffuse(data,raw,power){
  const {width,height}=raw
  const light=Buffer.allocUnsafe(width*height)
  for(let i=0,j=0;i<data.length;i+=4,j++){
    const y=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2]
    light[j]=Math.round(Math.max(0,(y-145)/110)*data[i+3])
  }
  const map=await sharp(light,{raw:{width,height,channels:1}}).blur(Math.max(.6,Math.min(160,Math.min(width,height)*.021))).greyscale().raw().toBuffer()
  const out=Buffer.from(data)
  for(let i=0;i<map.length;i++){
    if(!map[i]||!data[4*i+3])continue
    const factor=map[i]*power/255
    for(let j=4*i;j<4*i+3;j++)out[j]=Math.round(data[j]+(255-data[j])*factor)
  }
  return out
}
async function grade(original, raw, p, referencePath, preview) {
  const settings=toneSettings(p)
  const {curve,denoise,saturation:sat}=settings
  let data = p.portraits?.length?await retouch(original,raw,p):original
  if(curve||denoise)data=await toneAdjust(data,raw,settings,preview)
  const amount = num(p.sharpen, 0, 100) / 100
  if (amount || sat !== 1) {
    const input = sharp(data, { raw })
    if (amount) input.sharpen({ sigma: 0.5 + amount * 1.5, m1: amount, m2: amount * 2 })
    if (sat !== 1) input.modulate({ saturation: sat })
    data = await input.raw().toBuffer()
  }
  const glow=bloomStrength(p)
  if(glow)data=await diffuse(data,raw,glow)
  if(hasHsl(p.hsl))data=adjustHsl(data,Buffer.from(data),p.hsl)
  const match = num(p.match, 0, 100)
  if (match) data = await transferColor(data, raw, referencePath, p.targetColors, match / 100,p)
  if(p.local?.length>32)throw Error('局部调整区域超过 32 个')
  for(const layer of p.local||[]){
    const amount=num(layer.opacity,0,100,100)/100
    if(!amount||layer.hidden||!layer.edits||layer.page!=null&&layer.page!==(p.page||0))continue
    const edits=layer.edits
    const tinted=await grade(data,raw,{exposure:edits.exposure,contrast:edits.contrast,saturation:edits.saturation,
      temperature:edits.temperature,hsl:edits.hsl,protect:[]},null,preview)
    if(tinted===data)continue
    let alpha=rasterMask(layer,p,raw.width,raw.height)
    const feather=num(layer.feather,0,100)*Math.min(raw.width,raw.height)/1200
    if(feather>=.3)alpha=await sharp(alpha,{raw:{...raw,channels:1}}).blur(Math.min(200,feather)).greyscale().raw().toBuffer()
    if(data===original)data=Buffer.from(original)
    for(let i=0;i<alpha.length;i++){
      if(!alpha[i])continue
      const a=amount*alpha[i]/255
      const start=i*4
      for(let j=start;j<start+3;j++)data[j]=Math.round(data[j]*(1-a)+tinted[j]*a)
    }
  }
  if (p.protect.length && data !== original) {
    const { width, height } = raw
    const shape = '<polygon points="' + polyline(p.protect, width, height) + '" fill="white"/>'
    const mask = await sharp(svg(width, height, shape)).extractChannel('alpha')
      .blur(Math.max(0.5, Math.min(width, height) / 500)).raw().toBuffer()
    // Blend the three display channels only. An "over" composite would
    // double opacity at translucent pixels in the protected region.
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue
      const alpha = mask[i] / 255
      for (let j = i * 4; j < i * 4 + 3; j++) data[j] = Math.round(data[j] * (1 - alpha) + original[j] * alpha)
    }
  }
  return data
}

function cleanText(value, max) {
  return typeof value === 'string' ? [...value.replace(/\p{Cc}/gu, ' ').trim()].slice(0, max).join('') : ''
}
function escapeText(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
function lettering(raw, box, p) {
  const {width,height,short,footer,top,left,bottom}=box
  const caption = cleanText(p.caption, 160)
  const mark = cleanText(p.watermark, 100)
  if (!mark && !(footer && caption)) return null
  const font = 'font-family="Microsoft YaHei, SimHei, sans-serif"'
  const fit = (text, size) => Math.min(size, raw.width * 0.9 / Math.max(1, [...text].length))
  let body = ''
  if (footer && caption) {
    const fill = wcagContrast(colour(p.frameColor), '#14181e') > 4.5 ? '#14181e' : '#ffffff'
    const size=fit(caption,short*num(p.frameOptions?.fontSize,1,8,4.2)/100)
    const y=top+raw.height+(bottom+footer)/2+size*.35
    const align=p.frameOptions?.align
    const [anchor,x]=align==='left'?['start',left]:align==='right'?['end',left+raw.width]:['middle',width/2]
    body+='<text '+font+' x="'+x+'" y="'+y+'" font-size="'+size+'" fill="'+fill+'" text-anchor="'+anchor+'">'+escapeText(caption)+'</text>'
  }
  if (mark) {
    const position = ['tl', 'tr', 'bl', 'br', 'center'].includes(p.watermarkPosition) ? p.watermarkPosition : 'br'
    const size = fit(mark, short * num(p.watermarkSize, 1, 12, 4) / 100)
    const margin = short * 0.035
    const center = position === 'center'
    const start = position.endsWith('l')
    const anchor = center ? 'middle' : start ? 'start' : 'end'
    const x = left + (center ? raw.width / 2 : start ? margin : raw.width - margin)
    const y = top + (center ? (raw.height + size * 0.7) / 2 : position.startsWith('t') ? margin + size : raw.height - margin - size * 0.25)
    const ink = colour(p.watermarkColor)
    const shadow = wcagContrast(ink, '#0e1821') > 4 ? '#0e1821' : '#ffffff'
    const text = escapeText(mark)
    body += '<g ' + font + ' transform="translate(' + x + ' ' + y + ')" font-size="' + size +
      '" text-anchor="' + anchor + '" opacity="' + num(p.watermarkOpacity, 0, 100, 85) / 100 + '">' +
      '<text fill="' + shadow + '" stroke="' + shadow + '" stroke-width="' + Math.max(0.6, size * 0.06) +
      '" stroke-linejoin="round" opacity="0.42" y="' + size * 0.025 + '">' + text + '</text>' +
      '<text fill="' + ink + '">' + text + '</text></g>'
  }
  return svg(width, height, body)
}

function breakoutMask(raw, subject) {
  const { width, height } = raw
  const xs = subject.map(p => p.x), ys = subject.map(p => p.y)
  const gaps = [Math.min(...ys), 1 - Math.max(...xs), 1 - Math.max(...ys), Math.min(...xs)]
  // Place an internal frame edge across the side nearest the subject.
  // Revealing the same pixels through its silhouette avoids duplicate edges.
  const side = gaps.indexOf(Math.min(...gaps))
  const bounds = [0, 0, 0, 0]
  const depth = side % 2 ? Math.max(...xs) - Math.min(...xs) : Math.max(...ys) - Math.min(...ys)
  bounds[side] = gaps[side] + Math.min(0.12, depth * 0.25)
  const [t, r, b, l] = bounds
  const photo = '<rect x="' + l * width + '" y="' + t * height + '" width="' + (1 - l - r) * width +
    '" height="' + (1 - t - b) * height + '" fill="white"/>'
  return svg(width, height, photo + '<polygon points="' + polyline(subject, width, height) + '" fill="white"/>')
}

export async function subjectAction(type,{path,params={},repairs}) {
  const subject=points(params.subject)
  const {data,raw}=await geometry(path,{...params,_repairs:repairs,frame:'none',breakout:false,subject},true)
  if(type==='faces')return {faces:await detectFaces(data,raw)}
  if(type==='segment')return segment(data,raw)
  if(!subject.length)throw Error('请先标记至少三个前景点')
  return {subject:await refineSubject(data,raw,subject)}
}

async function applyMatte(data,raw,p) {
  const {width,height}=raw
  const polygon=(shape,w,h)=>sharp(svg(w,h,'<polygon points="'+polyline(shape,w,h)+'" fill="white"/>'))
    .extractChannel('alpha').raw().toBuffer()
  let alpha
  if(p.matte){
    const base=points(p.matte.base)
    if(!base.length||typeof p.matte.data!=='string'||p.matte.data.length>180000)throw Error('主体蒙版无效')
    const mask=inflateSync(Buffer.from(p.matte.data,'base64'),{maxOutputLength:320*320})
    if(mask.length!==320*320)throw Error('主体蒙版尺寸错误')
    // Preserve the soft edges and holes anywhere the user did not change the contour.
    if(polyline(base,320,320)!==polyline(p.subject,320,320)){
      const old=await polygon(base,320,320),now=await polygon(p.subject,320,320)
      for(let i=0;i<mask.length;i++){
        const diff=now[i]-old[i]
        if(diff>0)mask[i]=Math.max(mask[i],diff)
        if(diff<0)mask[i]=Math.min(mask[i],255+diff)
      }
    }
    alpha=await sharp(mask,{raw:{width:320,height:320,channels:1}}).resize(width,height,{fit:'fill'})
      .greyscale().raw().toBuffer()
  }else alpha=await polygon(p.subject,width,height)
  for(let i=0;i<alpha.length;i++)data[4*i+3]=Math.round(data[4*i+3]*alpha[i]/255)
}

async function decorate(data, raw, p) {
  const box = layout(raw.width, raw.height, p)
  const {width,height,top,left,frame,short}=box
  const opts=p.frameOptions||{}
  const stroke = num(p.outline, 0, 30) * short / 1000
  const letteringLayer = lettering(raw, box, p)
  const hasShape = p.subject.length && (stroke || p.breakout)
  if(p.subject.length && p.cutout)await applyMatte(data,raw,p)
  if (frame === 'none' && !hasShape && !letteringLayer) return { data, raw }
  let image = sharp(data, { raw })
  const layers = []
  if (hasShape) {
    const subject = p.refine ? await refineSubject(data, raw, p.subject) : p.subject
    if (p.breakout) layers.push({ input: breakoutMask(raw, subject), blend: 'dest-in' })
    if (stroke) {
      const coords = polyline(subject, raw.width, raw.height)
      const path = '<polygon points="' + coords + '" fill="none" stroke-linejoin="round" stroke="' +
        colour(p.outlineColor) + '" stroke-width="' + stroke + '"/>'
      layers.push({ input: svg(raw.width, raw.height, path) })
    }
  }
  if (frame !== 'none') {
    const radius=num(opts.radius,0,30)*short/100
    if(radius)layers.push({input:svg(raw.width,raw.height,'<rect width="100%" height="100%" rx="'+radius+'" fill="white"/>'),blend:'dest-in'})
    const input = layers.length ? await image.composite(layers).raw().toBuffer() : data
    layers.length = 0
    image = frame === 'glass'
      ? sharp(data, { raw }).resize(width, height, { fit: 'cover' }).blur(Math.max(0.5, short / 32))
      : sharp({ create: { width, height, channels: 4, background: colour(p.frameColor) } })
    if(frame==='glass'||opts.gradient){
      const gradient=opts.gradient?'<defs><linearGradient id="border" x2="100%" y2="100%"><stop stop-color="'+colour(p.frameColor)+'"/><stop offset="100%" stop-color="'+colour(opts.endColor,'#debddc')+'"/></linearGradient></defs>':''
      layers.push({input:svg(width,height,gradient+'<rect width="100%" height="100%" fill="'+
        (opts.gradient?'url(#border)':colour(p.frameColor))+'" fill-opacity="'+(frame==='glass'?.25:1)+'"/>')})
    }
    const depth=num(opts.shadow,0,30)*short/500
    if(depth){
      const shadow=svg(width,height,'<rect x="'+left+'" y="'+(top+depth*.6)+'" width="'+raw.width+'" height="'+raw.height+'" rx="'+radius+'" fill="#070d1c" fill-opacity="0.46"/>')
      layers.push({input:await sharp(shadow).blur(Math.min(400,Math.max(.5,depth))).png().toBuffer()})
    }
    layers.push({input,raw,top,left})
  }
  if (letteringLayer) layers.push({ input: letteringLayer })
  const result = await image.composite(layers).raw().toBuffer()
  return { data: result, raw: { width, height, channels: 4 } }
}

// Each child owns this cache. Never cache exports, unversioned buffers, colour
// adjustments or reference images. A BMP cache hit also avoids launching FFmpeg.
export function previewGeometryCache(fileVersion){
  const entries=new Map()
  let bytes=0
  return async(path,p)=>{
    if(typeof path!=='string')return geometry(path,p,true)
    const version=await fileVersion(path)
    const frame=frameStyle(p)
    const key=JSON.stringify([path,version,geometryParams(p),frame,frame==='none'?0:p.frameWidth,p.frameOptions,activeErasures(p)])
    let entry=entries.get(key)
    if(entry)entries.delete(key)
    else{
      entry=await geometry(path,p,true)
      if(await fileVersion(path)!==version)throw Error('预览期间文件已发生变化，请重新加载')
      bytes+=entry.data.length
    }
    entries.set(key,entry)
    while(bytes>24*1024*1024||entries.size>6){
      const oldest=entries.keys().next().value
      bytes-=entries.get(oldest).data.length
      entries.delete(oldest)
    }
    return entry
  }
}

// Downsample the working pixels before expensive filters. Use the dimensions of
// the final layout for the viewport, even when the smaller frame rounds differently.
async function quickGeometry(source,p) {
  const {width,height}=source.raw
  const box=layout(width,height,p)
  const scale=Math.min(1,768/Math.max(box.width,box.height))
  const displayScale=Math.min(1,source.limit/Math.max(box.width,box.height))
  const display={displayWidth:Math.max(1,Math.round(box.width*displayScale)),
    displayHeight:Math.max(1,Math.round(box.height*displayScale))}
  if(scale===1)return {...source,display}
  const raw={width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale)),channels:4}
  const data=await sharp(source.data,{raw:source.raw}).resize(raw.width,raw.height,{fit:'fill',kernel:sharp.kernel.linear})
    .raw().toBuffer()
  return {...source,display,data,raw,limit:Math.min(768,source.limit)}
}

export async function renderRaster({path,params={},repairs,referencePath,preview=false,phase},cachedGeometry){
  if(preview&&phase==='base')params=geometryParams(params)
  const p = { ...params, _repairs:repairs, protect: points(params.protect), subject: points(params.subject) }
  const fast=preview&&(phase==='fast'||phase==='base')
  const source=preview&&cachedGeometry?await cachedGeometry(path,p):await geometry(path,p,preview)
  const {data,raw,limit,pages,sourceWidth,sourceHeight,display}=fast&&phase==='fast'?await quickGeometry(source,p):source
  let graded = await grade(data, raw, p, referencePath,preview)
  if(p.effects?.length){
    const subject=p.subject.length>=3&&p.effects.some(f=>f.type==='background')
      ?rasterMask({type:'polygon',points:p.subject.flatMap(pt=>[pt.x,pt.y])},{},raw.width,raw.height):null
    if(graded===source.data)graded=Buffer.from(graded)
    applyEffects(graded,raw.width,raw.height,p.effects,0,{subject})
  }
  // applyMatte writes alpha in place. Copy only if it would mutate cached pixels.
  const copy=preview&&cachedGeometry&&p.cutout&&p.subject.length&&graded===source.data
  const framed = await decorate(copy?Buffer.from(graded):graded, raw, p)
  return {framed,limit,pages,sourceWidth,sourceHeight,display,fast}
}

export async function processImage({ path, params = {}, repairs, referencePath, preview = false, phase, format = 'jpeg', quality = 92 },cachedGeometry) {
  if (format === 'jpg') format = 'jpeg'
  if (!['jpeg', 'png', 'webp'].includes(format)) throw new Error('仅支持 JPEG、PNG 和 WebP 输出')
  const {framed,limit,pages,sourceWidth,sourceHeight,display,fast}=await renderRaster({path,params,repairs,referencePath,preview,phase},cachedGeometry)
  const image = sharp(framed.data, { raw: framed.raw })
  if(params.output&&phase!=='base'){
    const [width,height]=targetSize(params.output,preview?limit:Infinity)
    image.resize(width,height,{fit:params.output.fit,position:'centre',background:format==='jpeg'?'#ffffff':'#00000000'})
  }else if (Math.max(framed.raw.width, framed.raw.height) > limit) {
    const edge = Math.max(1, Math.floor(limit))
    image.resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
  }
  const q = Math.round(num(quality, 1, 100, 92))
  if (format === 'jpeg') image.flatten({ background: '#ffffff' }).jpeg({ quality: q, mozjpeg: !fast, chromaSubsampling: '4:4:4' })
  if (format === 'webp') image.webp({ quality: q, smartSubsample: !fast, effort: fast?0:5 })
  if (format === 'png') image.png({ compressionLevel: fast?1:9, adaptiveFiltering: !fast })
  const { data: buffer, info } = await image.toBuffer({ resolveWithObject: true })
  // Native libvips output may wrap external memory. Transfer to the main
  // plugin via a V8-owned buffer, otherwise worker.postMessage can reject it.
  return { buffer: Buffer.from(buffer), width: info.width, height: info.height, bytes: buffer.byteLength,
    format, pages, sourceWidth, sourceHeight, ...(params.output?{}:display) }
}
