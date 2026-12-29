import {useEffect,useMemo,useRef,useState} from 'react'
import {ArchiveRestore,Archive,LoaderCircle,X} from 'lucide-react'
import {DialogLayer,Select} from './motion/index.js'
import {backupConflicts} from './backupReview.js'

export function Backup({api,files,onClose,restored,progress}){
  const [running,lock]=useState(false),[error,warn]=useState(''),[notice,tell]=useState('')
  const [view,inspect]=useState(null),[links,match]=useState({}),[overwrite,replace]=useState(false)
  const [search,filter]=useState(''),[focus,choose]=useState(null)
  const picker=useRef(null)
  useEffect(()=>()=>{if(view?.token)void api.dropUpload(view.token)},[api,view])
  async function perform(fn){
    lock(true);warn('');tell('')
    try{await fn()}catch(e){if(e.name!=='AbortError')warn(e.message)}
    finally{lock(false)}
  }
  const entries=Object.entries(links).filter(([,target])=>target).map(([source,target])=>[+source,target])
  const used=new Set(entries.map(row=>row[1]))
  const conflicts=useMemo(()=>view?backupConflicts(view,links):[],[view,links])
  const close=()=>{if(!running)onClose()}
  async function load(f){
    if(!f)return
    inspect(null)
    const data=await api.checkBackup(f)
    inspect(data);replace(false);choose(null);filter('')
    match(Object.fromEntries(data.refs.map(r=>[r.id,r.target])))
  }
  const rows=view?.refs.filter(r=>!r.target)||[]
  const current=rows.find(r=>r.id===focus)||rows[0]
  const choices=new Set(view?.groups[current?.group])
  const targets=[]
  const query=search.trim().toLowerCase()
  if(current)for(const f of files){
    if(f.fileType!==current.type||f.isDeleted||f.isMissing||f.isCorrupted)continue
    if(f.id===links[current.id])targets.unshift(f)
    else if(targets.length<100&&(current.missing||choices.has(f.id))&&!used.has(f.id)&&
      (f.fileName.toLowerCase().includes(query)||'#'+f.id===query))targets.push(f)
  }
  async function apply(){
    const ok=await api.confirm({title:'确认恢复编辑器数据？',text:'已关联 '+entries.length+' 项，已有记录 '+conflicts.length+' 项。未关联的记录将跳过。'+(overwrite?'将覆盖冲突记录。':'将保留已有记录，合并收藏和集邮。'),primary:'确认恢复',danger:overwrite})
    if(!ok)return
    const result=await api.recover(view.token,entries,overwrite)
    inspect(null)
    await restored()
    tell('已恢复 '+result.updated+' 份数据、'+result.settings+' 项设置。'+(result.totalSkipped?'跳过 '+result.totalSkipped+' 项。\n'+result.skipped.join('\n'):''))
  }
  return <DialogLayer onDismiss={close} label="备份与恢复" panelClassName="me-archive">
    <h2 data-me-initial-focus tabIndex={-1}>备份与恢复</h2>
    <p>备份包含草稿、导出记录、套装标注、色卡、集邮、个人预设、工坊项目和偏好设置。批量撤销记录仅保留在本机。备份不含原件和配乐文件，换机时请另行导入照片、视频并重新选择配乐。</p>
    <div className="me-row">
      <button className="me-btn" disabled={running} onClick={()=>perform(async()=>tell('已保存 '+await api.backup()))}><Archive size={16}/>导出备份</button>
      <button className="me-btn" disabled={running} onClick={()=>picker.current.click()}><ArchiveRestore size={16}/>选择备份文件</button>
      <input hidden aria-label="选择备份 ZIP" type="file" ref={picker} accept=".zip" onChange={e=>{
        const f=e.target.files[0];e.target.value='';if(f)void perform(()=>load(f))
      }}/>
    </div>
    {running&&<div className="me-row" role="status"><LoaderCircle size={15} className="me-spin"/>
      {progress?.label||'准备中'} {progress?.total>0?Math.round(100*progress.done/progress.total)+'%':''}
      <button className="me-btn" onClick={api.cancel}>停止</button></div>}
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status" className="me-backup-message">{notice}</p>}
    {view&&!running&&<>
      <h3>{new Date(view.createdAt).toLocaleDateString()} · 已关联 {entries.length} / {view.refs.length} 项素材</h3>
      <p>{view.counts.drafts} 份草稿 · {view.counts.exports||0} 条导出记录 · {view.counts.styles} 份样式 · {view.counts.studio} 个工坊项目 · {view.counts.settings} 项设置</p>
      {current&&<div className="me-archive-match">
        <strong>手动关联 · {view.refs.length===entries.length?'已全部关联':'还有 '+(view.refs.length-entries.length)+' 项未关联'}</strong>
        <Select aria-label="待关联素材" value={current.id} onChange={e=>{choose(+e.target.value);filter('')}}>
          {rows.map(r=><option key={r.id} value={r.id}>{links[r.id]?'已选 · ':''}{r.name} #{r.id}</option>)}
        </Select>
        <p>{current.missing?'缺少原件校验信息，请核对后手动指定原件。':choices.size?'发现相同内容的文件，请选择对应原件。':'当前图库没有相同内容的原件。本次将跳过。'}</p>
        {(current.missing||choices.size>0)&&<>
          <input aria-label="搜索候选文件" placeholder="按文件名或 #编号查找" value={search} onChange={e=>filter(e.target.value)}/>
          <Select aria-label="关联到图库" value={links[current.id]||''} onChange={e=>match({...links,[current.id]:+e.target.value||null})}>
            <option value="">跳过此项</option>
            {targets.map(f=><option key={f.id} value={f.id}>{f.fileName} #{f.id}</option>)}
          </Select>
        </>}
      </div>}
      {conflicts.length>0&&<details><summary>已有 {conflicts.length} 项记录</summary><p className="me-backup-message">{conflicts.join('\n')}</p></details>}
      <label className="me-row"><input type="checkbox" checked={overwrite} onChange={e=>replace(e.target.checked)}/>覆盖冲突记录（默认保留本机数据）</label>
    </>}
    <div className="me-row me-right"><button className="me-btn" disabled={running} onClick={close}>关闭</button>
      {view&&<button className="me-btn me-primary" disabled={running} onClick={()=>perform(apply)}>恢复数据</button>}</div>
    <button type="button" aria-label="关闭备份" disabled={running} className="me-close" onClick={close}><X size={17}/></button>
  </DialogLayer>
}
