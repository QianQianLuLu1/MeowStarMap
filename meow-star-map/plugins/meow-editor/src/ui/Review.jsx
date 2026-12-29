import {useEffect,useLayoutEffect,useMemo,useState,useRef} from 'react'
import {ArrowLeft,ChevronLeft,ChevronRight,Copy,Images,ScanFace,Shirt,Trash2,Undo2,ScanLine,Check,CircleAlert} from 'lucide-react'
import {FaceBoxes} from './FaceBoxes.jsx'
import {Thumbnail} from './Thumbnail.jsx'
import {readable} from './api.js'
import {reviewPair,applyOutfits,outfitCandidates,scanReview,regroupSimilar,trashReview,restoreReview} from './review.js'
import {
  Feedback,NavIndicator,Select,Skeleton,playOwned,useContentTransition,useStackMotion,
  useMotionBudget,useMotionLevel,useMotionTokens
} from './motion/index.js'
import './review.css'

const modes=[['duplicate','重复照片',Copy],['similar','相似照片',Images],['faces','人脸检测',ScanFace],['outfits','套装标注',Shirt]]
const help={
  duplicate:'按文件大小筛选，再读取整个文件计算 SHA-256。只有内容完全一致的照片才会分在一起。',
  similar:'按构图、明暗与颜色分组。数值越小越严格。回收前复查全组文件的 SHA-256，有变化则跳过整组。',
  faces:'本机检测游戏与实拍图片，显示第一帧的人脸位置和置信度。不会识别身份或保存人脸特征。'
}
function Pager({value,count,change,label}){
  return <div className="me-row mr-pager">
    <button className="me-btn" aria-label={'上一'+label} disabled={!value} onClick={()=>change(value-1)}><ChevronLeft size={15}/></button>
    <span>{value+1} / {count} {label}</span>
    <button className="me-btn" aria-label={'下一'+label} disabled={value+1>=count} onClick={()=>change(value+1)}><ChevronRight size={15}/></button>
  </div>
}

function ReviewCard({api,edit,file,row,kind,checked,disabled,toggle,active,direction}){
  const [ratio,resize]=useState(file.width/file.height||1)
  const [url,setUrl]=useState('')
  const [broken,fail]=useState(false)
  const [loaded,setLoaded]=useState(false)
  const photo=useRef(null)
  // The unchanged reference photo keeps its DOM, focus and position across
  // pairs. The arriving photo and face boxes share one coordinate system.
  useContentTransition(photo,loaded,{group:'gallery',visible:active&&loaded,axis:'x',direction,opacity:.45})
  const face=kind==='faces'
  useEffect(()=>{
    if(!face)return
    let active=true,frameInfo=null
    api.preview({id:file.id,format:'webp',quality:92}).then(r=>{
      frameInfo=r
      if(active)setUrl(r.url)
      else if(r?.token)api.releasePreview(r)
    }).catch(()=>{if(active)fail(true)})
    return ()=>{
      active=false
      if(frameInfo?.token)api.releasePreview(frameInfo)
    }
  },[api,file.id,face])
  return <article className="mr-card" data-checked={checked}>
    <div className="mr-photo">
      <div ref={photo} style={{'--ratio':ratio}}>
        {!loaded&&!broken&&<Skeleton width="100%" height="100%" radius={0}/>}
        {broken?<Thumbnail api={api} file={file} quality="high"/>:(!face||url)&&
          <img src={face?url:api.photo(file)} alt={file.fileName} decoding="async" onLoad={e=>{resize(e.target.naturalWidth/e.target.naturalHeight);setLoaded(true)}} onError={()=>fail(true)}/>}
        {face&&loaded&&!broken&&<FaceBoxes faces={row.faces} visible={active}/>}
      </div>
    </div>
    <div className="mr-info">
      <div><strong title={file.fileName}>{file.fileName}</strong>
        <small>{file.width&&file.height?file.width+' × '+file.height+' · ':''}{readable(file.fileSize)}
          {kind==='similar'&&' · 距离 '+row.distance+'/64'}</small>
      </div>
      <button className="me-btn" onClick={()=>edit(file)}>编辑</button>
    </div>
    {face?<p className="mr-score">检测到 {row.faces.length} 张人脸{row.faces.length>0&&' · 置信度 '+row.faces.map(f=>Math.round(f.score*100)+'%').join('、')}</p>:
      <label className="mr-select"><input type="checkbox" checked={checked} disabled={disabled} onChange={toggle}/>{checked?'已选中回收':disabled?'保留此照片':'选择回收'}</label>}
  </article>
}

