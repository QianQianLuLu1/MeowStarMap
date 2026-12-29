import {open} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {pipeline} from 'node:stream/promises'
import {ffmpeg} from './video.mjs'

const invalid=()=>Object.assign(Error('BMP 文件损坏或格式不受支持'),{code:'BMP_INVALID'})
const unavailable=message=>Object.assign(Error(message),{code:'BMP_UNAVAILABLE'})

// Read dimensions before starting a decoder. Even a compressed BMP can claim a
// very large raster. Match Sharp's default pixel limit and check padded rows.
function dimensions(header,size){
  if(header.length<26)throw invalid()
  const length=header.readUInt32LE(2),offset=header.readUInt32LE(10),dib=header.readUInt32LE(14)
  const core=dib===12
  if((!core&&(dib<40||header.length<54))||offset<14+dib||offset>=size||length>size)throw invalid()
  const width=core?header.readUInt16LE(18):header.readInt32LE(18)
  const height=core?header.readUInt16LE(20):Math.abs(header.readInt32LE(22))
  const bits=header.readUInt16LE(core?24:28)
  if(width<1||!height||header.readUInt16LE(core?22:26)!==1||![1,4,8,16,24,32].includes(bits))throw invalid()
  if(width*height>0x3fff**2||size>2**30)throw unavailable('BMP 文件过大，无法安全读取')
  const compression=core?0:header.readUInt32LE(30)
  if(bits<=8){
    const colors=core?2**bits:header.readUInt32LE(46)||2**bits
    if(colors>2**bits||offset<14+dib+colors*(core?3:4))throw invalid()
  }
  if(compression===1||compression===2){
    if(bits!==(compression===1?8:4)||header.readInt32LE(22)<0)throw invalid()
    const bytes=header.readUInt32LE(34)
    const end=bytes?offset+bytes:length||size
    if(end<=offset||end>(length||size))throw invalid()
    return {width,height,rle:{offset,end,bits}}
  }
  if([0,3,6].includes(compression)){
    const stride=Math.ceil(width*bits/32)*4
    const end=offset+stride*height
    if(end>(length||size))throw invalid()
    if(compression!==0){
      if(![16,32].includes(bits)||![40,52,56,108,124].includes(dib))throw invalid()
      const alpha=dib>=56||compression===6
      const required=alpha?70:66
      if(offset<required||header.length<required)throw invalid()
      let used=0
      const channels=Array.from({length:4},(_,i)=>{
        const mask=i===3&&!alpha?0:header.readUInt32LE(54+4*i)
        if(!mask&&i===3&&compression!==6)return ()=>255
        if(!mask||mask>=2**bits||(mask&used))throw invalid()
        used|=mask
        const shift=31-Math.clz32(mask&-mask),max=mask>>>shift
        if(max&(max+1))throw invalid()
        return value=>Math.round(((value&mask)>>>shift)*255/max)
      })
      return {width,height,fields:{channels,offset,end,stride,bits,topDown:header.readInt32LE(22)<0}}
    }
  }else throw invalid()
  return {width,height}
}

// Some decoders fill missing RLE rows with black. Check the command boundaries
// while streaming input, including literal padding, cursor moves and the end.
async function* checkedRuns(input,{width,height,rle:{offset,end,bits}}){
  let at=0,x=0,y=0,finished=false,tail=Buffer.alloc(0)
  for await(const chunk of input){
    if(!finished&&at<end&&at+chunk.length>offset){
      const part=chunk.subarray(Math.max(0,offset-at),end-at)
      const bytes=tail.length?Buffer.concat([tail,part]):part
      let i=0
      while(i+2<=bytes.length){
        const count=bytes[i],value=bytes[i+1]
        const size=count?2:value===2?4:value>2?2+2*Math.ceil(value*bits/16):2
        if(i+size>bytes.length)break
        if(!count&&value===1){finished=true;break}
        if(y>=height)throw invalid()
        if(count)x+=count
        else if(value===0){x=0;y++}
        else if(value===2){x+=bytes[i+2];y+=bytes[i+3];if(y>=height)throw invalid()}
        else x+=value
        if(x>width)throw invalid()
        i+=size
      }
      tail=bytes.subarray(i)
    }
    at+=chunk.length
    if(at>=end&&!finished)throw invalid()
    yield chunk
  }
  if(!finished||at<end)throw invalid()
}

