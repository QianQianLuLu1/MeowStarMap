import {useState,useMemo,useRef,useEffect,useLayoutEffect} from 'react'
import {useMotionValue,animate} from 'motion/react'
import {useVirtualizer} from '@tanstack/react-virtual'
import {useGalleryRows} from './useGalleryRows.js'
import {Review} from './Review.jsx'
import {PanelsTopLeft,Layers,Shirt,Heart,Film,Check,Trash2,FolderInput,ChevronUp,Undo2,ChevronLeft,Play,SlidersHorizontal,Search,ScanLine,Images,Dices,CheckCheck,Square,GalleryHorizontalEnd,LoaderCircle} from 'lucide-react'
import {dayOf,deckFor,dragDirection,filterFiles,formatPlan,progressLabel,undoRoundReceipt} from './organize.js'
import {UndoDraftBatch} from './BatchPanel.jsx'
import './progress.css'
import {readable} from './api.js'
import {Thumbnail} from './Thumbnail.jsx'
import {
  Feedback,ProgressBar,Skeleton,Select,MotionPresence,MotionSurface,useMotionLevel,useMotionTokens,useMotionBudget,
  getLayerController,activity as motionActivity,playOwned,useContentTransition
} from './motion/index.js'

const choices={left:['回收站',Trash2,'←'],up:['保留',ChevronUp,'↑'],right:['收藏',Heart,'→'],down:['移动',FolderInput,'↓']}
const vectors={left:[-1,0],up:[0,-1],right:[1,0],down:[0,1]}
const tilt=x=>Math.max(-5,Math.min(5,x*.035))
const albumLabels={screenshot:'游戏截图',nikkiphotos_highquality:'高质量照片',nikkiphotos_lowquality:'低质量照片',videos:'游戏视频',magazinephotos:'杂志照',clockinphoto:'打卡照',cloudphotos:'云照片',cloudphotos_lowquality:'低质量云照片',collage:'拼图',highquality:'高质量拼图',lowquality:'低质量拼图',collagephoto:'拼图照片',customavatar:'自定义头像',customcard:'自定义名片',customhomeboardphoto:'主页照片',hometemplate:'主页模板',plantdyeing:'植物染色',diy:'DIY',xsdkqrcode:'二维码',mallpic:'商城图',video:'外部视频',movies:'游戏视频资源',profilephoto:'个人照',posephoto:'姿势照',groupphoto:'合影',storyphoto:'故事照',landscapephoto:'风景照',selfiephoto:'自拍',autophoto:'自动拍照',photostudio:'摄影棚',photoframe:'相框照',adventurephoto:'冒险照',diaryphoto:'日记照',activityphoto:'活动照',eventphoto:'事件照',festivalphoto:'节日照',missionphoto:'任务照',videoclip:'视频剪辑',custom:'自定义',unknown:'其他'}
const albumName=k=>albumLabels[k]||k?.replace(/^custom:/,'')||'其他'
const error=e=>e?.message||String(e)
const empty={album:'',date:'',kind:'',favorite:false,day:'',order:'new',quality:'',stage:'',search:''}

function PhotoLabels({status,flags}){
  const text=progressLabel(status)
  if(!text&&!flags?.length)return null
  return <span className="me-photo-labels">
    {!!flags?.length&&<b>{flags.join(' · ')}</b>}
    {!!text&&<b title={[text,status.draft?'有草稿':''].filter(Boolean).join(' · ')}>{text}</b>}
  </span>
}

