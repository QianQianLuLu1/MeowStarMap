import sharp from 'sharp'
import {readBitmap} from './bmp.mjs'
import {SaxesParser} from 'saxes'

const panoramaNS='http://ns.google.com/photos/1.0/panorama/'
function panoramaValue(name,value){
  const text=value.trim()
  switch(name){
    case 'ProjectionType':return /^equirectangular$/i.test(text)
    case 'UsePanoramaViewer':return /^(true|1)$/i.test(text)
    case 'FullPanoWidthPixels':return /^[1-9]\d*$/.test(text)
    default:return false
  }
}
function hasPanorama(xmp){
  if(!xmp)return false
  const parser=new SaxesParser({xmlns:true})
  let found=false,field=null
  parser.on('doctype',()=>{throw Error('不支持含 DTD 的 XMP')})
  parser.on('opentag',tag=>{
    for(const {uri,local,value} of Object.values(tag.attributes)){
      if(uri===panoramaNS&&panoramaValue(local,value))found=true
    }
    field=tag.uri===panoramaNS?{name:tag.local,text:''}:null
  })
  const append=value=>{if(field)field.text+=value}
  parser.on('text',append)
  parser.on('cdata',append)
  parser.on('closetag',()=>{
    if(field&&panoramaValue(field.name,field.text))found=true
    field=null
  })
  // A match counts only if the entire XMP packet is well formed.
  try{parser.write(xmp.replace(/\0+$/,'')).close();return found}
  catch{return false}
}

export async function inspectImage(path){
  const bmp=await readBitmap(path)
  const m=bmp?{...bmp,format:'bmp'}:await sharp(path).metadata()
  const {width,height}=m.autoOrient??m
  const pages=m.pages||1
  const xmp=m.xmpAsString || m.xmp?.toString('utf8') || ''
  const panoramic=hasPanorama(xmp)
  return {width,height,pages,format:m.format,animated:pages>1&&['gif','webp'].includes(m.format),
    panorama:panoramic?'confirmed':height&&width>=2*height?'wide':''}
}

export function pageOptions(page=0){
  if(!Number.isSafeInteger(page)||page<0||page>100000)throw Error('选择的帧或页无效')
  return {page,pages:1,failOn:'error'}
}

// Keep all operations on the original file, including image references, on
// one decode path. Only BMP needs a separate raster before entering Sharp.
export async function imageInput(source,page=0){
  const options=pageOptions(page)
  const bmp=await readBitmap(source,{pixels:true,page})
  if(!bmp)return sharp(source,options)
  return sharp(bmp.data,{raw:{width:bmp.width,height:bmp.height,channels:4}})
}

// Metadata alone can succeed on truncated pixels. Decode just the first frame.
// If the decoder fails, distinguish a bad image from a file that became unreadable.
export async function frameFailure(path,collect){
  try{
    const pixels=await sharp(path,pageOptions()).resize(32,32,{fit:'inside',withoutEnlargement:true}).toColourspace('srgb').ensureAlpha().raw().toBuffer()
    if(collect){
      // Reuse the existing decode check. One coarse dominant colour per
      // original, avoiding both another scan and any pixel data in the cache.
      const bins=new Map()
      let top=0,winner
      for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>96){
        const k=(pixels[i]>>5)*64+(pixels[i+1]>>5)*8+(pixels[i+2]>>5)
        const n=(bins.get(k)||0)+1
        bins.set(k,n)
        if(n>top){top=n;winner=k}
      }
      if(top)collect('#'+[6,3,0].map(s=>((winner>>s&7)*32+16).toString(16).padStart(2,'0')).join(''))
    }
    return null
  }catch(error){
    if(/pixel limit|out of memory|unable to allocate|input\/output error/i.test(error.message))return 'readFailed'
    try{
      return await readBitmap(path)?null:'corrupted'
    }catch(e){
      if(e.code==='BMP_INVALID')return 'corrupted'
      return ['ENOENT','ENOTDIR'].includes(e.code)?'missing':'readFailed'
    }
  }
}
