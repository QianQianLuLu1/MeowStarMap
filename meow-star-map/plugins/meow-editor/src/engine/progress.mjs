import {createHash,randomUUID} from 'node:crypto'
import {stat} from 'node:fs/promises'
import {gzipSync} from 'node:zlib'
import {startingRecipe} from '../recipe.js'

const validId=id=>Number.isSafeInteger(id)&&id>0
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const batchDir='state/batch'
const pointer=batchDir+'/current.json'
export const exportsPath='state/exports.gz'
const draftPath=id=>'drafts/'+id+'.gz'
export const draftVersion=bytes=>bytes?digest(bytes):null
export async function sourceSignature(f){
  const {size,mtimeMs,ino}=await stat(f.filePath)
  return [size,mtimeMs,ino,f.sha256||''].join('|')
}
export function validExports(rows){
  if(!Array.isArray(rows)||rows.length>100000)return false
  const ids=new Set()
  for(const r of rows){
    if(!validId(r?.id)||ids.has(r.id)||Object.keys(r).some(k=>!['id','signature','revision'].includes(k))||
      typeof r.signature!=='string'||!/^[a-f0-9]{64}$/.test(r.signature)||
      typeof r.revision!=='string'||!/^(?:original|[a-f0-9]{64})$/.test(r.revision))return false
    ids.add(r.id)
  }
  return true
}
// Only the selected recipe matters. Masks and strokes are interned across the
// entire undo tree, so their numeric positions alone are not a content key.
export function progressRevision(value,file){
  if(!value)return 'original'
  const {now,masks,assets=[]}=value
  const base=startingRecipe({...file,fileName:file.fileName||''})
  const params={...base.params,...now.params}
  for(const key of ['local','erasures','portraits','effects'])if(!params[key]?.length)delete params[key]
  for(const key of ['curves','hsl'])if(!Object.keys(params[key]||{}).length)delete params[key]
  if(!params.matchSkin)delete params.matchSkin
  if(!params.matchLight)delete params.matchLight
  if(params.presetStrength===0)params.preset='none'
  if(params.preset==='none')delete params.presetStrength
  if(params.output==null)delete params.output
  if(params.crop==null)delete params.crop
  const normalize=recipe=>JSON.stringify(recipe,(_,x)=>{
    if(!x||typeof x!=='object'||Array.isArray(x))return x
    return Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]]))
  })
  const normalized=normalize({...base,...now,params,video:{...base.video,...now.video}})
  if(normalized===normalize(base))return 'original'
  const hash=createHash('sha256').update(normalized)
  const add=layer=>{
    if(layer.matte)hash.update(JSON.stringify(masks[layer.matte.data]??null))
    if(layer.strokeId!=null)hash.update(JSON.stringify(assets[layer.strokeId]??null))
  }
  add(params)
  for(const layer of [...(params.local||[]),...(params.erasures||[])])add(layer)
  return hash.digest('hex')
}