function ScanPanel({api,files,kind,patch,edit,busy,run,active}){
  const [limit,threshold]=useState(8)
  const [result,show]=useState(null)
  const [selected,mark]=useState(new Set())
  const [index,setIndex]=useState(0)
  const [pair,setPair]=useState(0)
  const [receipt,setReceipt]=useState(null)
  const [positive,only]=useState(false)
  const lookup=useMemo(()=>new Map(files.map(f=>[f.id,f])),[files])
  const face=kind==='faces'
  const groups=useMemo(()=>positive&&face?result?.groups.filter(g=>g[0].faces.length):result?.groups,[positive,face,result])
  const group=groups?.[index]
  const page=group&&reviewPair(group,pair)
  const retained=group?.filter(x=>!selected.has(x.id)).length
  const direction=useRef(1),results=useRef(null),placeholder=useRef(null)
  useContentTransition(results,result,{group:'feedback',visible:active&&!receipt})
  useContentTransition(placeholder,busy?'checking':result?'empty':'ready',{group:'feedback',visible:active&&!receipt,axis:'none'})
  function go(n){direction.current=n<index?-1:1;setPair(0);setIndex(n)}
  function changePair(n){direction.current=n<pair?-1:1;setPair(n)}
  function reset(value){show(value);mark(new Set());go(0);setReceipt(null)}
  const scan=()=>run(async()=>{
    const data=await scanReview(kind,files.filter(f=>!f.isDeleted),api,limit)
    reset(data)
  })
  function changeLimit(n){
    if(!result){threshold(n);return}
    run(async()=>{
      const updated=await regroupSimilar(result,n,api)
      threshold(n)
      reset(updated)
    })
  }
  function toggle(id){
    const updated=new Set(selected)
    if(updated.has(id))updated.delete(id)
    else updated.add(id)
    mark(updated)
  }
  const commit=()=>run(async()=>{
    const report=await trashReview({api,result,files,selected,patch})
    if(report)setReceipt(report)
  })
  const undo=()=>run(async()=>{
    const report=await restoreReview(api,receipt.undo?.ids??receipt.ids,patch)
    if(report.ids.length){
      setReceipt({...receipt,undo:report})
      api.toast('仍有 '+report.ids.length+' 张未确认恢复，可重试撤销','error',receipt.ids)
    }else{
      reset(null);api.toast('已撤销本次回收','success',receipt.ids)
    }
  })
  if(receipt){
    const {ids,failed,remaining,stopped,undo:pending}=receipt
    const errors=[...receipt.errors,...(pending?.errors||[])]
    const hasIssue=failed>0||!!pending||errors.length>0
    const ResultIcon=hasIssue?CircleAlert:Check
    const summaryText=(stopped?'已停止 · ':'')+'失败 '+failed+' 张 · 未处理 '+remaining+' 张'+
      (pending?' · 已撤销 '+(ids.length-pending.ids.length)+' 张，待恢复 '+pending.ids.length+' 张':'')
    return <div className="me-summary me-result-summary">
      <Feedback kind={hasIssue?'error':'status'} preset="fade" className="me-result-copy">
        <ResultIcon size={32}/>
        <h2>已回收 {ids.length} 张</h2>
        <p>{summaryText}</p>
        {errors.length>0&&<div className="mr-errors">{errors.map((s,i)=><p key={i}>{s}</p>)}</div>}
      </Feedback>
      <div className="me-row mr-result-actions">
        <button type="button" className="me-btn" onClick={()=>reset(null)} disabled={busy}>完成复核</button>
        {!!ids.length&&<button type="button" className="me-btn me-primary" disabled={busy} onClick={undo}><Undo2 size={15}/>{pending?'重试撤销':'撤销本次回收'}</button>}
      </div>
    </div>
  }
  return <>
    <div className="mr-bar me-row">
      <span>{help[kind]}</span>
      {kind==='similar'&&<Select aria-label="相似度阈值" value={limit} disabled={busy} onChange={e=>changeLimit(+e.target.value)}>
        <option value={4}>严格 · 4</option><option value={8}>标准 · 8</option><option value={12}>宽松 · 12</option>
      </Select>}
      <button className="me-btn me-primary" onClick={scan} disabled={busy||!files.length}><ScanLine size={15}/>{result?'重新扫描':'开始扫描'}</button>
    </div>
    {result&&<div className="me-row mr-results" ref={results}>
      <span>已检查 {result.rows.length-result.failed} 张{result.failed?' · '+result.failed+' 张读取失败':''}
        {face?' · 共 '+result.rows.reduce((n,r)=>n+(r.faces?.length||0),0)+' 张人脸':' · '+groups.length+' 组待复核'}
        {!!result.skippedGroups&&' · '+result.skippedGroups+' 组未通过原文件校验，请重新扫描'}</span>
      {face&&<label><input type="checkbox" checked={positive} onChange={e=>{only(e.target.checked);go(0)}}/> 只看检测到人脸的照片</label>}
      {!!groups.length&&<Pager value={index} count={groups.length} change={go} label={face?'张':'组'}/>}
    </div>}
    {group?<div className={'mr-compare'+(face?' mr-single':'')}>
      {page.map(row=><ReviewCard key={row.id} api={api} edit={edit} file={lookup.get(row.id)} row={row} kind={kind}
        active={active} direction={direction.current}
        checked={selected.has(row.id)} toggle={()=>toggle(row.id)}
        disabled={busy||(!selected.has(row.id)&&retained<2)}/>)}
    </div>:<div className="me-empty" role="status" ref={placeholder}>
      {face?<ScanFace size={38}/>:<Images size={38}/>}
      <h3>{busy?'正在检查照片…':!result?'待扫描 '+files.length+' 张照片':face?'没有符合条件的照片':'没有找到可分组的照片'}</h3>
      {!result&&!face&&<p>扫描后可并排查看。回收前需要手动勾选并确认。</p>}
    </div>}
    {group&&!face&&<div className="me-row mr-footer">
      <span>本组 {group.length} 张 · 至少保留一张</span>
      {group.length>2&&<Pager value={pair} count={group.length-1} change={changePair} label="对"/>}
      <button className="me-text-btn" disabled={busy||!selected.size} onClick={()=>mark(new Set())}>清空勾选</button>
      <button className="me-btn me-red" disabled={busy||!selected.size} onClick={commit}><Trash2 size={15}/>回收已选 {selected.size} 张</button>
    </div>}
  </>
}

