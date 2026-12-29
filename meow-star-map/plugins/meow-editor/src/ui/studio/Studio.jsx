import {useCallback,useEffect,useMemo,useRef,useState} from 'react'
import {TemplateCenter} from '../TemplateCenter.jsx'
import {LayoutTemplate,FolderOpen,ImagePlus,Save,Undo2,Redo2,Trash2,Download,Upload,X,FilePlus2} from 'lucide-react'
import {modes,limits,newProject,changeSources,replaceSource,parseProject,addMark,asTemplate,applyTemplate,readTemplate} from '../../studio.js'
import {recordEdit,stepHistory} from '../state.js'
import {readJSON,writeJSON} from '../fileTools.js'
import {useCollection} from '../useCollection.js'
import {Button,Choice} from '../controls.jsx'
import {DialogLayer} from '../motion/index.js'
import {shortcut,useWorkbench,keyLabel} from '../Workbench.jsx'
import {gameTemplates} from '../../art.js'
import {createTimeline} from '../../timeline.js'
import {Timeline} from './Timeline.jsx'
import {Photos} from './PhotoVideo.jsx'
import {Animation} from './Animation.jsx'
import {Gallery} from './Tools.jsx'
import {TEMPLATES} from './templates.ts'
import {useProjectSave,RecoveryButton} from './Recovery.jsx'
import './studio.css'

const label=kind=>modes.find(([id])=>id===kind)?.[1]||''
const usable=f=>f&&!f.isMissing&&!f.isCorrupted&&!f.deleted&&!f.isDeleted
const start=kind=>({now:newProject(kind),past:[],future:[]})
export function studioRequest(items,preferred){
  const rows=items.filter(usable)
  if(rows.length!==items.length)throw Error('部分素材已失效，请检查后重新选择')
  const first=rows[0]
  if(!first)return {kind:preferred==='memory'?'video':preferred||'photo',ids:[]}
  const memory=preferred==='memory'
  const kind=memory?'video':preferred||(rows.some(f=>f.fileType==='video')?'video':rows.length>limits.photo?'animation':'photo')
  if(kind!=='video'&&rows.some(f=>f.fileType!=='image'))throw Error('请只选择图片')
  if(rows.length>limits[kind])throw Error('请最多选择 '+limits[kind]+' 项素材')
  return {kind,ids:rows.map(f=>f.id),memory}
}

