import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {recordEdit,stepHistory} from './state.js'

export async function restoreDraft(file,api,signal){
  signal?.throwIfAborted()
  const {signature,value,changed}=await api.state.readDraft(file.id)
  signal?.throwIfAborted()
  if(!value)return {signature}
  if(changed){
    const answer=await api.confirm({title:'原文件已变化',text:file.fileName+' 的大小、修改时间或文件标识已改变。恢复后请重新检查取景、选帧和选区。取消会保留旧草稿。',primary:'仍然恢复',alternate:'丢弃旧草稿'})
    signal?.throwIfAborted()
    if(!answer)throw new DOMException('旧草稿已保留','AbortError')
    if(answer==='alternate'){
      await api.state.discardDraft(file.id)
      return {signature}
    }
  }
  // A previous release could already have saved the new signature with stale frame numbers.
  let history=value,adjusted=false
  if(file.fileType==='image'&&(changed||[value.now,...value.past,...value.future].some(r=>(r.params.page??0)!==0))){
    const pages=await api.inspectPages(file.id,signal)
    signal?.throwIfAborted()
    const normalize=recipe=>{
      const page=recipe.params.page??0
      if(Number.isSafeInteger(page)&&page>=0&&page<pages)return recipe
      adjusted=true
      return {...recipe,params:{...recipe.params,page:0}}
    }
    history={now:normalize(value.now),past:value.past.map(normalize),future:value.future.map(normalize)}
  }
  if(changed||adjusted)await api.state.saveDraft(file.id,signature,history,signal)
  return {signature,value:history,adjusted}
}
export function useDraftHistory(file,initial,api,active){
  const {id}=file
  const [book,set]=useState({})
  const [retry,again]=useState(0)
  const [notice,publish]=useState(null)
  const key=useMemo(()=>Symbol(),[id,file.filePath,file.fileSize,file.modifiedAt,retry])
  // Never paint the previous file's failure or save status over a new file,
  // including the first render before its asynchronous restore has started.
  const {message='',failure='',failureKind='alert'}=notice?.key===key?notice:{}
  const latest=useRef()
  const current=book[id]?.keyId===key?book[id]:null
  useEffect(()=>api.state.subscribe('reloadDraft',changed=>set(prev=>{
    if(!prev[changed])return prev
    const next={...prev}
    delete next[changed]
    return next
  })),[api])
  useEffect(()=>{
    if(!active)return
    const flush=()=>{void api.state.flush(id)}
    window.addEventListener('pagehide',flush)
    return ()=>{window.removeEventListener('pagehide',flush);flush()}
  },[key,api,active])
  useEffect(()=>{
    // A draft confirmation temporarily occludes the editor. It must not
    // cancel its own read or restart it when the dialog closes.
    if(!active||current)return
    const controller=new AbortController()
    const {signal}=controller
    publish(null)
    restoreDraft(file,api,signal).then(data=>{
      if(signal.aborted)return
      const state=data.value||{past:[],now:initial,future:[]}
      set(prev=>({...prev,[id]:{...state,signature:data.signature,keyId:key}}))
      publish({key,message:data.adjusted?'草稿已恢复 · 越界帧已改为首帧':data.value?'草稿已恢复':''})
    }).catch(e=>{
      if(signal.aborted)return
      if(e.name==='AbortError')publish({key,failureKind:'status',failure:e.message||'已保留旧草稿'})
      else publish({key,failure:'草稿读取失败 · '+e.message})
    })
    return ()=>controller.abort()
  },[key,api,active,!!current])
  useLayoutEffect(()=>{
    latest.current=current
    if(!current?.dirty)return
    publish({key,message:'保存草稿…'})
    api.state.schedule(id,current.signature,current,error=>{
      if(error)api.toast('草稿未保存 · '+error.message,'error')
      if(latest.current===current)publish({key,message:error?'保存失败':'草稿已保存'})
    })
  },[api,current])
  function commit(fn){
    set(prev=>{
      const s=prev[id]
      if(!s||s.keyId!==key)return prev
      const next=fn(s)
      if(next===s)return prev
      return {...prev,[id]:{...next,keyId:key,signature:s.signature,dirty:true}}
    })
  }
  function edit(key,value){commit(s=>recordEdit(s,key,value))}
  return {
    ...(current||{past:[],now:initial,future:[]}),keyId:key,initial,book,edit,message,failure,failureKind,
    loading:!current,retry:()=>again(n=>n+1),step:redo=>commit(s=>stepHistory(s,redo)),
    update:(changes,key)=>edit(key,s=>({...s,...changes})),
    adjust:(changes,key)=>edit(key,s=>({...s,params:{...s.params,...changes}}))
  }
}