function RuleList({rules,remove,busy,active}){
  const list=useStackMotion('.mr-rule',active,rules)
  const previous=useRef(null),departure=useRef(null)
  const level=useMotionLevel('feedback')
  const {pressure}=useMotionBudget()
  const tokens=useMotionTokens()
  // Record offsets relative to the list, independent of sidebar scrolling.
  // Keep only a non-interactive text copy of the removed rule while it fades.
  useLayoutEffect(()=>{
    if(!active||level==='off'||pressure>=2){previous.current=null;return}
    const root=list.current
    const before=previous.current
    const next=new Map()
    for(const row of root.querySelectorAll('.mr-rule')){
      next.set(row.dataset.rule,{row,top:row.offsetTop,text:row.firstChild.textContent})
    }
    previous.current=next
    if(!before)return
    const full=level==='full'
    const handles=[]
    const ghost=departure.current
    const clearGhost=()=>{ghost.textContent=''}
    const play=(el,frames,ms,onFinish)=>{
      const h=playOwned(el,frames,{duration:full?ms:tokens.ms.reduced,easing:tokens.ease.standard,fill:'none'},{decorative:true,pressure,onFinish})
      if(h)handles.push(h)
      else onFinish?.()
    }
    for(const [key,old] of before){
      if(next.has(key))continue
      ghost.textContent=old.text
      ghost.style.top=old.top+'px'
      play(ghost,[{opacity:1},{opacity:0}],tokens.ms.exit,clearGhost)
      break
    }
    for(const [key,{row}] of next){
      if(!before.has(key))play(row,[{opacity:0},{opacity:1}],tokens.ms.release)
    }
    return ()=>{handles.forEach(h=>h.cancel());clearGhost()}
  },[rules,active,level,pressure>=2])
  return <div ref={list} className="mr-rules">
    {rules.map((rule,i)=>{
      const key=JSON.stringify([rule.field,rule.match,rule.name])
      return <div key={key} data-rule={key} className="me-row mr-rule">
        <span>{rule.field==='tag'?'标签':'文件名'} · {rule.match} → {rule.name}</span>
        <button className="me-text-btn" disabled={busy} aria-label={'移除规则 '+rule.match} onClick={()=>remove(i)}><Trash2 size={14}/></button>
      </div>
    })}
    <div className="mr-rule-leaving" aria-hidden="true" ref={departure}/>
  </div>
}

