import {createHash} from 'node:crypto'
import {validTrack} from '../timeline.js'
import {readState} from './state.mjs'

const piece=4*1024**2
const root='music'
const pathFor=track=>{
  if(!validTrack(track))throw Error('配乐引用无效')
  return root+'/'+track.key
}
const digest=buffer=>createHash('sha256').update(buffer).digest('hex')
const matches=(buffer,ext)=>{
  const magic=buffer.toString('ascii',0,4)
  if(ext==='mp3')return magic.startsWith('ID3')||buffer[0]===255&&(buffer[1]&224)===224
  if(ext==='flac')return magic==='fLaC'
  if(ext==='wav')return magic==='RIFF'&&buffer.toString('ascii',8,12)==='WAVE'
  return buffer.toString('ascii',4,8)==='ftyp'
}
export function localMusic({register,files,uploads,storeBuffer}){
  async function load(track,signal){
    const dir=pathFor(track)
    const parts=[]
    try{
      if(!await files.stat(dir+'/complete'))throw Error()
      for(let i=0;i*piece<track.size;i++){
        signal?.throwIfAborted()
        parts.push(Buffer.from(await files.readBase64(dir+'/'+i+'.part'),'base64'))
      }
      const data=Buffer.concat(parts)
      if(data.length!==track.size||digest(data)!==track.key||!matches(data,track.extension))throw Error()
      return data
    }catch{
      signal?.throwIfAborted()
      throw Error('找不到本机配乐或文件不完整，请重新导入或移除配乐')
    }
  }
  register('musicSave',async({name,token})=>{
    const buffer=uploads.take(token,'music')
    const track={name:String(name).slice(-180),key:digest(buffer),size:buffer.length,extension:String(name).split('.').at(-1).toLowerCase()}
    const dir=pathFor(track)
    if(!matches(buffer,track.extension))throw Error('请检查音频文件的格式和内容')
    if(await files.stat(dir+'/complete')){
      try{await load(track);return track}catch{/* Repair a corrupted local copy from the selected file. */}
    }
    try{
      for(let i=0;i*piece<buffer.length;i++)
        await files.writeBase64(dir+'/'+i+'.part',buffer.subarray(i*piece,(i+1)*piece).toString('base64'))
      await files.writeBase64(dir+'/complete',Buffer.from(track.key).toString('base64'))
      return track
    }catch(error){await files.remove(dir).catch(()=>{});throw error}
  })
  register('musicOpen',async({track})=>{
    const data=await load(track)
    return {token:storeBuffer(data),bytes:data.length}
  })
  register('musicClean',async({track})=>{
    const keep=new Set()
    if(validTrack(track))keep.add(track.key)
    const state='state/studio.gz'
    if(await files.stat(state)){
      const projects=readState(Buffer.from(await files.readBase64(state),'base64'),'studio').value
      for(const p of projects)if(p.timeline?.track?.key)keep.add(p.timeline.track.key)
    }
    if(await files.stat('state/recovery.gz')){
      const data=await files.readBase64('state/recovery.gz')
      const snapshots=readState(Buffer.from(data,'base64'),'recovery').value
      for(const row of snapshots)if(row.project.timeline?.track)keep.add(row.project.timeline.track.key)
    }
    const entries=await files.list(root)
    let count=0
    for(const item of entries){
      if(item.type!=='directory'||!/^[a-f0-9]{64}$/.test(item.name)||keep.has(item.name))continue
      await files.remove(root+'/'+item.name)
      count++
    }
    return {count}
  })
  return load
}