export function trackDrafts({files,fileFor,register,readState}){
  const read=async path=>Buffer.from(await files.readBase64(path),'base64')
  const get=async path=>await files.stat(path)?read(path):null
  const put=(path,buf)=>files.writeBase64(path,buf.toString('base64'))
  const json=async path=>JSON.parse(await read(path))
  const save=(path,item)=>put(path,Buffer.from(JSON.stringify(item)))
  const remove=path=>files.remove(path).catch(()=>{})
  const cache=new Map()
  let draftIds,exported,batch
  function invalidate(){
    cache.clear();draftIds=null;exported=null;batch=null
  }
  function changed(id,exists){
    cache.delete(id)
    if(exists)draftIds?.add(id)
    else draftIds?.delete(id)
  }
  async function exportsIndex(){
    if(!exported){
      const data=await get(exportsPath)
      const rows=data?readState(data,'exports').value:[]
      exported=new Map(rows.map(r=>[r.id,r]))
    }
    return exported
  }
  async function revision(id,file){
    if(cache.has(id))return cache.get(id)
    const data=await get(draftPath(id))
    if(!data)return {revision:'original'}
    const doc=readState(data,'draft')
    const snapshot={revision:progressRevision(doc.value,file),signature:doc.signature}
    cache.set(id,snapshot)
    return snapshot
  }
  register('progressPage',async({ids})=>{
    if(!Array.isArray(ids)||ids.length>256||!ids.every(validId))throw Error('无效的编辑进度请求')
    if(!draftIds){
      const items=await files.list('drafts')
      draftIds=new Set(items.map(x=>Number(/^drafts\/([1-9]\d*)\.gz$/.exec(x.path)?.[1])).filter(validId))
    }
    const index=await exportsIndex(),rows=[]
    for(const id of ids){
      const draft=draftIds.has(id),last=index.get(id)
      if(!draft&&!last)continue
      try{
        const file=await fileFor(id),signature=await sourceSignature(file)
        const current=draft?await revision(id,file):{revision:'original'}
        const stale=draft&&current.signature!==signature
        const done=last?.signature===digest(signature)
        rows.push({id,draft,stale,edited:!stale&&current.revision!=='original',
          exported:done,modified:done&&!stale&&current.revision!==last.revision})
      }catch{rows.push({id,draft,stale:true})}
    }
    return rows
  })
  // Capture the draft before rendering. Transient batch overrides are export
  // settings, and must not make an untouched draft look newly modified.
  register('exportBaseline',async({id})=>{
    if(!validId(id))throw Error('无效的媒体编号')
    const file=await fileFor(id),signature=await sourceSignature(file)
    const current=await revision(id,file)
    return {id,signature:digest(signature),revision:current.signature&&signature!==current.signature?'original':current.revision}
  })
  register('recordExport',async row=>{
    if(!validExports([row]))throw Error('导出记录格式无效')
    if(digest(await sourceSignature(await fileFor(row.id)))!==row.signature)throw Error('原件已变化')
    const prev=await exportsIndex(),next=new Map(prev)
    next.set(row.id,row)
    const buffer=gzipSync(JSON.stringify({v:1,value:[...next.values()]}),{level:3})
    if(next.size>100000||buffer.length>8*1024**2)throw Error('导出记录超过存储上限')
    await put(exportsPath,buffer)
    exported=next
    return true
  })

  // Only the latest non-empty batch is retained. Stage its first item with
  // the previous pointer so interruption can be resolved on the next read.
  async function current(){
    const data=await get(pointer)
    if(!data)return null
    const info=JSON.parse(data)
    if(!info.pending)return info.key
    const saved=draftVersion(await get(draftPath(info.pending)))
    const key=saved===info.after?info.key:info.previous
    if(key)await save(pointer,{key})
    else await files.remove(pointer)
    const drop=key===info.key?info.previous:info.key
    if(drop)await remove(batchDir+'/'+drop)
    return key
  }
  register('beginDraftBatch',async()=>{
    await current()
    batch=randomUUID()
    return batch
  })
  async function writeBatch(id,key,expected,doc,buffer){
    if(!batch||batch!==key)throw Error('批次已更换，请重新同步')
    const file=await fileFor(id),path=draftPath(id)
    const before=await get(path),previous=await current()
    if(draftVersion(before)!==expected)throw Error('草稿已在其他窗口修改')
    if(doc.signature!==await sourceSignature(file))throw Error('原件已变化')
    const stem=batchDir+'/'+key+'/'+id
    const after=draftVersion(buffer)
    try{
      if(before)await put(stem+'.gz',before)
      await save(stem+'.json',{name:file.fileName||'#'+id,after,before:expected})
      if(previous!==key)await save(pointer,{key,previous,pending:id,after})
      await put(path,buffer)
    }catch(e){
      await current().catch(()=>{})
      await remove(stem+'.json')
      if(before)await remove(stem+'.gz')
      throw e
    }
    if(previous!==key)await current().catch(()=>{})
  }
  register('draftBatch',async()=>{
    const key=await current()
    if(!key)return null
    const items=await files.list(batchDir+'/'+key)
    const ids=items.map(x=>Number(/^([1-9]\d*)\.json$/.exec(x.name)?.[1])).filter(validId)
    if(!ids.length)return null
    return {key,ids}
  })
  register('undoDraftItem',async({key,id})=>{
    if(!validId(id)||!key||key!==await current())throw Error('批次已更换，请重新查看')
    const stem=batchDir+'/'+key+'/'+id
    const {name,after,before}=await json(stem+'.json')
    const path=draftPath(id),bytes=await get(path)
    let conflict=''
    if(draftVersion(bytes)!==after)conflict='草稿已更改或已移除'
    else{
      const doc=readState(bytes,'draft')
      if(doc.signature!==await sourceSignature(await fileFor(id)))conflict='原件已变化'
      else if(before){
        const old=await read(stem+'.gz')
        if(draftVersion(old)!==before)throw Error('撤销快照校验失败')
        await put(path,old)
      }else await files.remove(path)
    }
    if(!conflict)changed(id,!!before)
    await files.remove(stem+'.json')
    if(before)await remove(stem+'.gz')
    return {name,conflict}
  })
  return {writeBatch,changed,invalidate,async clear(){
    invalidate()
    await files.remove(batchDir)
  }}
}