function CardRound({api,deck,close,patch,edit,visible,setLocked}){
  const [choicesMade,mark]=useState([])
  const [saving,setSaving]=useState(false)
  const [tip,setTip]=useState('')
  const [dragging,setDragging]=useState(false)
  const [flight,setFlight]=useState(null)
  const [details,read]=useState(null)
  const [receipt,finish]=useState()
  const [failures,fail]=useState([])
  const [undoPending,setUndoPending]=useState(false)
  const item=deck[choicesMade.length]
  const lock=useRef(false)
  const handled=useRef(new Set()),player=useRef(),card=useRef(null)
  const galleryLevel=useMotionLevel('gallery')
  const tokens=useMotionTokens()
  const {pressure}=useMotionBudget()
  const leaving=useRef(null),arrival=useRef(null),returnFrom=useRef(null)

  // The drag owns the outer card. Arrival only animates the media inside it,
  // so a second drag never has to wait for the previous choice to settle.
  const x=useMotionValue(0),y=useMotionValue(0)
  const springsRef=useRef([])
  const springCleanupRef=useRef(null)
  const drag=useRef(null)

  const stopSprings=()=>{
    for(const s of springsRef.current){try{s.stop()}catch{ /* settled */ }}
    springsRef.current=[]
    if(springCleanupRef.current){const cleanup=springCleanupRef.current;springCleanupRef.current=null;cleanup()}
  }
  useLayoutEffect(()=>{
    stopSprings()
    drag.current=null
    setDragging(false);setTip('')
    x.jump(0);y.jump(0)
    const el=card.current
    if(!el||!visible||galleryLevel!=='full')return undefined
    const apply=()=>{
      el.style.translate=`${Math.round(x.get()*100)/100}px ${Math.round(y.get()*100)/100}px`
      el.style.rotate=tilt(x.get())+'deg'
    }
    apply()
    const un1=x.on('change',apply),un2=y.on('change',apply)
    return ()=>{
      un1();un2()
      const id=drag.current?.id
      drag.current=null
      if(id!=null&&el.hasPointerCapture?.(id))el.releasePointerCapture(id)
      stopSprings()
      el.style.translate='';el.style.rotate='';el.style.willChange=''
    }
  },[x,y,galleryLevel,visible,item?.id,receipt])

  const [fromX,fromY]=vectors[returnFrom.current]||[0,0]
  useContentTransition(arrival,item?.id,{
    group:'gallery',visible:visible&&!receipt,initial:true,axis:fromX?'x':fromY?'y':'none',
    direction:fromX||fromY||1,distance:tokens.amplitude.cardReturnShift,opacity:.54,ms:tokens.ms.switch
  })

  // Keep the actual previous media node for just one exit. Input changes
  // the queue immediately and subsequent choices replace this single layer.
  useLayoutEffect(()=>{
    if(!flight)return
    const el=leaving.current
    const done=()=>setFlight(current=>current===flight?null:current)
    if(!el||galleryLevel!=='full'||!visible||receipt||pressure>=2){done();return}
    const {dx,dy,direction}=flight
    const [vx,vy]=vectors[direction]
    const distance=Math.min(220,Math.max(84,(vx?el.clientWidth:el.clientHeight)*.22))
    const exitX=dx+vx*distance,exitY=dy+vy*distance
    const handle=playOwned(el,[
      {translate:dx+'px '+dy+'px',rotate:tilt(dx)+'deg',opacity:1},
      {translate:exitX+'px '+exitY+'px',rotate:tilt(exitX)+'deg',opacity:0}
    ],{duration:tokens.ms.exit,easing:tokens.ease.standard,fill:'none'},
    {decorative:true,pressure,onFinish:done})
    if(!handle)done()
    return ()=>handle?.cancel()
  },[flight,galleryLevel,visible,receipt,pressure>=2])

  useEffect(()=>{if(!visible)player.current?.pause()},[visible])
  useEffect(()=>{setLocked(saving);return ()=>setLocked(false)},[saving,setLocked])
  function leave(){close(handled.current)}
  useEffect(()=>{
    read(null)
    let ok=true
    if(item?.fileType==='image')api.details(item).then(info=>{if(ok)read({item,info})}).catch(()=>{})
    return ()=>{ok=false}
  },[item,api])
  function choose(direction){
    if(!item||!visible||saving||lock.current||receipt)return
    player.current?.pause()
    returnFrom.current=null
    setFlight(galleryLevel==='full'&&pressure<2?{item,direction,dx:x.get(),dy:y.get()}:null)
    mark(prev=>prev.length===choicesMade.length?[...prev,direction]:prev)
  }
  function back(index=choicesMade.length-1){
    if(saving||receipt||index<0)return
    player.current?.pause()
    setFlight(null)
    returnFrom.current=choicesMade[index]
    mark(choicesMade.slice(0,index))
  }
  const keyState=useRef(null)
  keyState.current={visible,receipt,saving,choose,back,leave}
  useEffect(()=>{
    const key=e=>{
      const s=keyState.current
      if(!s.visible||s.receipt||s.saving||e.defaultPrevented||e.isComposing)return
      if(getLayerController()?.top())return
      if(e.target?.closest?.('input,textarea,select,video,[contenteditable="true"],[role="combobox"],[role="listbox"],[data-me-portal-host]'))return
      const direction=e.key.replace('Arrow','').toLowerCase()
      if(Object.hasOwn(choices,direction)){e.preventDefault();e.stopPropagation();if(!e.repeat)s.choose(direction)}
      else if((e.ctrlKey&&e.key.toLowerCase()==='z')||e.key==='Backspace'){e.preventDefault();e.stopPropagation();if(!e.repeat)s.back()}
      else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();s.leave()}
    }
    window.addEventListener('keydown',key,true)
    return ()=>window.removeEventListener('keydown',key,true)
  },[])

  function onCardPointerDown(e){
    if(!visible||!item||item.fileType!=='image'||e.button!==0||!e.isPrimary||saving)return
    if(e.target.closest('button'))return
    stopSprings()
    drag.current={id:e.pointerId,startX:e.clientX,startY:e.clientY,offsetX:x.get(),offsetY:y.get()}
    try{e.currentTarget.setPointerCapture(e.pointerId)}catch{ /* synthetic event */ }
    if(galleryLevel==='full')e.currentTarget.style.willChange='translate, rotate'
    setDragging(true)
  }
  function onCardPointerMove(e){
    const d=drag.current
    if(!d||d.id!==e.pointerId)return
    const dx=e.clientX-d.startX,dy=e.clientY-d.startY
    const a=tokens.amplitude
    if(galleryLevel==='full'){x.set(dx+d.offsetX);y.set(dy+d.offsetY)}
    // Preserve the cue within the hysteresis band, but reserve an action
    // label and highlighted button for exactly what releasing would do.
    const direction=dragDirection(dx,dy,'',a.dragThreshold,a.dragRelease)
    const next=direction||(dragDirection(dx,dy,d.direction,a.dragThreshold,a.dragRelease)?'pending':'')
    if(direction||!next)d.direction=direction
    if(next!==d.tip){d.tip=next;setTip(next)}
  }
  function finishCardDrag(e,cancelled=false){
    const d=drag.current
    if(!d||(e&&d.id!==e.pointerId))return
    drag.current=null
    setDragging(false)
    const dx=cancelled?0:e.clientX-d.startX,dy=cancelled?0:e.clientY-d.startY
    const direction=cancelled?'':dragDirection(dx,dy,'',tokens.amplitude.dragThreshold,tokens.amplitude.dragRelease)
    setTip('')
    try{if(e?.currentTarget?.hasPointerCapture?.(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId)}catch{ /* released */ }
    stopSprings()
    if(direction){
      choose(direction)
      return
    }
    if(galleryLevel==='full'&&(Math.abs(x.get())>0.5||Math.abs(y.get())>0.5)){
      const release=motionActivity.begin()
      let settled=false,left=2
      const cleanupOnce=()=>{if(settled)return;settled=true;release();if(card.current)card.current.style.willChange=''}
      springCleanupRef.current=cleanupOnce
      const onOne=()=>{if(settled)return;left--;if(left<=0){springCleanupRef.current=null;cleanupOnce()}}
      springsRef.current=[
        animate(x,0,{type:'spring',bounce:0.18,duration:tokens.ms.returnCard/1000,onComplete:onOne}),
        animate(y,0,{type:'spring',bounce:0.18,duration:tokens.ms.returnCard/1000,onComplete:onOne})
      ]
    }else{
      x.jump(0);y.jump(0)
      if(card.current)card.current.style.willChange=''
    }
  }

  async function commit(){
    if(!choicesMade.length||lock.current)return
    const moves=choicesMade.includes('down')
    const history=[]
    const problems=[]
    setSaving(true);lock.current=true
    try{
      const dir=moves?(await api.invoke('import:pick-directory'))?.path:null
      if(moves&&!dir)return // user cancelled directory choice: silent normal return
      const counts=Object.entries(choices).map(([k,[v]])=>[v,choicesMade.filter(d=>k===d).length]).filter(x=>x[1])
      if(!await api.confirm({title:'确认整理这组文件？',text:counts.map(([label,n])=>label+' '+n+' 项').join(' · ')+(dir?'\n移动到 '+dir:'')+'\n回收站中的文件可在宿主内恢复。',primary:'确认整理',danger:choicesMade.includes('left')}))return
      for(const [i,d] of choicesMade.entries()){
        const f=deck[i],id=f.id
        if(d==='up'){handled.current.add(id);continue}
        try{
          const before=await api.invoke('media:get',{id})
          if(before.isDeleted||before.filePath!==f.filePath||before.isMissing)throw Error('文件状态已变化')
          if(d==='left'){
            const r=await api.invoke('media:trash',{ids:[id]})
            if(!r?.affected)throw Error('宿主未移动到回收站')
            history.push({d,before});patch({id,isDeleted:true})
          }else if(d==='right'&&!before.isFavorite){
            const r=await api.invoke('media:set-favorite',{id,favorite:true})
            if(r?.updated===false)throw Error('宿主未确认收藏')
            const after=await api.invoke('media:get',{id})
            if(!after?.isFavorite)throw Error('收藏状态未生效')
            history.push({d,before});patch(after)
          }else if(d==='down'){
            const r=await api.invoke('media:transfer',{ids:[id],mode:'move',targetDir:dir})
            if(!r?.affected)throw Error(r?.failed?.[0]?.message||'移动失败')
            history.push({d,before,to:r.files?.[0]?.filePath})
            patch(r.files?.[0]||await api.invoke('media:get',{id}))
          }
          handled.current.add(id)
        }catch(e){problems.push(f.fileName+' · '+error(e))}
      }
      finish(history);fail(problems)
    }catch(e){api.toast(error(e),'error')}
    finally{setSaving(false);lock.current=false}
  }

  async function undo(){
    if(!receipt?.length||saving||lock.current)return
    setSaving(true);lock.current=true
    try{
      const {remaining,problems}=await undoRoundReceipt(receipt,{invoke:api.invoke,patch})
      finish(remaining);fail(problems);setUndoPending(remaining.length>0)
      if(!remaining.length){
        // Toast only AFTER all restores were verified by media:get.
        api.toast('已撤销本组更改','success')
        close([])
      }
    }catch(e){
      api.toast(error(e),'error')
    }finally{
      setSaving(false);lock.current=false
    }
  }

  const metadata=details?.item===item?details?.info:null
  const caption=[metadata?.photo?.place,metadata?.photo?.weather!=null?'天气 '+metadata.photo.weather:'',metadata?.exif?.model,metadata?.exif?.focalLength?metadata.exif.focalLength+' mm':null,...item?.tags||[]].filter(Boolean).join(' · ')
  const activeCard=!!item&&!receipt
  const cards=activeCard?[item]:[]
  if(flight&&!receipt&&flight.item!==item)cards.push(flight.item)
  return <div className="me-round">
    <div className="me-row"><button className="me-btn" disabled={saving} onClick={leave}><ChevronLeft size={15}/>返回图库</button>
      <strong>滑卡整理</strong><span>{choicesMade.length} / {deck.length}</span><ProgressBar label="本组整理进度" max={deck.length} value={choicesMade.length}/>
      {item&&!receipt&&<button className="me-btn" disabled={saving} onClick={()=>edit(item)}>编辑当前素材</button>}
    </div>
    <div className="me-stage">
      {cards.map(file=>{
        const outgoing=file!==item
        return <div key={file.id} ref={outgoing?leaving:card} className={outgoing?'me-card-leaving':'me-card'}
          aria-hidden={outgoing||undefined} inert={outgoing||undefined}
          data-draggable={!outgoing&&file.fileType==='image'} data-dragging={!outgoing&&dragging}
          onPointerDown={onCardPointerDown} onPointerMove={onCardPointerMove} onPointerUp={e=>finishCardDrag(e,false)}
          onPointerCancel={e=>finishCardDrag(e,true)} onLostPointerCapture={e=>{if(!outgoing&&drag.current)finishCardDrag(e,true)}}>
          <div className="me-card-media" ref={outgoing?null:arrival}>
            {file.fileType==='image'?<img src={api.photo(file)} draggable="false" alt={file.fileName}/>:<video ref={outgoing?null:player} src={api.photo(file)} controls={!outgoing}/>}
          </div>
          {!outgoing&&tip&&<strong data-type={tip}>{tip==='pending'?'松手回正':choices[tip][0]}</strong>}
        </div>
      })}
      {activeCard?<div className="me-caption"><b>{item.fileName}</b> · {dayOf(item)} · {readable(item.fileSize)}{caption&&' · '+caption}</div>
      :<div className="me-summary me-result-summary">
      <Feedback kind={failures.length?'error':'status'} preset="fade" className="me-result-copy">
        <CheckCheck size={32}/><h2>{!receipt?'检查本组安排':undoPending?'部分更改未撤销':failures.length?'部分操作未完成':'整理结果'}</h2>
        <div className="me-row me-result-counts">{Object.entries(choices).map(([k,[label]])=><span key={k}>{label} · {choicesMade.filter(d=>d===k).length}</span>)}</div>
        {receipt&&receipt.length>0&&<p>{undoPending?`仍有 ${receipt.length} 项更改未撤销，可重试撤销。`:`已完成 ${receipt.length} 项更改，可撤销。`}</p>}
        {!!failures.length&&<div className="mr-errors">{failures.map((f,i)=><p key={i}>{f}</p>)}</div>}
      </Feedback>
      {!receipt&&<RoundReviewList items={choicesMade} deck={deck} saving={saving} api={api} onBack={back}/>}
      </div>}
    </div>
    <div className="me-row me-controls">
      {receipt?<><button className="me-btn" disabled={!receipt.length||saving} onClick={undo}><Undo2 size={15}/>{undoPending?'重试撤销':'撤销本组更改'}</button><button className="me-btn me-primary" disabled={saving} onClick={leave}>完成</button></>:
        <><button className="me-btn" disabled={!choicesMade.length||saving} onClick={()=>back()}><Undo2 size={15}/>上一步</button>
        {item&&Object.entries(choices).map(([k,[label,Icon,arrow]])=><button className="me-btn" key={k} data-type={k} data-target={tip===k} onClick={()=>choose(k)} disabled={saving}><Icon size={16}/>{label}<kbd>{arrow}</kbd></button>)}
        <button className="me-btn me-primary" disabled={!choicesMade.length||saving} onClick={commit}>{saving?'处理中…':item?'提前结算':'提交本组'}</button></>}
    </div>
  </div>
}

