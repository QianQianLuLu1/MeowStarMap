import {useState,useEffect,useRef,useMemo} from 'react'
import {Star,Copy,Pencil,Check,Trash2,Plus,Upload,Download} from 'lucide-react'
import {makeStyle,applyStyle,parseStyle,groups,toneGroups} from '../recipe.js'
import {fieldCaption} from '../game.js'
import {useCollection} from './useCollection.js'
import {onError,readJSON,writeJSON} from './fileTools.js'
import {Button,Section,Level} from './controls.jsx'

const previewKeys=groups.flatMap(([group,,fields])=>fields.map(field=>[group,field]))
function StyleThumbnail({api,file,recipe,item}){
  const ref=useRef(null)
  const [visible,show]=useState(false)
  const [preview,set]=useState('')
  useEffect(()=>{
    const observer=new IntersectionObserver(([entry])=>show(entry.isIntersecting))
    observer.observe(ref.current)
    return ()=>observer.disconnect()
  },[])
  useEffect(()=>{
    if(!visible)return
    const ac=new AbortController()
    const timer=setTimeout(async()=>{
      try{
        const url=await api.proof(file.id,applyStyle(recipe,item,100),144,ac.signal)
        if(!ac.signal.aborted)set(url)
      }catch{if(!ac.signal.aborted)set('')}
    },230)
    return ()=>{clearTimeout(timer);ac.abort()}
  },[visible,file.id,item,recipe,api])
  return <img ref={ref} src={preview||api.thumb(file)} alt=""/>
}
export function Styles({api,file,history,kind}){
  const [items,save]=useCollection(api,'styles')
  const [active,choose]=useState(null)
  const [name,rename]=useState('')
  const [power,setPower]=useState(100)
  const [favorites,toggle]=useState(false)
  const input=useRef(null),seq=useRef(0)
  const tone=kind==='tone', noun=tone?'预设':'模板'
  // Changes to settings replaced by a preset do not alter any of its swatches.
  const {params,referenceId}=history.now
  const preview=useMemo(()=>({params,referenceId}),[
    kind,referenceId,params.page,params.protect,params.subject,params.matte,params.cutout,params.local,params.erasures,params.caption,
    ...previewKeys.map(([group,k])=>(tone?toneGroups:['frame','watermark']).includes(group)?null:params[k])
  ])
  const selected=items?.find(i=>i.id===active)
  const list=(items||[]).filter(i=>i.kind===kind&&(!favorites||i.favorite)).sort((a,b)=>+b.favorite-+a.favorite)
  useEffect(()=>()=>{seq.current++},[file.id])
  async function commit(next,selected){
    await save(next)
    choose(selected?.id||null);rename(selected?.name||'')
  }
  function create(style){
    const row={...style,id:crypto.randomUUID(),favorite:false}
    toggle(false)
    return commit([row,...items],row)
  }
  function modify(row){return commit(items.map(i=>i.id===row.id?row:i),row)}
  function safe(fn){return async()=>{try{await fn()}catch(e){onError(api,e)}}}
  async function apply(item,n,key){
    const current=++seq.current
    const header=item.params.captionFields&&item.params.frame==='card'?fieldCaption(await api.details(file),item.params.captionFields):undefined
    if(current!==seq.current)return
    choose(item.id);rename(item.name);setPower(n)
    history.edit(key,r=>applyStyle(r,item,n,header))
  }
  return <Section title={tone?'我的调色预设':'我的边框模板'} action={<Button title="仅显示收藏" icon={Star} active={favorites} onClick={()=>toggle(!favorites)}/>}>
    <div className="me-style-new">
      <input type="text" aria-label={noun+'名称'} value={name} maxLength={48} placeholder={'输入'+noun+'名称'} onChange={e=>rename(e.target.value)}/>
      <Button title={'另存为新'+noun} icon={Plus} disabled={!items||!name.trim()} onClick={safe(()=>create(makeStyle(kind,name,history.now)))}>新建</Button>
    </div>
    <input hidden type="file" accept=".json" ref={input} aria-label={'选择'+noun+'文件'} onChange={async e=>{
      const f=e.target.files[0];e.target.value=''
      if(f)await safe(async()=>create(parseStyle(await readJSON(f),kind)))()
    }}/>
    <div className="mep-pair">
      <Button icon={Upload} disabled={!items} onClick={()=>input.current?.click()}>导入{noun}</Button>
      <Button icon={Download} disabled={!selected} onClick={safe(async()=>{
        await writeJSON(selected.name,parseStyle(selected,kind))
        api.toast(noun+'已导出','success')
      })}>导出选中</Button>
    </div>
    {!!list.length&&<div className="me-style-list">
      {list.map(item=><Button key={item.id} active={item.id===active} title={'应用'+noun+' · '+item.name} onClick={safe(()=>apply(item,100))}>
        <StyleThumbnail {...{api,file,item}} recipe={preview}/>
        <span>{item.favorite?'★ ':''}{item.name}</span>
      </Button>)}
    </div>}
    {items&&!list.length&&<p className="mep-hint">{favorites?'还没有收藏。':'输入名称后点新建，保存当前'+(tone?'调色与细节参数。':'边框、描边和水印样式。')}</p>}
    {selected&&<>
      {tone&&<Level label="预设强度" unit="%" value={power} reset={100} change={n=>safe(()=>apply(selected,n,'style-'+selected.id))()}/>}
      <div className="mep-row">
        <Button icon={Star} active={selected.favorite} title="收藏或取消收藏" onClick={safe(()=>modify({...selected,favorite:!selected.favorite}))}/>
        <Button icon={Pencil} title="重命名" disabled={!name.trim()} onClick={safe(()=>modify({...selected,name:name.trim()}))}/>
        <Button icon={Copy} title="复制一份" onClick={safe(()=>create({...selected,name:selected.name.slice(0,44)+' 副本'}))}/>
        <Button icon={Check} title="用当前设置更新" onClick={safe(async()=>{
          if(await api.confirm({title:'更新'+noun+'？',text:'用当前效果覆盖「'+selected.name+'」。',primary:'更新'}))
            await modify({...selected,...makeStyle(kind,name.trim()||selected.name,history.now)})
        })}/>
        <Button icon={Trash2} title={'删除'+noun} onClick={safe(async()=>{
          if(await api.confirm({title:'删除'+noun+'？',text:'删除「'+selected.name+'」，已编辑的照片不受影响。',danger:true,primary:'删除'}))
            await commit(items.filter(i=>i.id!==active))
        })}/>
      </div>
    </>}
  </Section>
}