function OutfitRow({file,options,api,checked,toggle,value,change,active}){
  const info=useRef(null),suggestion=useRef(null)
  const motion={group:'feedback',visible:active,decorative:true,distance:3}
  useContentTransition(info,file.outfit,motion)
  useContentTransition(suggestion,JSON.stringify([options,value]),motion)
  return <div className="me-row mr-outfit-row" data-checked={checked}>
    <label><input type="checkbox" checked={checked} onChange={toggle}/>
      <Thumbnail file={file} api={api}/>
      <span><strong title={file.fileName}>{file.fileName}</strong><small ref={info}>{file.outfit||'未标注'}</small></span>
    </label>
    {!!options.length&&<div className="mr-advice" ref={suggestion}>
      <Select aria-label={'建议 · '+file.fileName} value={value} onChange={e=>change(e.target.value)}>
        <option value="">暂不采用</option>
        {options.map(n=><option key={n} value={n}>{n}</option>)}
      </Select>
    </div>}
  </div>
}

function OutfitPanel({files,api,outfits,saveOutfits,busy,run,active}){
  const [name,setName]=useState('')
  const [checked,select]=useState(new Set())
  const [field,setField]=useState('filename')
  const [match,matchTo]=useState('')
  const [label,setLabel]=useState('')
  const [page,go]=useState(0)
  const [decisions,choose]=useState({})
  const [ruleNote,setRuleNote]=useState('')
  const rows=useMemo(()=>files.filter(f=>!f.isDeleted).map(f=>({file:f,options:outfitCandidates(f,outfits.rules)})),[files,outfits])
  const scope=checked.size?rows.filter(x=>checked.has(x.file.id)):rows
  const proposals=scope.map(({file,options})=>[file.id,decisions[file.id]??(options.length===1?options[0]:null)])
    .filter(([id,value])=>value&&outfits.names[id]!==value)
  const holder=useRef(null),items=useRef(null),note=useRef(null),count=useRef(null),direction=useRef(1)
  useContentTransition(items,page,{visible:active,axis:'x',direction:direction.current})
  useContentTransition(note,outfits.rules,{group:'feedback',visible:active,distance:3})
  useContentTransition(count,proposals.length,{group:'feedback',visible:active,axis:'none'})
  function changePage(n){
    direction.current=n<page?-1:1
    holder.current.scrollTop=0
    go(n)
  }
  function toggle(id){
    const next=new Set(checked)
    if(next.has(id))next.delete(id)
    else next.add(id)
    select(next)
  }
  function apply(entries,clear=false){
    run(async()=>{
      if(!entries.length)return
      const counts=new Map()
      for(const [,value] of entries)counts.set(value,(counts.get(value)||0)+1)
      const text=clear?'撤销 '+entries.length+' 张照片的本地标注，恢复图库中的原有套装。':
        '将更新 '+entries.length+' 张照片的本地标注。\n'+[...counts].map(([s,n])=>s+' · '+n+' 张').join('\n')
      if(!await api.confirm({title:clear?'恢复原有套装？':'确认套装标注？',text,primary:clear?'确认恢复':'确认标注',danger:clear}))return
      await saveOutfits(applyOutfits(outfits,entries))
      choose({});select(new Set());setName('')
      api.toast('已更新 '+entries.length+' 张照片的套装','success')
    })
  }
  async function rules(next,notice=''){
    await saveOutfits({...outfits,rules:next})
    choose({})
    setRuleNote(notice)
    if(notice)api.toast(notice,'success')
  }
  const add=()=>run(async()=>{
    const rule={field,match:match.trim(),name:label.trim()}
    if(outfits.rules.some(r=>r.field===field&&r.match===rule.match&&r.name===rule.name))throw Error('相同的规则已存在')
    await rules([...outfits.rules,rule],'已添加套装规则')
    matchTo('');setLabel('')
  })
  return <div className="mr-outfits">
    <div className="mr-sidebar">
      <h3>手动标注</h3>
      <p>作用于{checked.size?'勾选的':'当前范围内的'} {scope.length} 张照片。只保存在本插件内。</p>
      <input aria-label="套装名称" placeholder="输入套装名称" maxLength={80} value={name} onChange={e=>setName(e.target.value)}/>
      <div className="me-row">
        <button className="me-btn me-primary" disabled={busy||!scope.length||!name.trim()} onClick={()=>apply(scope.map(r=>[r.file.id,name.trim()]))}>应用标注</button>
        <button className="me-text-btn" disabled={busy||!scope.some(r=>outfits.names[r.file.id])}
          onClick={()=>apply(scope.filter(x=>outfits.names[x.file.id]).map(x=>[x.file.id,null]),true)}>恢复原值</button>
      </div>
      <h3>匹配规则</h3>
      <p>按文件名或标签包含的文字推荐套装。多条建议需要手动选择。</p>
      <div className="me-row">
        <Select aria-label="规则字段" value={field} onChange={e=>setField(e.target.value)}>
          <option value="filename">文件名</option><option value="tag">标签</option>
        </Select>
        <input aria-label="匹配内容" placeholder="包含文字" value={match} maxLength={80} onChange={e=>matchTo(e.target.value)}/>
      </div>
      <input aria-label="建议套装" placeholder="建议套装" maxLength={80} value={label} onChange={e=>setLabel(e.target.value)}/>
      <button className="me-btn" disabled={busy||!label.trim()||!match.trim()} onClick={add}>添加规则</button>
      {ruleNote&&<p role="status" ref={note} className="mr-rule-note">{ruleNote}</p>}
      <RuleList rules={outfits.rules} active={active} busy={busy}
        remove={i=>run(()=>rules(outfits.rules.filter((_,j)=>i!==j),'已移除套装规则'))}/>
    </div>
    <div className="mr-outfit-list">
      <div className="me-row mr-list-header">
        <span>照片与当前标注</span><button className="me-text-btn" disabled={!checked.size} onClick={()=>select(new Set())}>清空勾选</button>
        {rows.length>30&&<Pager value={page} count={Math.ceil(rows.length/30)} change={changePage} label="页"/>}
      </div>
      <div className="mr-list" ref={holder}>
        <div ref={items}>
          {rows.slice(page*30,page*30+30).map(({file:f,options})=><OutfitRow key={f.id} active={active} api={api}
            file={f} options={options} checked={checked.has(f.id)} toggle={()=>toggle(f.id)}
            value={decisions[f.id]??(options.length===1?options[0]:'')} change={value=>choose({...decisions,[f.id]:value})}/>)}
        </div>
      </div>
      <div className="me-row mr-footer"><span ref={count}>{proposals.length} 张有待确认的建议</span>
        <button className="me-btn me-primary" disabled={busy||!proposals.length} onClick={()=>apply(proposals)}>采用建议</button>
      </div>
    </div>
  </div>
}

