import {useState,useEffect} from 'react'
import {ChevronLeft,ChevronRight,Layers,Undo2} from 'lucide-react'
import {groups} from '../recipe.js'
import {prepareSync,undoBatch,writeBatch} from './batch.js'
import {Button,CheckRow} from './controls.jsx'
import {onError} from './fileTools.js'

export function UndoDraftBatch({api,busy,setBusy,active=true,compact=false}){
  const [receipt,show]=useState(null),[refresh,update]=useState(0)
  const [running,lock]=useState(false)
  useEffect(()=>api.state.subscribe('progress',()=>update(n=>n+1)),[api])
  useEffect(()=>{
    if(!active||busy||running)return
    let alive=true
    api.state.draftBatch().then(next=>{if(alive)show(next)}).catch(()=>{})
    return ()=>{alive=false}
  },[api,refresh,active,busy,running])
  if(!receipt?.key||!Array.isArray(receipt.ids)||!receipt.ids.length)return null
  async function undo(){
    if(!await api.confirm({title:'撤销最近一次批量编辑？',primary:'撤销整批',
      text:'将检查 '+receipt.ids.length+' 份草稿，跳过后来改过的草稿和已变化的原件。已导出的副本不会被删除。'}))return
    lock(true);setBusy(true)
    try{
      const {restored,skipped,errors,stopped}=await undoBatch(api,receipt)
      const title='已撤销 '+restored.length+' 份草稿'
      if(skipped.length||errors.length||stopped){
        const summary=[stopped?'已停止':null,'跳过 '+skipped.length+' 项','失败 '+errors.length+' 项',
          (stopped||errors.length)?'可再次撤销剩余项目':null].filter(Boolean).join(' · ')
        await api.confirm({title,text:[summary,...[...skipped,...errors].slice(0,30)].join('\n'),info:true,alert:!!errors.length})
      }else api.toast(title,'success')
    }catch(e){onError(api,e)}finally{setBusy(false);lock(false);update(n=>n+1)}
  }
  return <button type="button" className={compact?'me-btn':'mep-btn mep-wide'} onClick={undo}
    title="撤销最近一次批量写入的草稿" disabled={busy||running}>
    <Undo2 size={15}/>撤销整批 · {receipt.ids.length}
  </button>
}

export function BatchPanel({api,source,file,files,keys,setKeys,busy,setBusy}){
  const targets=files.filter(f=>f.id!==file.id)
  const [idx,select]=useState(0)
  const target=targets[idx]||targets[0]
  const [view,show]=useState({})
  useEffect(()=>{
    if(!target||!keys.length||busy)return
    const ac=new AbortController()
    const {signal}=ac
    show({})
    const timer=setTimeout(async()=>{
      try{
        const {recipe,before}=await prepareSync(api,target,source,keys,signal)
        const src=await api.proof(target.id,before.now,240,signal)
        const dest=await api.proof(target.id,recipe,240,signal)
        if(!signal.aborted)show({src,dest})
      }catch(e){if(!signal.aborted)show({error:e.message})}
    },160)
    return ()=>{clearTimeout(timer);ac.abort()}
  },[api,source,keys,target,busy])
  async function write(){
    if(!await api.confirm({title:'写入其他 '+targets.length+' 张照片的草稿？',text:'同步'+groups.filter(([id])=>keys.includes(id)).map(g=>g[1]).join('、')+'。仅最近一次写入支持整批撤销，每张照片仍可单独撤销。原图不变。',primary:'写入草稿'}))return
    setBusy(true)
    try{
      const {saved,failures}=await writeBatch(api,targets,source,keys)
      const title='已更新 '+saved.length+' 份草稿'
      if(failures.length)await api.confirm({title,text:failures.join('\n'),info:true,alert:true})
      else api.toast(title+(saved.length?' · 可整批或逐张撤销':''),'success')
    }catch(e){onError(api,e)}finally{setBusy(false)}
  }
  return <>
    <div className="mep-pair me-sync-fields">
      {groups.map(([key,label])=><CheckRow key={key} title={label} disabled={busy} value={keys.includes(key)}
        change={yes=>setKeys(yes?[...keys,key]:keys.filter(k=>k!==key))}/>)}
    </div>
    <p className="mep-hint">仅同步勾选项，保留各张照片的选区、局部调色和消除记录。导出不会改写草稿。</p>
    {target&&keys.length>0&&<>
      <div className="mep-row">
        <Button icon={ChevronLeft} title="上一张效果" disabled={idx<=0} onClick={()=>select(idx-1)}/>
        <span className="me-sync-title" title={target.fileName}>{target.fileName}</span>
        <Button icon={ChevronRight} title="下一张效果" disabled={idx>=targets.length-1} onClick={()=>select(idx+1)}/>
      </div>
      {view.error?<p className="mep-hint" role="alert">{view.error}</p>:
        <div className="mep-pair me-sync-preview">{['同步前','同步后'].map((title,i)=>
          <div key={title}>{view.src&&<img src={i?view.dest:view.src} alt={title}/>}<span>{title}</span></div>)}</div>}
      <Button className="mep-wide" icon={Layers} disabled={busy} onClick={write}>另行写入其他草稿</Button>
    </>}
    <UndoDraftBatch {...{api,busy,setBusy}}/>
  </>
}