function RoundReviewList({items,deck,saving,api,onBack}){
  const boxRef=useRef(null)
  const [cols,setCols]=useState(7)
  useLayoutEffect(()=>{
    const el=boxRef.current
    if(!el)return undefined
    const update=()=>{const w=el.clientWidth;if(w>0)setCols(Math.max(2,Math.min(8,Math.floor(w/86))))}
    update()
    if(typeof ResizeObserver==='undefined')return undefined
    const ro=new ResizeObserver(update)
    ro.observe(el)
    return ()=>ro.disconnect()
  },[])
  const rows=Math.ceil(items.length/cols)
  const virtual=useVirtualizer({count:rows,getScrollElement:()=>boxRef.current,estimateSize:()=>82,overscan:3})
  return <div className="me-review" ref={boxRef}>
    <div style={{height:virtual.getTotalSize(),position:'relative'}}>
      {virtual.getVirtualItems().map(v=>{
        const slice=items.slice(v.index*cols,(v.index+1)*cols)
        return <div key={v.key} className="me-review-row" style={{transform:`translateY(${v.start}px)`}}>
          {slice.map((d,j)=>{const i=v.index*cols+j;const f=deck[i];return f?<button type="button" key={f.id} title="点按返回此项" disabled={saving} onClick={()=>onBack(i)}>
            <Thumbnail api={api} file={f}/><span>{choices[d][0]}</span>
          </button>:null})}
        </div>
      })}
    </div>
  </div>
}

