import {spawn} from 'node:child_process'
import {extname} from 'node:path'
import {playLayers} from '../timeline.js'
import {applyEffects} from '../effects.js'
import {formats,ffmpeg} from './video.mjs'

// One bounded reader per visible clip. Keep native decoders in external
// processes, so the host can unload the plugin after a cancellation.
function decoder(path,fmt,w,h,fit,clip,signal){
  const video=!!clip
  const scale=fit==='cover'?'increase,crop='+w+':'+h:'decrease,format=rgba,pad='+w+':'+h+':(ow-iw)/2:(oh-ih)/2:color=black@0'
  const rate=clip?.rate||1
  const graph=(video?'setpts=(PTS-STARTPTS)/'+rate+',fps=30,':'')+
    'scale='+w+':'+h+':force_original_aspect_ratio='+scale+',setsar=1,format=rgba'
  const args=['-nostdin','-xerror','-loglevel','error','-protocol_whitelist','file','-threads','1',
    ...(video?['-ss',(clip.start/1000).toFixed(3)]:[]),'-f',fmt,'-i',path,'-map','0:v:0','-an','-vf',graph,
    '-threads','1','-vsync','0','-pix_fmt','rgba','-f','rawvideo','pipe:1']
  const child=spawn(ffmpeg,args,{stdio:['ignore','pipe','pipe'],windowsHide:true,shell:false})
  let reason='',pending,offset=0,ended=false,seen=false
  const abort=()=>child.kill()
  signal.addEventListener('abort',abort,{once:true})
  const stopped=new Promise(resolve=>{
    child.on('error',()=>resolve(-1))
    child.on('exit',resolve)
  }).finally(()=>signal.removeEventListener('abort',abort))
  child.stderr.on('data',chunk=>{reason=(reason+chunk).slice(-300)})
  const stream=child.stdout[Symbol.asyncIterator]()
  const pixels=Buffer.allocUnsafe(w*h*4)
  async function next(){
    signal.throwIfAborted()
    if(ended||!video&&seen)return pixels
    let used=0
    while(used<pixels.length){
      if(!pending||offset===pending.length){
        const r=await stream.next()
        signal.throwIfAborted()
        if(r.done){
          ended=true
          const code=await stopped
          if(used||code!==0||!seen)throw Error('无法解码工坊画面，请检查视频编码、时长和素材',{cause:reason})
          // Some codecs end less than one frame short of the nominal duration.
          return pixels
        }
        pending=r.value;offset=0
      }
      const amount=Math.min(pending.length-offset,pixels.length-used)
      pending.copy(pixels,used,offset,offset+amount)
      offset+=amount;used+=amount
    }
    seen=true
    return pixels
  }
  return {next,close:async()=>{
    if(child.exitCode===null)abort()
    // When an in-point is followed by a short cut most decoder output remains unread.
    // An async iterator pauses stdout, so release that pipe before waiting for exit.
    child.stdout.destroy()
    await stopped
  }}
}
const normal={x:.5,y:.5,scale:1,rotation:0,opacity:1}
function paint(base,src,w,h,{pose=normal,opacity=1,clipRight=0},opaque=false){
  if(opacity<=0||clipRight>=1)return
  const {x,y,scale,rotation}=pose
  const angle=-rotation*Math.PI/180
  const cx=x*w,cy=y*h,cs=Math.cos(angle),sn=Math.sin(angle)
  const a=cs/scale,b=sn/scale
  const rw=scale*(Math.abs(cs*w)+Math.abs(sn*h))*.5,rh=scale*(Math.abs(sn*w)+Math.abs(cs*h))*.5
  const x0=Math.max(0,Math.floor(cx-rw)),x1=Math.min(w,Math.ceil(cx+rw))
  const y0=Math.max(0,Math.floor(cy-rh)),y1=Math.min(h,Math.ceil(cy+rh))
  const limit=w*(1-clipRight)
  if(x===.5&&y===.5&&rotation===0&&scale===1&&opacity===1&&opaque&&clipRight===0){
    src.copy(base)
    return
  }
  for(let j=y0;j<y1;j++){
    let u=a*(x0+.5-cx)-b*(j+.5-cy)+w/2
    let v=b*(x0+.5-cx)+a*(j+.5-cy)+h/2
    for(let i=(j*w+x0)*4,end=i+(x1-x0)*4;i<end;i+=4,u+=a,v+=b){
      if(u<0||u>=limit||v<0||v>=h)continue
      const k=((v|0)*w+(u|0))*4
      const alpha=opacity*src[k+3]/255
      if(alpha<=0)continue
      if(alpha>=1){base[i]=src[k];base[i+1]=src[k+1];base[i+2]=src[k+2];continue}
      for(let c=0;c<3;c++)base[i+c]=Math.round(base[i+c]*(1-alpha)+src[k+c]*alpha)
    }
  }
}
export function checkedInk(layers,ink,w,h){
  let offset=0
  const blocks=layers.map(({bytes,start,end})=>{
    if(!Buffer.isBuffer(ink)||!Number.isSafeInteger(bytes)||bytes<33||bytes>16*1024**2||offset+bytes>ink.length||
      !Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>86400000)
      throw Error('定时图层数据无效')
    const buffer=ink.subarray(offset,offset+=bytes)
    if(!buffer.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||buffer.readUInt32BE(16)!==w||buffer.readUInt32BE(20)!==h)
      throw Error('定时图层尺寸或格式错误')
    return {start,end,buffer}
  })
  if(offset!==(ink?.length||0))throw Error('定时图层长度无效')
  return blocks
}
export async function* movieFrames({layout,width:w,height:h,fit,photos,blocks,effects,progress,save},signal){
  const running=new Map()
  const frame=Buffer.alloc(w*h*4)
  let lastBlock,art
  async function get(row){
    const key=row.lane+'-'+row.i
    if(!running.has(key)){
      const path=row.video?row.source.filePath:photos.get(row.clip.source)
      const format=row.video?formats[extname(path).toLowerCase()]:'image2'
      if(!format)throw Error('叠加视频格式暂不支持')
      running.set(key,{until:row.from+row.frames,reader:decoder(path,format,w,h,row.lane==='main'?fit:'contain',row.video?row.clip:null,signal)})
    }
    return running.get(key).reader.next()
  }
  try{
    for(let i=0;i<layout.frames;i++){
      signal.throwIfAborted()
      for(const [key,value] of running)if(value.until<=i){await value.reader.close();running.delete(key)}
      const time=Math.round(i*1000/30)
      const layers=playLayers(layout,time)
      const first=layers[0]
      const white=first&&((first.transitionIn==='dip'&&i-first.from<first.inDip)||
        (first.clip.transition==='dip'&&first.frames-(i-first.from)<=first.dip))
      frame.fill(white?255:Buffer.from([0,0,0,255]))
      for(const row of layers){
        if(row.track.hidden)continue
        const source=await get(row)
        paint(frame,source,w,h,row,row.video&&row.lane==='main'&&fit==='cover')
      }
      if(effects.length)applyEffects(frame,w,h,effects,time)
      const current=blocks.find(s=>time>=s.start&&time<s.end)
      if(current!==lastBlock){
        lastBlock=current
        art=null
        if(current){
          const file=await save('layer'+i+'.png',current.buffer)
          const reader=decoder(file,'image2',w,h,'contain',null,signal)
          try{art=await reader.next()}finally{await reader.close()}
        }
      }
      if(art)paint(frame,art,w,h,{})
      if(i%6===0||i+1===layout.frames)progress?.({done:i+1,total:layout.frames})
      yield frame
    }
  }finally{await Promise.all([...running.values()].map(r=>r.reader.close()))}
}