function Shelf({api,list,save,p,open,close,initialSave}){
  const [name,rename]=useState(p.name||label(p.kind)+'作品'),[saving,lock]=useState(false)
  const [error,warn]=useState(''),[hint,tell]=useState('')
  const upload=useRef(null)
  async function perform(fn){
    if(saving)return
    lock(true);warn('');tell('')
    try{await fn()}catch(e){if(e.name!=='AbortError')warn(e.message)}
    finally{lock(false)}
  }
  async function store(template,separate=false){
    const title=name.trim()
    if(!title)throw Error('请填写名称')
    const item=template?asTemplate(p,title):parseProject({...p,id:separate?crypto.randomUUID():p.id,name:title})
    await save([item,...list.filter(i=>i.id!==item.id)])
    if(!template){
      await api.state.recovery.saved(p.id).catch(e=>api.toast('项目已保存，但旧暂存仍在 · '+e.message,'error'))
      open(item,true)
    }
    else tell('模板已保存，可应用到其他'+label(p.kind)+'项目')
  }
  async function remove(item){
    if(!await api.confirm({title:'删除「'+item.name+'」？',text:'图库原件和编辑草稿会保留。',primary:'删除',danger:true}))return
    await save(list.filter(i=>i.id!==item.id))
  }
  async function load(file){
    if(!file)return
    const t=readTemplate(await readJSON(file))
    await save([t,...list]);tell('已导入'+label(t.kind)+'模板「'+t.name+'」')
  }
  async function send(item){
    const filename=await writeJSON(item.name,asTemplate(item,item.name,true))
    tell('已导出 '+filename+'。图片水印只保留占位。')
  }
  const exists=list?.some(i=>p.id===i.id)
  return <DialogLayer onDismiss={close} label="项目和个人模板" panelClassName="mes-shelf">
    <h2 data-me-initial-focus tabIndex={-1}>项目和个人模板</h2>
    <div className="me-row mes-store">
      <input type="text" aria-label="作品名称" maxLength={60} placeholder="作品名称" autoFocus={initialSave}
        value={name} onChange={e=>rename(e.target.value)}/>
      <button className="me-btn me-primary" disabled={!p.ids.length||!list||saving} onClick={()=>perform(()=>store(false))}>{exists?'更新项目':'保存项目'}</button>
      {exists&&<button className="me-btn" disabled={!p.ids.length||saving} onClick={()=>perform(()=>store(false,true))}>另存项目</button>}
      <button className="me-btn" disabled={!list||saving} onClick={()=>perform(()=>store(true))}>存为模板</button>
    </div>
    <p>项目记录素材、布局和图层，再次打开会读取最新草稿。个人模板保留样式和图层，应用时沿用当前项目的素材与时间线。</p>
    <div className="me-row">
      <h3 className="mes-flex">本机收藏 · {list?.length||0}</h3>
      <button className="me-btn" disabled={!list||saving} onClick={()=>upload.current.click()}><Upload size={15}/>导入模板</button>
      <input ref={upload} hidden type="file" accept=".json,application/json" onChange={e=>{const file=e.target.files[0];e.target.value='';void perform(()=>load(file))}}/>
    </div>
    {error&&<p role="alert">{error}</p>}{hint&&<p role="status">{hint}</p>}
    <div className="mes-shelf-list">
      {list?.map(item=><div className="me-row" key={item.id}>
        <div className="mes-flex"><strong>{item.name}</strong><small>{label(item.kind)}{item.template?'模板':'项目 · '+item.ids.length+' 项'}</small></div>
        {item.template&&<button className="me-btn" aria-label={'导出模板 '+item.name} onClick={()=>perform(()=>send(item))} disabled={saving}><Download size={16}/></button>}
        <button className="me-btn" disabled={saving||item.template&&p.kind!==item.kind}
          onClick={()=>perform(()=>open(item.template?applyTemplate(p,item):parseProject(item),!item.template))}>{item.template?'应用':'打开'}</button>
        <button className="me-btn" aria-label={'删除 '+item.name} disabled={saving} onClick={()=>perform(()=>remove(item))}><Trash2 size={15}/></button>
      </div>)}
      {!list?.length&&<p>还没有保存的项目或模板</p>}
    </div>
    <button className="me-close" aria-label="关闭项目和模板" onClick={close}><X size={17}/></button>
  </DialogLayer>
}