export function Organize({files,api,outfits,saveOutfits,patch,edit,create,round,picker,loading,visible,active=visible,cancelPick,setLocked}){
  const [filters,setFilters]=useState(empty)
  const [review,setReview]=useState(null)
  const [marked,mark]=useState(new Set())
  const [analysis,record]=useState(new Map())
  const [deck,setDeck]=useState(null)
  const [completed,complete]=useState(new Set())
  const [random,randomize]=useState(true)
  const grid=useRef(),contentRef=useRef(null),selectionRef=useRef(null),search=useRef(null)
  const selectAll=useRef(null)
  const panel=useRef(null),returnAnchor=useRef(null)
  const galleryLevel=useMotionLevel('gallery')
  const {pressure}=useMotionBudget()
  const tokens=useMotionTokens()
  const view=picker?'picker':deck?'round':review?'review':'grid'
  const gridActive=active&&(view==='grid'||view==='picker')
  useContentTransition(panel,view,{visible:active,axis:'x',direction:view==='grid'?-1:1})

  const albums=useMemo(()=>[...new Set(files.map(f=>f.albumKey).filter(Boolean))],[files])
  const [catalog,saveCatalog]=useState(new Map())
  const [formatIssue,setFormatIssue]=useState('')
  const [formatFailed,setFormatFailed]=useState(false)
  const [attempt,retryFormats]=useState(0)
  const [progressById,indexProgress]=useState(null)
  const [problem,showProblem]=useState('')
  const [revision,refreshProgress]=useState(0)
  useEffect(()=>{
    let timer
    const stop=api.state.subscribe('progress',()=>{
      clearTimeout(timer)
      timer=setTimeout(()=>refreshProgress(n=>n+1),80)
    })
    return ()=>{clearTimeout(timer);stop()}
  },[api])
  useEffect(()=>{
    if(!gridActive||loading)return
    const ac=new AbortController()
    showProblem('')
    api.state.progress(files,ac.signal).then(map=>{
      if(!ac.signal.aborted)indexProgress(map)
    }).catch(e=>{
      if(ac.signal.aborted)return
      indexProgress(null);showProblem(error(e))
    })
    return ()=>ac.abort()
  },[api,files,gridActive,loading,revision])
  const kind=visible&&!loading&&(picker||(!deck&&!review))&&['animated','panorama','wide'].includes(filters.kind)?filters.kind:''
  const plan=useMemo(()=>formatPlan(files,catalog),[files,catalog])
  const filtered=useMemo(()=>filterFiles(plan.stamped,{...filters,progressById},analysis),[plan,filters,analysis,progressById])
  const checkingProgress=!!filters.stage&&!progressById&&!problem
  const checking=checkingProgress||!!kind&&plan.missing.length>0&&!formatIssue
  useEffect(()=>{
    setFormatIssue('');setFormatFailed(false)
    if(plan.kept.size!==catalog.size)saveCatalog(plan.kept)
    if(!kind||!plan.missing.length)return
    const controller=new AbortController()
    api.foreground((signal,progress)=>api.scanFiles('inspect',plan.missing,'检查动画和全景',{signal,progress}),controller.signal)
      .then(rows=>{
        if(controller.signal.aborted)return
        const next=plan.merge(rows)
        saveCatalog(next)
        const failed=plan.missing.length+plan.kept.size-next.size
        if(failed){setFormatIssue(failed+' 张照片无法读取格式');setFormatFailed(true)}
      }).catch(e=>{
        if(!controller.signal.aborted){
          const stopped=e.name==='AbortError'
          setFormatIssue(stopped?'格式检查已停止':error(e))
          setFormatFailed(!stopped)
        }
      })
    return ()=>controller.abort()
    // The cache is the output of this pass. Retry failed reads only on a new request.
  },[api,files,kind,attempt])
  useEffect(()=>{
    const available=new Set(files.filter(f=>!f.isDeleted&&!f.isMissing&&!f.isCorrupted).map(f=>f.id))
    mark(old=>old.size?new Set([...old].filter(id=>available.has(id))):old)
  },[files])
  const picked=useMemo(()=>filtered.filter(f=>marked.has(f.id)),[filtered,marked])
  // Search stays synchronous. Only a change of result *state* (or an explicit
  // filter command) fades the result surface, never each keystroke or scroll.
  const resultState=filtered.length?'items':loading?'loading':checking?'checking':'empty'
  const filterKey=JSON.stringify({...filters,search:undefined,resultState})
  useContentTransition(contentRef,filterKey,{group:'gallery',visible:gridActive,axis:'none',opacity:.74,ms:tokens.ms.release})
  useContentTransition(selectionRef,picked.length>0,{group:'controls',visible:gridActive,distance:3,ms:tokens.ms.quick})

  const {cols,virtual,capture}=useGalleryRows(grid,filtered,gridActive,returnAnchor,galleryLevel,pressure)
  const filter=changes=>{
    if(!Object.hasOwn(changes,'search')&&grid.current?.scrollTop===0)capture()
    setFilters(old=>({...old,...changes}));complete(new Set());if(grid.current)grid.current.scrollTop=0
  }

  function editFromGrid(file,button){
    const top=button.getBoundingClientRect().top-grid.current.getBoundingClientRect().top
    returnAnchor.current={id:file.id,top}
    edit(file,button.querySelector('img'))
  }
  // The same grid can be hidden by the editor for a long time. Re-locate by
  // media ID after a resize or library refresh, then restore exact pixel offset
  // once the virtual row exists. Never focus a stale row behind a modal.
  useLayoutEffect(()=>{
    const anchor=returnAnchor.current,el=grid.current
    if(!anchor||!el||!gridActive||!visible)return
    const index=filtered.findIndex(file=>file.id===anchor.id)
    let frame=0,attempts=0,highlight=null
    const input=new window.AbortController()
    const interrupt=()=>{
      if(returnAnchor.current!==anchor)return
      returnAnchor.current=null
      virtual.cancelScroll()
      input.abort()
    }
    for(const type of ['pointerdown','keydown','wheel']){
      document.addEventListener(type,interrupt,{signal:input.signal,capture:true,passive:true})
    }
    function locate(){
      if(returnAnchor.current!==anchor||!el.isConnected||el.closest('[hidden],[inert]'))return
      const tile=Array.from(el.querySelectorAll('.me-tile')).find(n=>n.dataset.mediaId===String(anchor.id))
      const button=tile?.querySelector('.me-tile-photo')
      if(!button&&index>=0&&attempts++<6){
        if(attempts===1)virtual.scrollToIndex(Math.floor(index/cols),{align:'start'})
        frame=requestAnimationFrame(locate)
        return
      }
      if(!button){
        input.abort()
        returnAnchor.current=null
        search.current?.focus({preventScroll:true})
        return
      }
      virtual.cancelScroll()
      const rect=button.getBoundingClientRect()
      const top=Math.max(0,Math.min(anchor.top,el.clientHeight-rect.height))
      const target=Math.max(0,Math.min(el.scrollHeight-el.clientHeight,el.scrollTop+rect.top-el.getBoundingClientRect().top-top))
      if(Math.abs(el.scrollTop-target)>1&&attempts++<6){
        virtual.scrollToOffset(target)
        frame=requestAnimationFrame(locate)
        return
      }
      input.abort()
      returnAnchor.current=null
      button.focus({preventScroll:true})
      if(galleryLevel!=='off'){
        highlight=playOwned(button.querySelector('.me-return-ring'),[{opacity:1},{opacity:0}],
          {duration:galleryLevel==='full'?tokens.ms.panel+tokens.ms.release:tokens.ms.reduced,easing:tokens.ease.standard,fill:'none'},
          {decorative:true,pressure})
      }
    }
    // A hidden viewport may have changed column count. Let React commit
    // that geometry before focusing a tile that would otherwise be replaced.
    frame=requestAnimationFrame(locate)
    return ()=>{input.abort();if(frame)cancelAnimationFrame(frame);highlight?.cancel()}
  },[gridActive,visible,cols,filtered,virtual,galleryLevel])

  useEffect(()=>{if(picker)mark(new Set())},[picker])
  function flip(id){mark(old=>{const next=new Set(old);next.has(id)?next.delete(id):next.add(id);return next})}
  function day(){
    const days=[...new Set(files.filter(f=>!f.isDeleted&&(!filters.album||f.albumKey===filters.album)).map(dayOf).filter(Boolean))]
    if(days.length)filter({date:'random',day:days[Math.floor(Math.random()*days.length)]})
  }
  const scope=picked.length?picked:filtered
  function openReview(kind){
    const images=scope.filter(f=>f.fileType==='image')
    if(!images.length)return api.toast('请先选择照片')
    setReview({kind,images,selected:!!picked.length})
  }
  const remaining=useMemo(()=>picked.length?picked:filtered.filter(f=>!completed.has(f.id)),[filtered,picked,completed])
  function finishRound(ids){
    complete(prev=>new Set([...prev,...ids]))
    setDeck(null);mark(new Set())
  }
  async function scan(){
    const images=scope.filter(f=>f.fileType==='image')
    if(!images.length)return api.toast('请先选择照片')
    if(!await api.confirm({title:'检查照片质量',text:`将分析 ${images.length} 张照片的清晰度、暗光和曝光。结果仅供复核，保留全部原图。`,primary:'开始检查'}))return
    try{
      const summary=await api.foreground(async(signal,progress)=>{
        const next=new Map(analysis)
        let failures=0,total=0,count=0,completed=0,firstError=''
        for(const f of images){
          progress('分析照片质量',completed,images.length)
          try{
            const result=await api.analyze(f.id,signal)
            next.set(f.id,result);total++;completed++
            if(result.flags.length)count++
          }catch(e){
            completed++
            if(signal.aborted||e.name==='AbortError')break
            failures++;if(!firstError)firstError=error(e)
            if(failures>=3&&total===0){record(next);break}
          }
          progress('分析照片质量',completed,images.length)
        }
        return {next,total,count,failures,firstError}
      })
      // Progress pill has already been cleared by foreground's finally block.
      record(summary.next)
      if(summary.failures>0)api.toast(`已检查 ${summary.total} 张 · ${summary.count} 张待复核 · ${summary.failures} 张失败${summary.firstError?'（'+summary.firstError+'）':''}`,'error')
      else api.toast(`已检查 ${summary.total} 张 · ${summary.count} 张待复核`,'success')
      if(summary.count>0)filter({quality:'all'})
    }catch(e){api.toast(error(e),'error')}
  }
  return <div className="me-page" ref={panel}>
  {review&&<div className="me-page" hidden={picker}><Review {...{files,api,edit,patch,setLocked,outfits,saveOutfits}} active={active&&!picker} initial={review} close={()=>setReview(null)}/></div>}
  {deck&&<div className="me-page" hidden={picker}><CardRound {...{api,deck,patch,edit,setLocked}} visible={visible&&!picker} close={finishRound}/></div>}
  <div className="me-organize" hidden={!!(deck||review)&&!picker}>
    <section className="me-tools">
      <div className="me-row me-headline"><div><h2>{picker?'选择编辑素材':'我的影像'}</h2><span>{filtered.length.toLocaleString()} 项{picked.length?' · 已选 '+picked.length:''}</span></div>
        <div className="me-row">
          {picker?<button className="me-btn" onClick={cancelPick}><ChevronLeft size={15}/>{deck?'继续滑卡':'退出选图'}</button>:<>
          <button className="me-btn" disabled={!scope.length} onClick={()=>openReview('duplicate')}><Layers size={16}/>智能整理</button>
          <button className="me-btn" disabled={!scope.length||!outfits} onClick={()=>openReview('outfits')}><Shirt size={16}/>套装标注</button>
          <button className="me-btn" disabled={!scope.length} onClick={scan}><ScanLine size={16}/>质量检查</button>
          <button className="me-btn" onClick={()=>randomize(!random)} title="切换滑卡顺序">{random?<Dices size={16}/>:<GalleryHorizontalEnd size={16}/>}{random?'随机':'顺序'}</button>
          <button className="me-btn me-primary" disabled={!scope.length} onClick={()=>{
            if(!remaining.length)complete(new Set())
            setDeck(deckFor(remaining.length?remaining:scope,round,random))
          }}><Play size={14} fill="currentColor"/>{!remaining.length&&scope.length?'再整理':completed.size&&remaining.length?'下一组':'开始整理'} · {Math.min(round,remaining.length||scope.length)}</button></>}
        </div>
      </div>
      <div className="me-filters">
        <label className="me-find"><Search size={15}/><input ref={search} aria-label="搜索照片" placeholder="文件名、套装、标签" value={filters.search} onChange={e=>filter({search:e.target.value})}/></label>
        <Select aria-label="相册" value={filters.album} onChange={e=>filter({album:e.target.value})}><option value="">全部相册</option>{albums.map(k=><option key={k} value={k}>{albumName(k)}</option>)}</Select>
        <Select aria-label="媒体类型" value={filters.kind} onChange={e=>filter({kind:e.target.value})}><option value="">全部类型</option><option value="image">照片</option><option value="video">视频</option><option value="screen">本地截屏</option><option value="animated">动图 · GIF / WebP</option><option value="panorama">全景照片</option><option value="wide">疑似全景 · 宽幅</option></Select>
        {kind&&formatIssue&&<><span role={formatFailed?'alert':'status'}>{formatIssue}</span><button type="button" className="me-btn" disabled={checking} onClick={()=>retryFormats(n=>n+1)}>重新检查</button></>}
        <Select aria-label="筛选日期" value={filters.date} onChange={e=>e.target.value==='random'?day():filter({date:e.target.value,day:dayOf({createdAt:new Date()})})}><option value="">全部日期</option><option value="today">今天</option><option value="anniversary">历史今天</option><option value="day">指定日期</option><option value="random">随机一天</option></Select>
        {['day','random'].includes(filters.date)&&<input type="date" aria-label="日期" value={filters.day} onChange={e=>filter({date:'day',day:e.target.value})}/>}
        {filters.date==='random'&&<button type="button" className="me-btn" aria-label="再选一天" data-tip="随机换一天" onClick={day}><Dices size={15}/></button>}
        <Select aria-label="排序" value={filters.order} onChange={e=>filter({order:e.target.value})}><option value="new">最近拍摄</option><option value="old">最早拍摄</option><option value="big">体积从大到小</option></Select>
        <Select aria-label="编辑进度" value={filters.stage} onChange={e=>filter({stage:e.target.value})}>
          <option value="">全部进度</option><option value="original">未修图</option><option value="edited">已修图</option>
          <option value="draft">有草稿</option><option value="exported">已导出</option><option value="modified">导出后有修改</option>
        </Select>
        {filters.stage&&problem&&<><span role="alert">无法读取进度 · {problem}</span><button type="button" className="me-btn" onClick={()=>refreshProgress(n=>n+1)}>重试</button></>}
        {analysis.size>0&&<Select aria-label="质量结果" value={filters.quality} onChange={e=>filter({quality:e.target.value})}><option value="">所有质量</option><option value="all">待复核</option>{['模糊','暗光','过曝'].map(s=><option key={s}>{s}</option>)}</Select>}
        <button type="button" className="me-btn me-favorite" aria-pressed={filters.favorite} data-tip="只看收藏" aria-label="只看收藏" onClick={()=>filter({favorite:!filters.favorite})}><Heart size={15}/></button>
        <button type="button" className="me-text-btn" onClick={()=>filter(empty)}>重置</button>
        {!picker&&<UndoDraftBatch compact api={api} active={gridActive} setBusy={setLocked}/>}
      </div>
    </section>
    <div className="me-grid" ref={grid}>
      {filtered.length===0?(loading&&!files.length
        ?<div ref={contentRef} className="me-skeleton-grid" role="status" aria-label="正在读取图库">{Array.from({length:10},(_,i)=><Skeleton key={i} height={148} radius={12}/>)}</div>
        :<div ref={contentRef} className="me-empty" role="status">{loading||checking?<LoaderCircle className="me-spin"/>:<Images size={38}/>}<h3>{loading?'正在读取图库':checkingProgress?'正在读取编辑进度':checking?'正在检查动画和全景':files.length?'没有符合条件的影像':'图库中还没有可用的影像'}</h3>{!loading&&!checking&&<p>{files.length?'换一个筛选条件或重置筛选。':'请在喵星图中导入照片，再刷新此页面。'}</p>}</div>):
      <div ref={contentRef} style={{height:virtual.getTotalSize(),position:'relative'}}>{virtual.getVirtualItems().map(v=>
        <div className="me-strip" key={v.key} data-index={v.index} style={{transform:`translateY(${v.start}px)`,gridTemplateColumns:`repeat(${cols},minmax(0,1fr))`}}>
          {filtered.slice(v.index*cols,(v.index+1)*cols).map(f=><article className="me-tile" key={f.id} data-media-id={f.id} data-selected={marked.has(f.id)}>
            <button type="button" className="me-tile-photo" title={f.fileName} aria-pressed={picker||marked.size>0?marked.has(f.id):undefined} onClick={e=>picker||marked.size>0?flip(f.id):editFromGrid(f,e.currentTarget)}>
              <Thumbnail api={api} file={f} quality="high"/>
              <span className="me-return-ring" aria-hidden="true"/>
              {(f.fileType==='video'||f.isFavorite)&&<span className="me-badges">{f.fileType==='video'&&<Film size={15}/>}{f.isFavorite&&<Heart fill="currentColor" size={15}/>}</span>}
              <PhotoLabels status={progressById?.get(f.id)} flags={analysis.get(f.id)?.flags}/>
            </button>
            <button type="button" className="me-select" title={'选择 '+f.fileName} aria-label={'选择 '+f.fileName} aria-pressed={marked.has(f.id)} onClick={()=>flip(f.id)}><Check size={15} aria-hidden="true"/></button>
            <footer><span>{dayOf(f)}</span><span>{readable(f.fileSize)}</span></footer>
          </article>)}
        </div>)}</div>}
    </div>
    <footer className="me-selection me-row">
      <button ref={selectAll} className="me-text-btn" disabled={!filtered.length} onClick={()=>mark(picked.length===filtered.length?new Set():new Set(filtered.map(x=>x.id)))}>{picked.length&&picked.length===filtered.length?<CheckCheck size={15}/>:<Square size={15}/>}{picked.length&&picked.length===filtered.length?'取消全选':'全选当前结果'}</button>
      <span ref={selectionRef} role="status">{picked.length?'已选 '+picked.length+' 项':picker?'点选一张或多张素材':'点击照片编辑，勾选后可批量处理'}</span>
      <MotionPresence initial={false}>
        {picked.length>0&&<MotionSurface as="button" type="button" key="clear" group="controls" preset="fade"
          className="me-text-btn me-clear" onClick={()=>{
            selectAll.current?.focus({preventScroll:true})
            mark(new Set())
          }}>清空选择</MotionSurface>}
      </MotionPresence>
      {picked.length>=2&&picked.every(f=>f.fileType==='image')&&<button type="button" className="me-btn" onClick={()=>{
        if(picked.length>36)api.toast('回忆视频最多 36 张，已选用当前顺序的前 36 张')
        create(picked.slice(0,36),'memory')
      }}><Film size={15}/>回忆视频</button>}
      {picked.length>0&&<button className="me-btn me-to-studio" onClick={()=>create(picked)}><PanelsTopLeft size={15}/>去工坊</button>}
      <button className="me-btn me-primary" disabled={!picked.length} onClick={()=>edit(picked)}><SlidersHorizontal size={15}/>{picked.length>1?'批量编辑':'编辑所选'}</button>
    </footer>
  </div></div>
}
