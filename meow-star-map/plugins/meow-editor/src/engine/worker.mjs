import {parentPort} from 'node:worker_threads'
import {stat,open} from 'node:fs/promises'
import {gamePhoto} from '../game.js'
import {animation,frameInfo} from './animation.mjs'
import sharp from 'sharp'
import exifr from 'exifr'
import {fileDigest,imageSignature} from './discovery.mjs'
import {processImage,previewGeometryCache,analyzeImage,palette,subjectAction} from './image.mjs'
import {prepareRepairs} from './repair.mjs'
import {inspectImage,frameFailure} from './inspect.mjs'
import {aggregate} from './insights.mjs'
sharp.cache({memory:64,files:0,items:60})
sharp.concurrency(3)

// The library record can lag behind the disk. Reject changes during either read.
async function fileVersion(path){
  const {ino,size,mtimeNs}=await stat(path,{bigint:true})
  return [ino,size,mtimeNs].join('|')
}
// EXIF lives at the head of the file. Read a bounded prefix and close the handle
// explicitly: exifr's chunked reader leaks its FileHandle on newer Node runtimes,
// where a handle finalized by GC terminates the process.
async function gpsFromHead(path){
  const handle=await open(path,'r')
  try{
    const {size}=await handle.stat()
    const length=Math.min(size,512*1024)
    const buffer=Buffer.alloc(length)
    await handle.read(buffer,0,length,0)
    return await exifr.gps(buffer)
  }finally{await handle.close()}
}
const previewGeometry=previewGeometryCache(fileVersion)
async function scanImage(kind,path){
  if(kind==='faces')return subjectAction('faces',{path})
  if(kind==='inspect')return inspectImage(path)
  const version=await fileVersion(path)
  const result=await (kind==='duplicate'?fileDigest(path):imageSignature(path))
  if(version!==await fileVersion(path))throw Error('扫描期间文件已发生变化')
  return {...result,version}
}

async function run(type,data,progress){
  if(type==='animation')return animation(data,progress)
  if(type==='frames')return frameInfo(data.path)
  if(type==='art'){
    const image=sharp(data.buffer,{limitInputPixels:64*1024*1024,failOn:'error'})
    const {format,width,height,pages}=await image.metadata()
    if(!['jpeg','png','webp'].includes(format)||format!==data.format||pages>1)throw Error('作品格式不匹配')
    await image.resize(2,2,{fit:'inside'}).raw().toBuffer()
    return {format,width,height}
  }
  if(type==='repair')return prepareRepairs(data.path,data.params,data.previous)
  if(type==='scan'){
    const rows=[]
    for(const {id,path} of data.items){
      if(!path){rows.push({id,failed:true});continue}
      try{
        const result=await scanImage(data.kind,path)
        rows.push({id,...result})
      }catch{rows.push({id,failed:true})}
    }
    return rows
  }
  if(['refine','segment','faces'].includes(type))return subjectAction(type,data)
  if(type==='analyze')return analyzeImage(data)
  if(type==='palette')return palette(data)
  if(type==='sample'){
    const {x,y,buffer}=data
    const img=sharp(buffer)
    const {width,height}=await img.metadata()
    const pixel=(v,size)=> Math.round(Math.min(1,Math.max(0,v))*(size-1))
    const rgb=await img.extract({left:pixel(x,width),top:pixel(y,height),width:1,height:1}).removeAlpha().toColourspace('srgb').raw().toBuffer()
    return '#'+rgb.toString('hex').toUpperCase()
  }
  if(type==='aggregate')return aggregate(data.rows||data,data.skipped)
  if(type==='gps'){
    const rows=[],skipped={missing:0,corrupted:0,readFailed:0}
    for(const row of data){
      if(row.file.fileType==='image'){
        const failure=await frameFailure(row.path,tone=>{row.tone=tone})
        if(failure){skipped[failure]++;continue}
      }
      row.decoded=gamePhoto(row.decoded)
      if(row.file.fileType==='image' && !row.decoded && row.path){
        try{
          const g=await gpsFromHead(row.path)
          if(Number.isFinite(g?.latitude)&&Number.isFinite(g?.longitude))row.gps=g
        }catch{}
      }
      delete row.path
      rows.push(row)
    }
    return {rows,skipped}
  }
  if(type==='preview'||type==='render')return processImage({...data,preview:type==='preview'},previewGeometry)
  throw Error('任务类型无效')
}
const channel=parentPort||process
if(!parentPort)process.once('disconnect',()=>process.exit(0))
channel.on('message',async ({type,data,id})=>{
  try{
    const value=await run(type,data,progress=>parentPort?parentPort.postMessage({id,progress}):process.send({id,progress}))
    if(!parentPort){process.send({id,value});return}
    const buf=value?.buffer
    if(Buffer.isBuffer(buf)&&buf.buffer.byteLength===buf.length&&buf.length>16384){
      parentPort.postMessage({id,value},[buf.buffer])
    }else parentPort.postMessage({id,value})
  }catch(e){
    const message={id,error:e.message||'处理失败'}
    if(parentPort)parentPort.postMessage(message)
    else if(process.connected)process.send(message)
  }
})