export function Review({initial,close,files,api,setLocked,active=true,...rest}){
  const [kind,setKind]=useState(initial.kind)
  const [busy,lock]=useState(false)
  const body=useRef(null),nav=useRef(null),direction=useRef(1)
  useContentTransition(body,kind,{visible:active,axis:'x',direction:direction.current})
  function switchMode(id,i){
    direction.current=i<modes.findIndex(([key])=>key===kind)?-1:1
    setKind(id)
  }
  const scope=useMemo(()=>{
    const index=new Map(files.map(f=>[f.id,f]))
    return initial.images.map(f=>index.get(f.id)||f)
  },[initial,files])
  useEffect(()=>{setLocked(busy);return ()=>setLocked(false)},[busy,setLocked])
  async function run(action){
    if(busy)return
    lock(true)
    try{await action()}catch(e){api.toast(e.name==='AbortError'?'任务已停止':e.message,e.name==='AbortError'?'status':'error')}
    finally{lock(false)}
  }
  const props={...rest,files:scope,api,busy,run,kind,active}
  return <section className="mr-root">
    <header className="me-row">
      <button className="me-text-btn" disabled={busy} onClick={close}><ArrowLeft size={16}/>返回图库</button>
      <div className="me-row mr-modes" ref={nav}>
        <NavIndicator containerRef={nav} activeKey={kind}/>
        {modes.map(([id,label,Icon],i)=>
          <button className="me-btn" key={id} data-nav-key={id} aria-pressed={id===kind} disabled={busy} onClick={()=>switchMode(id,i)}><Icon size={16}/>{label}</button>)}
      </div>
      <span>{initial.selected?'所选':'筛选范围'} · {scope.filter(f=>!f.isDeleted).length} 张</span>
    </header>
    <div className="mr-body" ref={body}>
      {kind==='outfits'?(props.outfits?<OutfitPanel {...props}/>:<div className="me-empty">暂时无法读取套装，请重新打开编辑器</div>):<ScanPanel key={kind} {...props}/>}
    </div>
  </section>
}