export function Studio({api,active,visible,files,request,showRecovery}){
  const {prefs}=useWorkbench()
  const [book,set]=useState(()=>Object.fromEntries(modes.map(([k])=>[k,start(k)])))
  const [kind,mode]=useState(request.kind),[chosen,setIndex]=useState(0),[focus,selectMark]=useState(0)
  const [picker,prompt]=useState(null),[shelf,shelfTo]=useState('')
  const [list,save]=useCollection(api,'studio')
  const history=book[kind],p=history.now
  const rows=useMemo(()=>{
    const map=new Map(files.filter(usable).map(f=>[f.id,f]))
    return p.ids.map(id=>map.get(id)||{id,isMissing:true,fileName:'已缺失的素材'})
  },[p.ids,files])
  const index=Math.min(Math.max(0,rows.length-1),chosen)
  const mark=Math.min(Math.max(0,p.marks.length-1),focus)
  const viewTo=kind=>{mode(kind);setIndex(0);selectMark(0);shelfTo('');prompt(null)}
  const autosave=useProjectSave(api,p,active)
  const open=(project,clean=false)=>{
    if(clean)autosave.clean(project)
    viewTo(project.kind)
    set(s=>({...s,[project.kind]:recordEdit(s[project.kind],null,project)}))
  }
  const seen=useRef()
  useEffect(()=>{
    if(request===seen.current)return
    seen.current=request
    if(request.resume){open(request.resume,true);return}
    if(request.ids.length){
      const project=newProject(request.kind,request.ids)
      if(request.memory){
        project.timeline=createTimeline(request.ids,true)
        if(request.title)project.timeline.title=request.title.slice(0,60)
      }else if(request.kind==='video'&&request.ids.length>1)project.timeline=createTimeline(request.ids)
      open(project)
    }
  },[request])
  function write(changes,key){
    set(s=>({...s,[kind]:recordEdit(s[kind],key,current=>({...current,...changes}))}))
  }
  const step=useCallback(redo=>set(s=>({...s,[kind]:stepHistory(s[kind],redo)})),[kind])
  useEffect(()=>{
    if(!visible||picker||shelf)return
    const keydown=e=>{
      const code=shortcut(e,prefs)
      if(!['project','undo','redo'].includes(code))return
      e.preventDefault()
      if(code==='project')shelfTo('save')
      else step(code==='redo')
    }
    window.addEventListener('keydown',keydown)
    return ()=>window.removeEventListener('keydown',keydown)
  },[step,visible,picker,shelf,prefs])
  function updateSources(ids){
    let next
    try{next=changeSources(p,ids)}catch(e){api.toast(e.message,'error');return false}
    const slots=TEMPLATES.find(t=>t.id===p.card)?.slots??gameTemplates.find(t=>t.id===p.card)?.slots
    if(slots&&ids.length!==slots)next.card='none'
    write(next)
    return true
  }
  function changeMark(i,changes,key){
    write({marks:p.marks.map((m,k)=>k===i?{...m,...changes}:m)},key&&'mark'+i+key)
  }
  const pick=()=>prompt({type:'sources',limit:limits[kind],initial:p.ids.filter((_,i)=>usable(rows[i]))})
  const replace=()=>prompt({type:'replace',limit:1})
  const pickOverlay=add=>prompt({type:'overlay',limit:1,add})
  const chooseImage=i=>prompt({type:'mark',limit:1,i})
  const choose=ids=>{
    if(picker.type==='mark'){
      if(picker.i==null){write(addMark(p,'image',ids[0]));selectMark(p.marks.length)}
      else changeMark(picker.i,{imageId:ids[0]})
    }else if(picker.type==='overlay'){
      try{picker.add(ids[0])}catch(e){api.toast(e.message,'error');return}
    }else if(picker.type==='replace'){
      try{write(replaceSource(p,index,ids[0]))}catch(e){api.toast(e.message,'error');return}
    }else{if(!updateSources(ids))return;setIndex(0)}
    prompt(null)
  }
  const palette=picker?.type==='mark'||kind!=='video'?'image':null
  const Component=kind==='photo'?Photos:kind==='video'?Timeline:Animation
  return <div className="me-editor mes">
    <header className="mes-top">
      <Choice label="工坊类型" options={modes} value={kind} change={viewTo} visible={active}/>
      <strong className="mes-flex" title={p.name}>{p.name||'未命名'+label(kind)}</strong>
      <RecoveryButton status={autosave.status} retry={autosave.flush} open={showRecovery}/>
      <Button title={'撤销工坊操作 ('+keyLabel(prefs,'undo')+')'} icon={Undo2} onClick={()=>step(false)} disabled={!history.past.length}/>
      <Button title={'重做工坊操作 ('+keyLabel(prefs,'redo')+')'} icon={Redo2} onClick={()=>step(true)} disabled={!history.future.length}/>
      <Button title="新建作品" icon={FilePlus2} onClick={()=>open(newProject(kind))}/>
      <Button title="选择创作素材" icon={ImagePlus} onClick={pick}><span>选素材</span></Button>
      <Button title="模板中心" icon={LayoutTemplate} onClick={()=>shelfTo('templates')}/>
      <Button title="项目和模板" icon={FolderOpen} onClick={()=>shelfTo('open')}><span>项目和模板</span></Button>
      <Button title={'保存项目 ('+keyLabel(prefs,'project')+')'} icon={Save} onClick={()=>shelfTo('save')} disabled={!rows.length}/>
    </header>
    <Component key={p.id} {...{api,active,visible:visible&&!picker&&!shelf,project:p,files:rows,write,open,pick,index,setIndex,replace,pickOverlay,updateSources,chooseImage,mark,selectMark,changeMark}}/>
    {picker&&<Gallery api={api} {...picker} files={files.filter(f=>usable(f)&&(!palette||f.fileType===palette)&&(picker.type!=='replace'||!p.ids.includes(f.id)||p.ids[index]===f.id))}
      choose={choose} cancel={()=>prompt(null)} label={picker.type==='mark'?'选择水印图片':picker.type==='replace'?'替换素材':picker.type==='overlay'?'选择叠加素材':kind==='video'?'选择照片或视频':'选择'+label(kind)+'素材'}/>}
    {shelf==='templates'?<TemplateCenter api={api} project={p} files={rows} write={write} close={()=>shelfTo('')}/>:shelf&&<Shelf {...{api,list,save,p,open}} initialSave={shelf==='save'} close={()=>shelfTo('')}/>}
  </div>
}