// FFmpeg treats all-zero alpha as unused even with an explicit alpha mask.
// Read BI_BITFIELDS / BI_ALPHABITFIELDS in padded rows, keeping the masks.
async function decodeFields(input,{width,height,fields},pixels){
  const {channels:[red,green,blue,alpha],stride,bits,topDown}=fields
  const output=pixels?Buffer.allocUnsafe(width*height*4):null
  const step=bits/8
  let count=0,tail=Buffer.alloc(0)
  for await(const chunk of input){
    const block=tail.length?Buffer.concat([tail,chunk]):chunk
    // Even an extremely wide row only needs up to three bytes of carry.
    const complete=block.length-block.length%4
    if(pixels)for(let start=0;start<complete;){
      const y=Math.floor((count+start)/stride),skip=(count+start)%stride
      const limit=Math.min(complete,start+width*step-skip)
      let dest=((topDown?y:height-1-y)*width+skip/step)*4
      for(let i=start;i<limit;i+=step){
        const value=bits===16?block.readUInt16LE(i):block.readUInt32LE(i)
        output[dest++]=red(value)
        output[dest++]=green(value)
        output[dest++]=blue(value)
        output[dest++]=alpha(value)
      }
      start+=stride-skip
    }
    count+=complete
    tail=block.subarray(complete)
  }
  if(count!==stride*height||tail.length)throw invalid()
  return output
}

// Some older writers leave bfSize at zero. Supply the actual length to the
// image2pipe demuxer without changing the original file or caller's buffer.
async function* withLength(input,size){
  const prefix=Buffer.alloc(6)
  prefix.write('BM')
  prefix.writeUInt32LE(size,2)
  yield prefix
  yield* input
}

// The packaged libvips has no BMP loader. Only the local input pipe is
// available to FFmpeg, so filenames (including % sequences) are never parsed.
async function decode(input,meta,pixels){
  const length=pixels?meta.width*meta.height*4:4
  const output=Buffer.allocUnsafe(length)
  const child=spawn(ffmpeg,['-nostdin','-xerror','-loglevel','error','-protocol_whitelist','pipe',
    '-f','image2pipe','-vcodec','bmp','-i','pipe:0','-frames:v','1',...(pixels?[]:['-vf','scale=1:1']),
    '-pix_fmt','rgba','-f','rawvideo','pipe:1'],{windowsHide:true,timeout:20000})
  const done=new Promise(resolve=>{
    child.once('error',()=>resolve(null))
    child.once('close',resolve)
  })
  let bytes=0,error=''
  child.stderr.on('data',part=>{error=(error+part).slice(-512)})
  child.stdout.on('data',part=>{
    if(bytes+part.length<=length)part.copy(output,bytes)
    else child.kill()
    bytes+=part.length
  })
  try{
    await pipeline(input,child.stdin)
  }catch(e){
    if(!['EPIPE','ERR_STREAM_PREMATURE_CLOSE'].includes(e.code)){
      child.kill()
      await done
      if(e.code==='BMP_INVALID')throw e
      throw unavailable('无法读取 BMP 文件')
    }
  }
  const code=await done
  if(code===null||/out of memory|cannot allocate/i.test(error))throw unavailable('BMP 解码超时或资源不足')
  if(code!==0||bytes!==length)throw invalid()
  return output
}

export async function readBitmap(source,{pixels=false,page=0}={}){
  // A Buffer crossing a worker_threads boundary arrives as a Uint8Array.
  if(ArrayBuffer.isView(source))source=Buffer.from(source.buffer,source.byteOffset,source.byteLength)
  const file=Buffer.isBuffer(source)?null:await open(source,'r')
  try{
    const head=file?Buffer.alloc(70):source
    const n=file?(await file.read(head,0,head.length,0)).bytesRead:source.length
    if(n<2||head[0]!==0x42||head[1]!==0x4d)return null
    if(page!==0)throw Error('所选帧或页超出范围')
    const size=file?(await file.stat()).size:source.length
    const {width,height,fields,rle}=dimensions(head.subarray(0,n),size)
    const meta={width,height}
    const replaceSize=!fields&&!head.readUInt32LE(2)
    const start=fields?.offset??(replaceSize?6:0),end=fields?.end??size
    let input=file?file.createReadStream({start,end:end-1,autoClose:false}):[source.subarray(start,end)]
    if(replaceSize)input=withLength(input,size)
    if(rle)input=checkedRuns(input,{...meta,rle})
    const data=fields?await decodeFields(input,{...meta,fields},pixels):await decode(input,meta,pixels)
    if(pixels)return {...meta,data}
    return meta
  }finally{await file?.close()}
}
