import {gzipSync,gunzipSync,strToU8,strFromU8} from 'fflate'

import {projectRecovery} from './recovery.js'

const chunk=384*1024
function base64(bytes){
  let text=''
  for(let i=0;i<bytes.length;i+=16384)text+=String.fromCharCode(...bytes.subarray(i,i+16384))
  return btoa(text)
}
export function recordEdit(s,key,value,time=Date.now()){
  const now=typeof value==='function'?value(s.now):value
  if(s.now===now)return s
  const merge=key&&key===s.key&&time-s.time<480
  return {now,past:merge?s.past:[...s.past.slice(-59),s.now],future:[],key,time}
}
export function stepHistory(s,redo){
  if(!(redo?s.future:s.past).length)return s
  return redo?{now:s.future[0],past:[...s.past,s.now],future:s.future.slice(1)}
    :{now:s.past.at(-1),past:s.past.slice(0,-1),future:[s.now,...s.future]}
}
// Adjacent undo steps usually share the same alpha mask. Store each mask once.
export function packHistory({now,past,future}){
  const masks=[],index=new Map(),assets=[],assetIndex=new Map()
  const intern=(value,table,map)=>{
    const key=typeof value==='string'?value:JSON.stringify(value)
    if(!map.has(key)){map.set(key,table.length);table.push(value)}
    return map.get(key)
  }
  function pack(recipe){
    const params={...recipe.params}
    if(params.matte)params.matte={...params.matte,data:intern(params.matte.data,masks,index)}
    for(const key of ['local','erasures']){
      if(!params[key])continue
      params[key]=params[key].map(({matte,strokes,...rest})=>{
        if(matte)rest.matte={...matte,data:intern(matte.data,masks,index)}
        if(strokes)rest.strokeId=intern(strokes,assets,assetIndex)
        return rest
      })
    }
    return {...recipe,params}
  }
  return {masks,assets,now:pack(now),past:past.slice(-60).map(pack),future:future.slice(0,60).map(pack)}
}
export function unpackHistory({masks,assets=[],now,past,future}){
  const get=(table,i)=>{
    if(!Number.isSafeInteger(i)||i<0||i>=table.length)throw Error('编辑蒙版缺失')
    return table[i]
  }
  function unpack(recipe){
    if(!recipe?.params)throw Error('编辑草稿格式无效')
    const params={...recipe.params}
    if(params.matte)params.matte={...params.matte,data:get(masks,params.matte.data)}
    for(const key of ['local','erasures']){
      if(!params[key])continue
      params[key]=params[key].map(({strokeId,matte,...rest})=>{
        if(matte)rest.matte={...matte,data:get(masks,matte.data)}
        if(strokeId!=null)rest.strokes=get(assets,strokeId)
        return rest
      })
    }
    return {...recipe,params}
  }
  return {now:unpack(now),past:past.map(unpack),future:future.map(unpack)}
}
export function createStateStore(call){
  let writes=Promise.resolve()
  function enqueue(fn){
    const result=writes.then(fn)
    writes=result.catch(()=>{})
    return result
  }
  async function read(key){
    await writes
    const {signature,token,bytes,version}=await call('stateRead',key)
    if(!token)return {signature,value:null,changed:false,version:null}
    try{
      const buffer=new Uint8Array(bytes)
      for(let offset=0;offset<bytes;offset+=chunk){
        const text=atob(await call('chunk',{token,offset}))
        for(let i=0;i<text.length;i++)buffer[offset+i]=text.charCodeAt(i)
      }
      const saved=JSON.parse(strFromU8(gunzipSync(buffer)))
      if(saved.v!==1)throw Error('插件数据版本不兼容')
      return {signature,version,value:key.kind==='draft'?unpackHistory(saved.value):saved.value,changed:signature!==saved.signature}
    }finally{await call('release',{token}).catch(()=>{})}
  }
  function write(key,signature,value,signal){
    return enqueue(async()=>{
      signal?.throwIfAborted()
      const stamp=key.kind==='draft'?crypto.randomUUID():undefined
      const bytes=gzipSync(strToU8(JSON.stringify({v:1,signature,value,stamp})),{level:3})
      if(bytes.length>8*1024*1024)throw Error('本次编辑数据超过 8 MiB，未覆盖原数据')
      let token
      try{
        for(let offset=0;offset<bytes.length;offset+=chunk){
          signal?.throwIfAborted()
          token=await call('stateWrite',{...key,token,offset,bytes:bytes.length,data:base64(bytes.subarray(offset,offset+chunk))})
        }
      }catch(error){
        if(token)await call('abortUpload',{token}).catch(()=>{})
        throw error
      }
    })
  }
  const pending=new Map(),failed=new Map()
  const subscribers=new Map()
  function notify(kind,value){
    for(const listener of subscribers.get(kind)||[])listener(value)
  }
  const collection=async kind=>(await read({kind})).value||[]
  const recovery=projectRecovery({
    write:rows=>write({kind:'recovery'},undefined,rows),
    remove:({id,stamp})=>enqueue(()=>call('dropRecovery',{id,stamp})),notify
  })
  async function saveCollection(kind,value){
    await write({kind},undefined,value)
    notify(kind,value)
  }
  const saveDraft=async(id,signature,value,signal,batch,expected)=>{
    await write({kind:'draft',id,batch,expected},signature,packHistory(value),signal)
    if(batch)notify('reloadDraft',id)
    notify('progress')
  }
  function flush(id){
    const task=pending.get(id)
    if(!task)return writes
    clearTimeout(task.timer)
    pending.delete(id)
    return saveDraft(id,task.signature,task.value).then(()=>{
      failed.delete(id);task.notify()
    },e=>{failed.set(id,e);task.notify(e)})
  }
  return {
    schedule(id,signature,value,notify){
      clearTimeout(pending.get(id)?.timer)
      pending.set(id,{signature,value,notify,timer:setTimeout(()=>flush(id),340)})
    },
    recovery,flush,saveDraft,collection,saveCollection,hasWork:()=>call('hasWork'),
    beginDraftBatch:()=>enqueue(()=>call('beginDraftBatch',{})),
    draftBatch:async()=>{await writes;return call('draftBatch',{})},
    undoDraftItem:(key,id)=>enqueue(async()=>{
      const result=await call('undoDraftItem',{key,id})
      if(!result.conflict)notify('reloadDraft',id)
      notify('progress')
      return result
    }),
    async progress(files,signal){
      await writes
      const ids=files.filter(f=>!f.isDeleted&&!f.isCorrupted&&!f.isMissing).map(f=>f.id)
      const rows=new Map()
      for(let i=0;i<ids.length;i+=256){
        signal?.throwIfAborted()
        const entries=await call('progressPage',{ids:ids.slice(i,i+256)})
        for(const item of entries)rows.set(item.id,item)
      }
      return rows
    },
    async exportBaseline(id){
      await flush(id)
      if(failed.has(id))throw Error('仍有未保存的草稿')
      return call('exportBaseline',{id})
    },
    recordExport:row=>enqueue(async()=>{
      await call('recordExport',row)
      notify('progress')
    }),
    refreshProgress:()=>notify('progress'),
    subscribe(kind,listener){
      if(!subscribers.has(kind))subscribers.set(kind,new Set())
      const set=subscribers.get(kind)
      set.add(listener)
      return ()=>set.delete(listener)
    },
    async flushAll(){
      await Promise.all([recovery.flush(),...[...pending.keys()].map(flush)])
      await writes
      if(failed.size)throw Error('仍有未保存的草稿，请检查后重试')
    },
    readDraft:async id=>{await flush(id);return read({kind:'draft',id})},
    discardDraft:id=>{
      failed.delete(id)
      clearTimeout(pending.get(id)?.timer)
      pending.delete(id)
      return enqueue(async()=>{await call('discardDraft',{id});notify('progress')})
    },
    clearDrafts:()=>{
      for(const {timer} of pending.values())clearTimeout(timer)
      pending.clear();failed.clear()
      return enqueue(async()=>{await call('clearDrafts');notify('progress')})
    },
    loadOutfits:async()=> (await read({kind:'outfits'})).value||{names:{},rules:[]},
    saveOutfits:value=>write({kind:'outfits'},undefined,value)
  }
}
