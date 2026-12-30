import {gzipSync,gunzipSync} from 'node:zlib'
import {parseProject} from '../studio.js'
import {randomUUID} from 'node:crypto'
import {draftVersion,sourceSignature,trackDrafts,validExports} from './progress.mjs'

const chunk=384*1024
export const statePath=({kind,id})=>{
  if(kind==='draft'&&Number.isSafeInteger(id)&&id>0)return 'drafts/'+id+'.gz'
  if(['outfits','styles','studio','recovery'].includes(kind)&&id===undefined)return 'state/'+kind+'.gz'
  throw Error('无效的编辑数据')
}

export function readState(buffer,kind){
  try{
    const doc=JSON.parse(gunzipSync(buffer,{maxOutputLength:64*1024*1024}))
    if(doc.v!==1||!doc.value)throw Error()
    const v=doc.value
    if(kind==='draft'){
      if(!v.now?.params||!Array.isArray(v.past)||!Array.isArray(v.future)||!Array.isArray(v.masks)||
        v.past.length+v.future.length>60)throw Error()
    }else if(kind==='exports'){
      if(!validExports(v))throw Error()
    }else if(kind==='outfits'){
      if(!Array.isArray(v.rules)||!v.names||typeof v.names!=='object')throw Error()
    }else if(!Array.isArray(v)||v.some(x=>!x||typeof x.id!=='string'||typeof x.name!=='string'))throw Error()
    if(kind==='recovery')for(const item of v){
      if(!item.id||!Number.isSafeInteger(item.time)||typeof item.stamp!=='string'||parseProject(item.project).template)throw Error()
    }
    return doc
  }catch{throw Error('无法校验编辑数据，原有记录未被覆盖')}
}

export function registerState({register,files,fileFor,storeBuffer}){
  const uploads=new Map()
  // Merge one editing session at a time inside the host's serialized state queue.
  async function updateRecovery(item,remove=false){
    const path=statePath({kind:'recovery'})
    const rows=await files.stat(path)?readState(Buffer.from(await files.readBase64(path),'base64'),'recovery').value:[]
    const current=rows.find(r=>r.id===item.id)
    if(remove&&!current)return
    if(current&&item.expected!==current.stamp)throw Error('该暂存已在其他窗口更新，请重新打开暂存管理')
    if(!current&&!remove&&item.expected)throw Error('该暂存已被移除，请另存当前作品')
    const rest=rows.filter(r=>r.id!==item.id)
    if(!remove){
      const {id,name,project,time,stamp}=item
      rest.unshift({id,name,project,time,stamp})
    }
    const json=JSON.stringify({v:1,value:rest})
    if(Buffer.byteLength(json)>64*1024**2)throw Error('工坊暂存空间不足，请先另存项目并清理旧暂存')
    const zipped=gzipSync(json,{level:3})
    if(zipped.length>8*1024**2)throw Error('工坊暂存空间不足，请先另存项目并清理旧暂存')
    await files.writeBase64(path,zipped.toString('base64'))
  }
  register('dropRecovery',async({id,stamp})=>{
    if(!id||typeof stamp!=='string')throw Error('请选择有效的暂存记录')
    await updateRecovery({id,expected:stamp},true)
    return true
  })
  const progress=trackDrafts({register,files,fileFor,readState})
  register('hasWork',async()=>{
    for(const name of ['studio','styles','outfits','recovery','exports']){
      if(await files.stat('state/'+name+'.gz'))return true
    }
    return (await files.list('drafts')).some(f=>/^drafts\/[1-9]\d*\.gz$/.test(f.path))
  })
  register('stateRead',async key=>{
    const path=statePath(key)
    let signature
    if(key.kind==='draft'){
      signature=await sourceSignature(await fileFor(key.id))
    }
    if(!await files.stat(path))return {signature}
    const buffer=Buffer.from(await files.readBase64(path),'base64')
    readState(buffer,key.kind)
    return {token:storeBuffer(buffer),bytes:buffer.length,signature,version:key.kind==='draft'?draftVersion(buffer):undefined}
  })
  register('stateWrite',async({kind,id,token,offset,bytes,data,batch,expected})=>{
    const path=statePath({kind,id})
    if(!Number.isSafeInteger(bytes)||bytes<1||bytes>8*1024*1024||typeof data!=='string'||data.length>chunk*4/3)
      throw Error('保存内容超出限制')
    const part=Buffer.from(data,'base64')
    if(!Number.isSafeInteger(offset)||offset<0||offset>=bytes||part.length!==Math.min(chunk,bytes-offset))
      throw Error('数据分块长度无效')
    if(offset===0&&!token){
      for(const [k,v] of uploads)if(Date.now()-v.at>60000)uploads.delete(k)
      if(uploads.size>=4)throw Error('请等待正在保存的草稿')
      token=randomUUID()
      uploads.set(token,{path,bytes,offset:0,parts:[],at:Date.now(),batch,expected})
    }
    const pending=uploads.get(token)
    if(!pending||pending.path!==path||pending.bytes!==bytes||pending.offset!==offset)
      throw Error('数据分块顺序无效，请重试')
    pending.parts.push(part)
    pending.offset+=part.length
    pending.at=Date.now()
    if(pending.offset<bytes)return token
    uploads.delete(token)
    // The host atomically replaces the target on writeBase64.
    const buffer=Buffer.concat(pending.parts)
    const doc=readState(buffer,kind)
    if(kind==='recovery'){
      if(doc.value.length!==1)throw Error('请单独暂存每份作品')
      await updateRecovery(doc.value[0])
    }else if(pending.batch&&kind==='draft')await progress.writeBatch(id,pending.batch,pending.expected,doc,buffer)
    else await files.writeBase64(path,buffer.toString('base64'))
    if(kind==='draft')progress.changed(id,true)
    return true
  })
  register('abortUpload',({token})=>uploads.delete(token))
  register('discardDraft',async({id})=>{
    const path=statePath({kind:'draft',id})
    for(const [k,v] of uploads)if(v.path===path)uploads.delete(k)
    await files.remove(path)
    progress.changed(id,false)
    return true
  })
  register('clearDrafts',async()=>{
    for(const [k,v] of uploads)if(v.path.startsWith('drafts/'))uploads.delete(k)
    await files.remove('drafts')
    await progress.clear()
    return true
  })
  return ()=>{uploads.clear();progress.invalidate()}
}
