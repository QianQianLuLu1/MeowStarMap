import {useEffect,useRef,useState} from 'react'
import {History,X} from 'lucide-react'
import {DialogLayer} from '../motion/index.js'
import {modes,parseProject} from '../../studio.js'

export function useProjectSave(api,p,active){
  const [status,set]=useState({})
  const seen=useRef(new Map())
  const {recovery}=api.state
  const flush=()=>recovery.flush().catch(e=>api.toast('工坊暂存失败 · '+e.message,'error'))
  useEffect(()=>api.state.subscribe('recoveryStatus',info=>set(s=>({...s,[info.project]:info}))),[api])
  useEffect(()=>{
    if(!active)void flush()
    return ()=>{if(active)void flush()}
  },[api,active,p.kind,p.id])
  useEffect(()=>{
    if(seen.current.get(p.kind)===p)return
    seen.current.set(p.kind,p)
    if(p.ids.length)recovery.schedule(p)
  },[p,recovery])
  return {status:status[p.id],clean:project=>seen.current.set(project.kind,project),flush}
}
export function RecoveryButton({status,retry,open}){
  const message=status?.message||'工坊暂存'
  return <button type="button" className="me-text-btn mes-recover" aria-label={status?.error?'重试暂存':'查看工坊暂存'}
    data-tip={status?.error||message+' · 管理暂存'} onClick={status?.error?retry:open} data-error={!!status?.error}>
    <History size={15}/><small role="status">{message}</small>
  </button>
}
export function Recovery({api,close,resume}){
  const [items,show]=useState([]),[error,warn]=useState(''),[busy,lock]=useState(true)
  const title=p=>p.name||'未命名'+modes.find(([k])=>k===p.kind)?.[1]
  useEffect(()=>{
    let live=true
    const load=async()=>{
      try{
        await api.state.recovery.flush().catch(e=>warn(e.message))
        const rows=await api.state.collection('recovery')
        if(live)show(rows)
      }catch(e){if(live)warn(e.message)}
      finally{if(live)lock(false)}
    }
    void load()
    return ()=>{live=false}
  },[api])
  async function act(item,action){
    lock(true);warn('')
    try{
      const p=parseProject(item.project)
      if(action==='remove'){
        if(!await api.confirm({title:'丢弃「'+title(p)+'」的暂存？',text:'手动保存的项目、照片和视频仍会保留。',primary:'丢弃暂存',danger:true}))return
        await api.state.recovery.discard(item)
        show(items.filter(x=>x!==item))
      }else if(action==='copy'){
        const copy={...p,name:(title(p).slice(0,52)+' · 恢复副本'),id:crypto.randomUUID()}
        await api.state.saveCollection('studio',[copy,...await api.state.collection('studio')])
        api.toast('已另存「'+copy.name+'」，可在项目列表中打开','success')
      }else{
        await api.state.flushAll()
        api.state.recovery.adopt(item)
        resume(p)
      }
    }catch(e){warn(e.message)}
    finally{lock(false)}
  }
  return <DialogLayer label="工坊暂存" onDismiss={close} panelClassName="mes-shelf">
    <h2 tabIndex={-1} data-me-initial-focus>工坊暂存</h2>
    <p>恢复后可以继续编辑。另存副本会创建新项目，保留手动保存的版本。暂存仅保存在这台设备上。</p>
    {error&&<p role="alert">{error}</p>}
    <div className="mes-shelf-list">
      {items.map(item=><div key={item.id} className="me-row">
        <div className="mes-flex"><strong>{title(item.project)}</strong>
          <small>{new Date(item.time).toLocaleString('zh-CN')} · {item.project.ids.length} 项素材</small></div>
        <button className="me-btn me-primary" disabled={busy} onClick={()=>act(item,'resume')}>恢复编辑</button>
        <button className="me-btn" disabled={busy} onClick={()=>act(item,'copy')}>另存副本</button>
        <button className="me-btn" disabled={busy} onClick={()=>act(item,'remove')}>丢弃暂存</button>
      </div>)}
      {!items.length&&!error&&<p>{busy?'读取中…':'暂无需要恢复的作品'}</p>}
    </div>
    <button className="me-close" aria-label="关闭暂存管理" onClick={close}><X size={17}/></button>
  </DialogLayer>
}
