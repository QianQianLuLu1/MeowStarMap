import {useCallback,useEffect,useId,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {PanelsTopLeft,Aperture,GalleryHorizontalEnd,SlidersHorizontal,ChartNoAxesCombined,Orbit,RefreshCw,Settings2,X,OctagonAlert,LoaderCircle} from 'lucide-react'
import {createApi} from './api.js'
import {effectiveFiles} from './review.js'
import {patchLibrary} from './organize.js'
import {Studio,studioRequest} from './studio/Studio.jsx'
import {Preferences,Customize,usePreferences} from './Workbench.jsx'
import {Guide,Welcome,useGuide,guideTip} from './Guide.jsx'
import {Recovery} from './studio/Recovery.jsx'
import {Backup} from './Backup.jsx'
import {Organize} from './Organize.jsx'
import Editor from './Editor.jsx'
import {photoOrigin} from './PhotoHandoff.jsx'
import {Insights,Memories} from './Insights.jsx'
import {
  MotionProvider,useMotion,motionAttributes,motionDurationStyle,MotionPresence,MotionSurface,
  Toast,ProgressBar,NavIndicator,MotionSettings,DialogLayer,Select,TooltipRoot,
  useModalOcclusion,useMotionTokens,useHostThemeMode,useMotionRoot,useContentTransition,useStackMotion
} from './motion/index.js'
import './style.css'

const tabs=[['organize','整理',GalleryHorizontalEnd],['edit','编辑',SlidersHorizontal],['studio','工坊',PanelsTopLeft],['insights','洞察',ChartNoAxesCombined],['memories','回顾',Orbit]]
function message(e){return e?.message||String(e)}
function normToastKind(kind){return kind==='alert'?'error':kind||'status'}

export function App(props){
  return <MotionProvider ctx={props.ctx}><TooltipRoot/><Workbench {...props}/></MotionProvider>
}

function Workbench({ctx,sdk,initial}){
  const motion=useMotion()
  const tokens=useMotionTokens()
  const tokensRef=useRef(tokens)
  tokensRef.current=tokens
  const theme=useHostThemeMode()

  const [page,setPage]=useState(initial?.length?'edit':'organize')
  const [selectedIds,setIds]=useState(()=>initial?.map(f=>f.id)||[])
  const [library,setLibrary]=useState(()=>({raw:initial||[]}))
  const [outfits,setOutfits]=useState(null)
  // A completed report and the list it describes must become visible in the
  // same commit. Only that exact list and outfit revision may reuse the view.
  const files=useMemo(()=>library.view&&library.outfits===outfits
    ?library.view:effectiveFiles(library.raw,outfits),[library,outfits])
  const selection=useMemo(()=>{
    if(!selectedIds.length)return []
    const index=new Map(files.map(f=>[f.id,f]))
    return selectedIds.map(id=>index.get(id)).filter(f=>f&&!f.isDeleted&&!f.isMissing&&!f.isCorrupted)
  },[files,selectedIds])
  const [locked,setLocked]=useState(false)
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(true)
  const [version,refresh]=useState(0)
  const [state,ready]=useState('')
  const [warnDismissed,setWarnDismissed]=useState(false)
  const [progress,update]=useState(null)
  const [dialog,ask]=useState(null)
  const [settings,showSettings]=useState(false)
  const [custom,customize]=useState(false)
  const [backup,showBackup]=useState(false)
  const [recovery,showRecovery]=useState(false),[recoverable,remind]=useState(0)
  function openRecovery(){showSettings(false);showRecovery(true);remind(0)}
  const [studio,send]=useState(null)
  const [round,setRound]=useState(16)
  const [picker,setPicker]=useState(false)
  const [session,setSession]=useState(0)
  const [docVisible,setDocVisible]=useState(()=>typeof document==='undefined'||!document.hidden)
  const modalOcclusion=useModalOcclusion()

  const data=useRef(),toastTimer=useRef(0),resolve=useRef()
  const rootRef=useRef(null)
  const attachRoot=useMotionRoot(rootRef)
  const banners=useStackMotion('.me-warning'),floating=useStackMotion('.me-progress,.me-toast')
  const navRef=useRef(null),mainRef=useRef(null)
  const origin=useRef(null)
  const progressAnchorRef=useRef(null),hadProgressRef=useRef(false),progressReturnFocus=useRef(null)
  data.current={files,outfits}

  const [notice,setNotice]=useState(null)
  const noticeRef=useRef(null)
  const toastSeq=useRef(0),remainingMs=useRef(0),timerStart=useRef(0)

  function stopToastTimer(){clearTimeout(toastTimer.current);toastTimer.current=0}
  function runToastTimer(ms){
    stopToastTimer()
    remainingMs.current=ms
    timerStart.current=performance.now()
    toastTimer.current=setTimeout(()=>{toastTimer.current=0;noticeRef.current=null;setNotice(null)},ms)
  }
  const dismissToast=useCallback(()=>{stopToastTimer();noticeRef.current=null;setNotice(null)},[])
  const pauseToast=useCallback(()=>{
    if(!toastTimer.current)return
    clearTimeout(toastTimer.current)
    toastTimer.current=0
    remainingMs.current=Math.max(0,remainingMs.current-(performance.now()-timerStart.current))
  },[])
  const resumeToast=useCallback(()=>{
    if(!noticeRef.current||toastTimer.current)return
    if(remainingMs.current<=0){noticeRef.current=null;setNotice(null);return}
    runToastTimer(remainingMs.current)
  },[])
  const toast=useCallback((msg,kind='status',operation=null)=>{
    if(msg==null||msg==='')return
    const normalized=normToastKind(kind)
    const current=noticeRef.current
    // Only a confirmed retry of the same operation can resolve its error.
    const resolved=normalized==='success'&&operation!=null&&operation===current?.operation
    if(current?.kind==='error'&&normalized!=='error'&&!resolved)return
    const item={id:++toastSeq.current,message:String(msg),kind:normalized,operation}
    noticeRef.current=item
    setNotice(item)
    runToastTimer(normalized==='error'?tokensRef.current.timers.errorToast:tokensRef.current.timers.toast)
  },[])

  const api=useMemo(()=>createApi(ctx,sdk,{
    files:()=>data.current.files,revision:()=>data.current.files,
    decorate:rows=>effectiveFiles(rows,data.current.outfits),
    publish:(raw,view)=>{setLibrary({raw,view,outfits:data.current.outfits});setError('')},
    progress:next=>update(next?{...next,stopping:false}:null),
    extra:n=>update(p=>p&&({...p,extra:n})),
    refresh:()=>refresh(v=>v+1),toast,
    confirm:config=>new Promise(done=>{resolve.current?.(false);resolve.current=done;ask({...config})})
  }),[ctx,sdk,toast])

  useEffect(()=>{
    if(initial?.length)return
    let live=true
    api.state.collection('recovery').then(rows=>{if(live)remind(rows.length)}).catch(()=>{})
    return ()=>{live=false}
  },[api])
  const preferences=usePreferences(api)
  const guide=useGuide(api,initial)
  async function saveOutfits(value){
    await api.state.saveOutfits(value)
    setOutfits(value)
  }
  useEffect(()=>{
    let alive=true
    api.state.loadOutfits().then(value=>{if(alive)setOutfits(value)}).catch(e=>{if(alive)toast('读取套装失败 · '+message(e),'error')})
    return ()=>{alive=false}
  },[api,toast])
  function answer(value){
    resolve.current?.(value)
    resolve.current=null;ask(null)
  }
  useEffect(()=>{
    const onVisibility=()=>{
      setDocVisible(!document.hidden)
      if(document.hidden)void api.state.recovery.flush().catch(e=>toast(e.message,'error'))
    }
    document.addEventListener('visibilitychange',onVisibility)
    ctx.storage.get('roundSize').then(n=>{if(Number.isInteger(n)&&n>=1&&n<=100)setRound(n)}).catch(()=>{})
    return ()=>{
      document.removeEventListener('visibilitychange',onVisibility)
      void api.state.recovery.flush().catch(()=>{})
      api.cleanup();stopToastTimer();resolve.current?.(false)
    }
  },[api,ctx])
  useEffect(()=>{
    const controller=new AbortController()
    const {signal}=controller
    api.info().then(r=>{if(!signal.aborted){ready(r?.version===1&&r.release===ctx.manifest.version?'ok':'version');setWarnDismissed(false)}}).catch(()=>!signal.aborted&&ready('missing'))
    setLoading(true);setError('')
    api.listFiles(signal).then(raw=>{if(!signal.aborted)setLibrary({raw})})
      .catch(e=>{if(!signal.aborted&&e.name!=='AbortError')setError(message(e))})
      .finally(()=>{if(!signal.aborted)setLoading(false)})
    return ()=>controller.abort()
  },[api,version])

  const blocked=modalOcclusion||!!dialog||settings||backup||custom||recovery||guide.opened
  const interactive=docVisible&&!blocked

  // Keep the outer host page, toolbar, and inactive editing session stable.
  const column=tabs.findIndex(([id])=>id===page)
  const previousColumn=useRef(column)
  // One persistent surface lets a reversal pick up the actual visible frame,
  // even when the two views have completely different lifetimes.
  useContentTransition(mainRef,page,{
    axis:origin.current?'none':'x',direction:column-previousColumn.current,visible:docVisible,
    opacity:origin.current?0.93:tokens.amplitude.pageFadeStart,ms:tokens.ms.page
  })
  useLayoutEffect(()=>{previousColumn.current=column},[column])

  // Progress pill focus handling: record invoker on task start; when progress
  // logically ends, move focus off the exiting inert Stop button to a stable target.
  useLayoutEffect(()=>{
    const had=hadProgressRef.current
    hadProgressRef.current=!!progress
    if(progress&&!had){
      const active=document.activeElement
      if(active&&active!==document.body&&!progressAnchorRef.current?.contains(active))progressReturnFocus.current=active
      return
    }
    if(!progress&&had){
      const active=document.activeElement
      if(!active||active===document.body||progressAnchorRef.current?.contains(active)){
        const target=progressReturnFocus.current
        if(target?.isConnected&&!target.disabled)target.focus?.({preventScroll:true})
        else rootRef.current?.querySelector('[aria-label="刷新图库"]')?.focus?.({preventScroll:true})
      }
    }
  },[progress])

  function edit(items,image){
    const list=(Array.isArray(items)?items:[items]).filter(f=>f&&!f.isMissing&&!f.isCorrupted&&!f.isDeleted)
    if(!list.length){toast('请先选择可用的照片或视频');return}
    origin.current=photoOrigin(list[0],image)
    setIds(list.map(f=>f.id));setSession(s=>s+1);setPage('edit');setPicker(false)
  }
  async function create(items,kind,title){
    try{
      const request=studioRequest(items,kind)
      request.title=title
      await api.state.flushAll()
      if(!kind&&request.kind==='animation')toast('拼图最多 36 张，已将所选 '+items.length+' 张照片放入动图时间轴')
      send(request);setPage('studio');setPicker(false)
    }catch(e){toast(message(e),'error')}
  }
  function nav(id){
    if(id==='studio'&&!studio){
      const first=selection[0]
      if(first&&selection.length<=(selection.some(f=>f.fileType==='video')?36:480))create(selection)
      else{
        create([],first?.fileType==='video'?'video':'photo')
        if(first)toast('请在工坊重新选取素材，混剪最多使用 36 项素材')
      }
      return
    }
    if(id==='edit'&&!selection.length){setPage('organize');setPicker(true);return}
    setPicker(false);setPage(id)
  }
  const patch=f=>setLibrary(prev=>{
    const raw=patchLibrary(prev.raw,f)
    return raw===prev.raw?prev:{raw}
  })
  const night=theme==='night'||document.documentElement.style.colorScheme==='dark'
  const close=()=>{answer(false);showSettings(false)}
  const uid=useId().replace(/[^A-Za-z0-9_-]/g,'')
  const confirmTitleId='me-confirm-title-'+uid
  const settingsTitleId='me-settings-title-'+uid

  const progressDone=progress?Math.max(0,Math.floor(Number(progress.done)||0)):0
  const progressTotal=progress?Math.max(0,Number(progress.total)||0):0
  const progressDeterminate=!!progress&&progressTotal>0
  const showEngineWarn=!!state&&state!=='ok'&&!warnDismissed

  return <Preferences.Provider value={preferences}><div ref={attachRoot} className={'me-root'+(initial?' me-overlay':'')} data-mode={night?'night':'day'} data-msm-extension=""
    {...motionAttributes(motion)} style={motionDurationStyle(motion.durations)}>
    <header className="me-bar">
      <div className="me-brand"><Aperture size={23} strokeWidth={1.8}/><strong>影像编辑器</strong></div>
      <nav aria-label="工作区" ref={navRef}>
        <NavIndicator containerRef={navRef} activeKey={page}/>
        {tabs.map(([id,label,Icon])=><button key={id} data-nav-key={id} data-tip={guideTip(id)} disabled={locked} aria-current={page===id?'page':undefined} onClick={()=>nav(id)}><Icon size={16}/>{label}</button>)}
      </nav>
      <div className="me-utility">
        <button data-tip="刷新图库" aria-label="刷新图库" onClick={()=>refresh(n=>n+1)} disabled={loading||locked}><RefreshCw className={loading?'me-spin':''} size={16}/></button>
        <button data-tip="编辑器设置" aria-label="编辑器设置" onClick={()=>showSettings(true)}><Settings2 size={17}/></button>
      </div>
    </header>
    {guide.welcome&&page==='organize'&&!recoverable&&!picker&&<Welcome guide={guide}/>}
    <div ref={banners} className="me-banner-stack">
      <MotionPresence>
        {recoverable>0&&<MotionSurface key="recover" group="feedback" preset="rise" className="me-warning" role="status">
          <span>有 {recoverable} 份工坊暂存，可继续上次的创作。</span>
          <button type="button" className="me-btn" onClick={openRecovery}>查看暂存</button>
          <button type="button" className="me-banner-close" aria-label="稍后查看暂存" onClick={()=>remind(0)}><X size={15}/></button>
        </MotionSurface>}
        {showEngineWarn&&<MotionSurface key="engine" group="feedback" preset="rise" className="me-warning" role="alert">
          <OctagonAlert size={16}/><span>{state==='missing'?'计算引擎未启动。请刷新图库，升级后如仍未连接，请在插件管理中停用再启用影像编辑器。':'计算引擎版本不匹配。请在插件管理中停用再启用影像编辑器，或重启客户端。'}</span>
          <button type="button" className="me-banner-close" aria-label="关闭警告" onClick={()=>setWarnDismissed(true)}><X size={14}/></button>
        </MotionSurface>}
      </MotionPresence>
      <MotionPresence>
        {!!error&&<MotionSurface key="error" group="feedback" preset="rise" className="me-warning" role="alert">
          <span>{error}</span><button type="button" className="me-banner-close" aria-label="关闭错误提示" onClick={()=>setError('')}><X size={14}/></button>
        </MotionSurface>}
      </MotionPresence>
    </div>
    <main className="me-main" ref={mainRef}>
      <div hidden={page!=='organize'} className="me-page"><Organize active={docVisible&&page==='organize'} api={api} files={files} outfits={outfits} saveOutfits={saveOutfits} loading={loading} patch={patch} edit={edit} create={create} round={round} picker={picker} cancelPick={()=>setPicker(false)} setLocked={setLocked} visible={page==='organize'&&interactive} /></div>
      {(selectedIds.length>0||page==='edit')&&<div hidden={page!=='edit'} className="me-page"><Editor active={docVisible&&page==='edit'} visible={page==='edit'&&interactive} key={session} create={create} origin={origin} files={selection} initialId={selection[0]?.id} api={api} onPick={()=>{setPicker(true);setPage('organize')}} onBack={()=>nav('organize')}/></div>}
      {studio&&<div hidden={page!=='studio'} className="me-page"><Studio showRecovery={openRecovery} active={docVisible&&page==='studio'} visible={page==='studio'&&interactive} request={studio} api={api} files={files}/></div>}
      <div hidden={page!=='insights'&&page!=='memories'} className="me-page">
        {page==='insights'&&<Insights active={docVisible} files={files} api={api} onEdit={edit} visible={interactive}/>}
        {page==='memories'&&<Memories create={create} active={docVisible} files={files} api={api} onEdit={edit} visible={interactive}/>}
      </div>
    </main>
    <div className="me-floating-stack" ref={floating}>
      <div style={{display:'contents'}} ref={progressAnchorRef}>
      <MotionPresence>
        {progress&&<MotionSurface key="progress" group="feedback" preset="toast" className="me-progress" aria-busy="true">
          <LoaderCircle size={16} className="me-spin" aria-hidden="true"/>
          <div className="me-progress-body">
            <span className="me-progress-label" role="status">{progress.stopping?progress.label+' · 正在停止…':progress.label}{!progress.stopping&&progress.extra?' · '+progress.extra:''}</span>
            <div className="me-progress-meta">
              <ProgressBar value={progressDeterminate?Math.min(progressDone,progressTotal):null} max={progressTotal||1} label={progress.label}/>
              <span className="me-progress-count">{progressDeterminate?Math.min(progressDone,progressTotal)+' / '+progressTotal:'处理中…'}</span>
            </div>
          </div>
          <button type="button" className="me-progress-stop" disabled={progress.stopping} onClick={()=>{update(p=>p&&({...p,stopping:true}));api.cancel()}}>{progress.stopping?'正在停止…':'停止'}</button>
        </MotionSurface>}
      </MotionPresence>
      </div>
      <MotionPresence>
        {notice&&<Toast key="toast" message={notice.message} kind={notice.kind} onClose={dismissToast}
          onMouseEnter={pauseToast} onMouseLeave={resumeToast} onFocus={pauseToast} onBlur={resumeToast}/>}
      </MotionPresence>
    </div>

    <MotionPresence>
      {settings&&<DialogLayer key="settings" onDismiss={()=>showSettings(false)} labelledBy={settingsTitleId} panelClassName="me-dialog-settings">
        <h2 id={settingsTitleId} tabIndex={-1} data-me-initial-focus>编辑器设置</h2>
        <p>所有数据在本机处理，原始照片始终保留。</p>
        <div className="me-setting-line"><span>每组整理数量</span>
          <Select aria-label="每组整理数量" value={round} onChange={e=>{const n=+e.target.value;setRound(n);api.storage.set('roundSize',n).catch(()=>toast('设置未保存','error'))}}>
            {[8,16,24,32,50,100].map(n=><option key={n} value={n}>{n} 张</option>)}
          </Select>
        </div>
        <div className="me-setting-line"><span>使用帮助</span><button type="button" className="me-btn" onClick={()=>{showSettings(false);guide.open()}}>重新查看新手引导</button></div>
        <div className="me-setting-line"><span>布局与快捷键</span><button className="me-btn" onClick={()=>{showSettings(false);customize(true)}}>个性化工作台</button></div>
        <div className="me-setting-line"><span>计算引擎</span><span>{state==='ok'?'已连接 · v'+ctx.manifest.version:'未连接'}</span></div>
        <div className="me-setting-line"><span>未完成的作品</span><button type="button" className="me-btn" onClick={openRecovery}>工坊暂存</button></div>
        <div className="me-setting-line"><span>私有数据与偏好</span><button type="button" className="me-btn" onClick={()=>{showSettings(false);showBackup(true)}}>备份与恢复</button></div>
        <div className="me-setting-line"><span>本地编辑草稿</span><button type="button" className="me-btn" onClick={async()=>{
          showSettings(false)
          if(!await api.confirm({title:'清空所有编辑草稿？',text:'将删除本插件的图片和视频编辑历史。套装标注、收藏色卡和原始文件会保留。',primary:'清空草稿',danger:true}))return
          try{await api.state.clearDrafts();setSession(n=>n+1);toast('已清空编辑草稿','success')}catch(e){toast(message(e),'error')}
        }}>清空草稿</button></div>
        <div className="me-setting-line"><span>预览与洞察缓存</span><button type="button" className="me-btn" onClick={async()=>{try{await api.clear();close();toast('已清理缓存，请重新打开当前编辑会话','success')}catch(e){toast(message(e),'error')}}}>清理缓存</button></div>
        <MotionSettings/>
        <div className="me-row me-right"><button type="button" className="me-btn me-primary" onClick={()=>showSettings(false)}>完成</button></div>
        <button type="button" aria-label="关闭设置" className="me-close" data-tip="关闭" onClick={()=>showSettings(false)}><X size={17}/></button>
      </DialogLayer>}
    </MotionPresence>

    {guide.opened&&<Guide tabs={tabs} close={guide.close} go={nav}/>}
    {recovery&&<Recovery api={api} close={()=>showRecovery(false)} resume={p=>{
      send({kind:p.kind,ids:p.ids,resume:p});setPage('studio');setPicker(false);showRecovery(false)
    }}/>}
    {custom&&<Customize close={()=>customize(false)}/>}
    {backup&&<Backup api={api} files={files} progress={progress} onClose={()=>showBackup(false)} restored={async()=>{
      setOutfits(await api.state.loadOutfits())
      await preferences.reload()
      setRound(await ctx.storage.get('roundSize')||16)
      send(null);setSession(n=>n+1);setPage('organize');refresh(n=>n+1)
    }}/>}
    <MotionPresence>
      {dialog&&<DialogLayer key="confirm" onDismiss={()=>answer(dialog.info?'primary':false)} labelledBy={confirmTitleId} panelClassName="me-dialog-confirm">
        <h2 id={confirmTitleId} tabIndex={-1} data-me-initial-focus>{dialog.title}</h2>
        <p role={dialog.alert?'alert':undefined}>{dialog.text}</p>
        <div className="me-row me-right">
          {!dialog.info&&<button type="button" className="me-btn me-dialog-cancel" onClick={()=>answer(false)}>取消</button>}
          {dialog.alternate&&<button type="button" className="me-btn" onClick={()=>answer('alternate')}>{dialog.alternate}</button>}
          <button type="button" className={'me-btn '+(dialog.danger?'me-red':'me-primary')} onClick={()=>answer('primary')}>{dialog.primary||'完成'}</button>
        </div>
        <button type="button" aria-label="关闭对话框" className="me-close" data-tip="关闭" onClick={()=>answer(dialog.info?'primary':false)}><X size={17}/></button>
      </DialogLayer>}
    </MotionPresence>
  </div></Preferences.Provider>
}
