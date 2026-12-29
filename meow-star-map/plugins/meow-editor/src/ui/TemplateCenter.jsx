import {useMemo,useRef,useState} from 'react'
import {Star,Copy,Pencil,Trash2,Upload,Download,X,Plus,Search} from 'lucide-react'
import {templateKinds,videoStyles,readItem,styleOf,portable,applyToPhoto,applyToProject} from '../templates.js'
import {presets} from '../recipe.js'
import {themes} from '../timeline.js'
import {newEffect,effectTypes} from '../effects.js'
import {gameTemplates} from '../art.js'
import {asTemplate,newProject} from '../studio.js'
import {TEMPLATES} from './studio/templates.ts'
import {subtitleDefaults} from '../subtitles.js'
import {DialogLayer,Select} from './motion/index.js'
import {useCollection} from './useCollection.js'
import {TemplatePreview,captionFor,slotCount} from './TemplatePreview.jsx'
import {readJSON,writeJSON} from './fileTools.js'
import './templates.css'

function builtins(){
  const style=(kind,name,params)=>readItem({type:'meow.style',v:1,kind,name,params})
  const photo=newProject('photo')
  return [
    ...presets.slice(1).map(([preset,name])=>style('tone',name,{preset})),
    ...[['solid','白色画框'],['glass','磨砂边框'],['card','照片信息卡']].map(([frame,name])=>
      style('frame',name,{frame,frameColor:'#ffffff',frameWidth:6,...(frame==='card'?{captionFields:['date','camera']}: {})})),
    ...[...TEMPLATES,...gameTemplates].map(t=>asTemplate({...photo,card:t.id},t.name,true)),
    ...themes.map(([theme,name])=>style('theme',name,{theme,videoStyle:'plain'})),
    ...videoStyles.slice(1).map(([videoStyle,name])=>style('theme',name,{videoStyle,theme:null})),
    ...[['经典白字',{}],['电影暖黄',{color:'#ffe19e',alpha:0,outline:7,font:'宋体'}],['清晰底栏',{alpha:80,size:6,y:85}]].map(([name,options])=>
      style('subtitles',name,{subtitleStyle:{...subtitleDefaults,...options}})),
    ...Object.entries(effectTypes).map(([type,[name]],i)=>style('effects',name,{effects:[{...newEffect(type),seed:91+i}]}))
  ]
}
const choices={edit:['tone','frame','effects'],photo:['photo','effects'],video:['theme','subtitles','effects','video'],animation:['effects','animation']}
const suffix=item=>item.kind==='photo'&&slotCount(item)?' · '+slotCount(item)+' 张':''
export function TemplateCenter({api,files,project,history,write,close}){
  const [styles,saveStyle]=useCollection(api,'styles'),[studio,saveStudio]=useCollection(api,'studio')
  const local=useMemo(()=>[...(styles||[]),...(studio||[]).filter(t=>t.template)],[styles,studio])
  const fixed=useMemo(builtins,[])
  const available=choices[project?.kind||'edit']
  const [kind,filter]=useState(available[0]),[query,search]=useState(''),[only,limit]=useState('all')
  const [chosen,select]=useState(null),[newName,rename]=useState(''),[draft,change]=useState('')
  const [busy,setBusy]=useState(false),[hint,say]=useState(''),[error,warn]=useState('')
  const input=useRef(null)
  const ready=!!styles&&!!studio&&!busy
  const rows=[...local,...(only==='all'?fixed:[])].filter(t=>(!kind||t.kind===kind)&&(only!=='fav'||t.favorite)&&
    [t.name,templateKinds[t.kind],gameTemplates.find(g=>g.id===t.card)?.group].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const item=rows.find(t=>t.id===chosen)||rows[0]
  const built=fixed.includes(item)
  const applicable=item&&available.includes(item.kind)
  const applyHint=!applicable?'请切换到对应的编辑页或工坊类型后应用。':
    item.kind==='photo'&&slotCount(item)&&files.length&&files.length!==slotCount(item)?'此版式需要 '+slotCount(item)+' 张照片。':''
  function choose(row){
    select(row?.id);rename('');say('');warn('')
  }
  function reveal(row){
    filter(row.kind);search('');limit('all');choose(row)
  }
  async function run(fn){
    if(busy)return
    setBusy(true);say('');warn('')
    try{await fn()}catch(e){if(e.name!=='AbortError')warn(e.message||'操作失败，请重试')}
    finally{setBusy(false)}
  }
  async function save(row,action='add'){
    const [list,store]=row.template?[studio,saveStudio]:[styles,saveStyle]
    if(action==='remove'){
      if(!await api.confirm({title:'删除「'+row.name+'」？',text:'已应用这个模板的作品将保留。',primary:'删除',danger:true}))return
      await store(list.filter(t=>t.id!==row.id));choose(null);say('已删除模板')
    }else if(action==='change'){
      await store(list.map(t=>t.id===row.id?row:t));choose(row);say('已更新模板')
    }else{
      const next={...row,id:crypto.randomUUID(),favorite:!!row.favorite}
      await store([next,...list]);reveal(next);say('已保存「'+next.name+'」')
    }
  }
  function favorite(){
    if(built)return save({...item,favorite:true})
    return save({...item,favorite:!item.favorite},'change')
  }
  async function apply(){
    if(project)write(applyToProject(project,item))
    else{
      const caption=await captionFor(api,item,files[0])
      history.edit(null,current=>applyToPhoto(current,item,caption))
    }
    close();api.toast('已应用「'+item.name+'」，可撤销','success')
  }
  async function add(){
    const next=styleOf(kind,draft,project||history.now)
    await save(next);change('')
  }
  return <DialogLayer label="模板中心" panelClassName="mec-center" onDismiss={close}>
    <header className="me-row"><h2 tabIndex={-1} data-me-initial-focus>模板中心</h2>
      <button className="me-btn" disabled={!ready} onClick={()=>input.current.click()}><Upload size={14}/>导入本地模板</button>
      <input hidden type="file" ref={input} aria-label="选择本地模板" accept=".json,application/json" onChange={e=>{
        const file=e.target.files[0];e.target.value=''
        if(file)void run(async()=>save(readItem(await readJSON(file))))
      }}/>
      <button className="me-close" onClick={close} aria-label="关闭模板中心"><X size={16}/></button>
    </header>
    <div className="me-row mec-search">
      <label><Search size={16}/><input type="search" aria-label="搜索模板" placeholder="名称或类别" value={query} onChange={e=>{search(e.target.value);choose(null)}}/></label>
      <Select aria-label="模板分类" value={kind} onChange={e=>{filter(e.target.value);choose(null)}}>
        <option value="">全部类别</option>
        {Object.entries(templateKinds).map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </Select>
      {[[ 'all','全部'],['mine','我的'],['fav','收藏']].map(([id,name])=><button key={id} className="me-btn" aria-pressed={only===id}
        onClick={()=>{limit(id);choose(null)}}>{name}</button>)}
    </div>
    <div className="mec-split">
      <div className="mec-list" role="group" aria-label="模板列表">
        {rows.map(t=><button key={t.id} type="button" aria-pressed={t===item} onClick={()=>choose(t)}>
          <strong>{t.favorite&&<Star size={13} fill="currentColor"/>}{t.name}</strong>
          <small>{fixed.includes(t)?'内置':'个人'} · {templateKinds[t.kind]}{suffix(t)}</small>
        </button>)}
        {!rows.length&&<p>{only==='fav'?'当前分类还没有收藏。':'没有符合条件的模板。'}</p>}
      </div>
      <div className="mec-detail">{item?<><TemplatePreview {...{api,item,files,recipe:history?.now}}/>
        <div className="me-row">
          <strong>{item.name}</strong>
          <button className="me-btn" aria-label={item.favorite?'取消收藏模板':'收藏模板'} data-tip={built?'另存一份到我的收藏':item.favorite?'取消收藏':'收藏'}
            aria-pressed={!!item.favorite} onClick={()=>run(favorite)} disabled={!ready}><Star size={16} fill={item.favorite?'currentColor':'none'}/></button>
          <button className="me-btn me-primary" disabled={!ready||!!applyHint} onClick={()=>run(apply)}>应用模板</button>
        </div>
        <div className="me-row">
          <button className="me-btn" disabled={!ready} onClick={()=>run(()=>save({...item,name:item.name.slice(0,44)+' 副本',favorite:false}))}><Copy size={14}/>复制</button>
          <button className="me-btn" disabled={!ready} onClick={()=>run(async()=>say('已导出 '+await writeJSON(item.name,portable(item))))}><Download size={14}/>导出 JSON</button>
          {!built&&<button className="me-btn" disabled={!ready} onClick={()=>run(()=>save(item,'remove'))}><Trash2 size={14}/>删除</button>}
        </div>
        {!built&&<div className="me-row">
          <input aria-label="模板新名称" value={newName} placeholder={item.name} maxLength={48} onChange={e=>rename(e.target.value)}/>
          <button className="me-btn" disabled={!ready||!newName.trim()} onClick={()=>run(()=>save({...item,name:newName.trim()},'change'))}><Pencil size={14}/>重命名</button>
        </div>}
        <p>{applyHint||'预览使用已选照片或示例画面。导出仅包含模板设置和自填的图层文案，图片水印以占位形式保留。'}</p>
      </>:<p>可切换分类、导入本地文件或保存当前设置。</p>}</div>
    </div>
    {available.includes(kind)&&<div className="me-row mec-create">
      <input aria-label="保存当前样式名称" placeholder={'为当前'+templateKinds[kind]+'命名'} value={draft} maxLength={48} onChange={e=>change(e.target.value)}/>
      <button className="me-btn" onClick={()=>run(add)} disabled={!ready||!draft.trim()}><Plus size={14}/>保存当前{templateKinds[kind]}</button>
    </div>}
    {error?<p role="alert">{error}</p>:hint&&<p role="status">{hint}</p>}
  </DialogLayer>
}
