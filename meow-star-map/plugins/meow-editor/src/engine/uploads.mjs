import {randomUUID} from 'node:crypto'
import {maxArchive} from './archive.mjs'
import {maxAudio} from '../timeline.js'

// Transfer archives and generated artwork without sending paths across the host boundary.
const limits={archive:maxArchive,art:48*1024**2,overlay:16*1024**2,sequence:32*1024**2,music:maxAudio,layers:96*1024**2}
export function userUploads(register){
  const items=new Map()
  function expire(){
    for(const [key,v] of items)if(Date.now()-v.at>1800000)items.delete(key)
  }
  function take(key,kind){
    const u=items.get(key)
    if(!u||u.kind!==kind||!u.buffer)throw Error('临时数据已失效，请重新选择文件')
    u.at=Date.now()
    return u.buffer
  }
  register('transfer',({kind,offset,data,bytes,token})=>{
    expire()
    if(!Object.hasOwn(limits,kind)||!Number.isSafeInteger(bytes)||bytes<1||bytes>limits[kind])throw Error('文件超出允许大小')
    if(typeof data!=='string'||data.length>524288)throw Error('数据分块无效')
    const part=Buffer.from(data,'base64')
    if(!Number.isSafeInteger(offset)||offset<0||offset>=bytes||part.length!==Math.min(384*1024,bytes-offset))throw Error('数据传输不完整')
    if(offset===0&&!token){
      if(items.size>=6||[...items.values()].reduce((n,item)=>n+item.bytes,bytes)>maxArchive*1.5)throw Error('请先关闭其他导入任务')
      token=randomUUID()
      items.set(token,{kind,bytes,offset,parts:[]})
    }
    const u=items.get(token)
    if(!u||u.kind!==kind||u.offset!==offset||u.bytes!==bytes)throw Error('数据传输顺序无效')
    u.parts.push(part);u.at=Date.now();u.offset+=part.length
    if(u.offset===bytes){u.buffer=Buffer.concat(u.parts);delete u.parts}
    return token
  })
  register('releaseTransfer',({token})=>items.delete(token))
  return {take,expire,clear:()=>items.clear()}
}
