import React,{useEffect,useId,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {geometryParams,previewRequest,toneSource,maskGeometry} from '../preview.js'
import {toneSettings,toneTable} from '../tone.js'
import {crossfadeImage,cancelCrossfade} from './motion/transition.js'
import {useMotionLevel,useMotionTokens} from './motion/react.jsx'

const neutral=p=>!Object.keys(p.curves||{}).length&&!p.exposure&&!p.contrast&&!p.temperature&&!p.saturation&&!p.sharpen&&!p.denoise&&(!p.preset||p.preset==='none')

async function decode(info){
  const image=new Image()
  image.draggable=false
  image.src=info.url
  try{await image.decode()}
  catch{throw Error('无法显示画面')}
  if(!image.naturalWidth||!image.naturalHeight)throw Error('无法显示画面')
  return {width:image.naturalWidth,height:image.naturalHeight,...info,image}
}

// The ungraded pixels depend on the page and geometry, not on the position
// of a tone slider. Share a pending decode across edits in this file only.
function prepareBase(api,cache,basis,request){
  if(cache.preparing?.basis===basis)return cache.preparing.promise
  const {id,params,format}=request
  const promise=api.preview({id,params:geometryParams(params),phase:'base',
    format:format==='jpeg'?'jpeg':'png',quality:97}).then(async info=>{
    try{return await decode(info)}
    finally{api.releasePreview(info)}
  }).finally(()=>{
    if(cache.preparing?.promise===promise)delete cache.preparing
  })
  cache.preparing={basis,promise}
  return promise
}

// Keep the decoded node itself. plugin:// responses are no-store, so assigning
// its URL to a second <img> could read the file a second time after eviction.
export function usePreview(api,file,history,tool,compare,active){
  const {id,fileType}=file
  const settleMs=useMotionTokens().timers.previewSettle
  const {now:recipe,loading,keyId}=history
  const [again,retry]=useState(0)
  const [epoch,clear]=useState(0)
  const [state,set]=useState(null)
  const cache=useMemo(()=>({}),[api,id,keyId,active,epoch])
  const frameCompare=compare&&fileType!=='video'&&(/\.(gif|webp|tiff?)$/i.test(file.fileName)||recipe.params.page>0)
  const photo=compare&&!frameCompare
  const request=useMemo(()=>{
    if(!active||loading||fileType==='video')return null
    if(photo)return {id,url:api.photo(file)}
    return previewRequest(id,recipe,frameCompare?'original':tool)
  },[api,id,file,fileType,recipe,tool,loading,active,photo,frameCompare])
  const key=useMemo(()=>JSON.stringify(request),[request])
  const current=state?.cache===cache?state:null
  const result=current?.result
  const pending=!!request&&(result?.key!==key||result?.again!==again)
  useEffect(()=>api.onPreviewClear(()=>clear(n=>n+1)),[api])
  useLayoutEffect(()=>()=>{
    api.cancelPreview()
    for(const frame of [cache.edit,cache.original])if(frame?.token)api.releasePreview(frame)
  },[api,cache])

  useLayoutEffect(()=>{
    if(!request){set(null);return}
    let expired=false,settled=false,timer,raf
    const controller=new AbortController()
    const {signal}=controller
    const slot=compare?'original':'edit'
    const saved=cache[slot]
    const retrying=cache.again!=null&&cache.again!==again
    cache.again=again
    const params=request.params
    const basis=!compare&&tool!=='crop'?toneSource(request):null
    const page=recipe.params.page??0
    const stamp={id,key,again,page,compare,maskGeometry:maskGeometry(request),rotate:params?.rotate||0,flipX:!!params?.flipX,flipY:!!params?.flipY}
    const publish=(image,phase,filters)=>{
      if(expired||settled)return
      const frame={...image,...stamp,phase,filters}
      cache.frame=frame
      if(basis&&neutral(params)&&phase!=='local')cache.base={basis,image}
      if(phase==='final'){
        settled=true
        if(saved?.token&&saved.token!==frame.token)api.releasePreview(saved)
        cache[slot]=frame
        cache.result=frame
        if(!photo)cache.data=frame
      }
      set({cache,frame,data:cache.data,result:cache.result})
    }
    const drawLocal=image=>publish(image,'local',params)
    async function load(phase){
      const final=phase==='final'
      let info
      try{
        if(phase==='base'){
          const image=await prepareBase(api,cache,basis,request)
          if(expired||settled)return
          cache.base={basis,image}
          drawLocal(image)
          return
        }
        info=photo?request:await api.preview(final?request:{...request,phase},signal)
        if(expired||settled)return
        const frame=await decode(info)
        if(expired||settled)return
        publish(frame,phase)
        if(final)info=null // owned by the edit or original slot until replaced
      }catch(err){
        // A missing temporary frame is recoverable. Only a current, final
        // failure ends the pending state or asks the user to reload.
        if(expired||settled||!final)return
        settled=true
        const error=err?.name==='AbortError'?'预览已中断':err?.message||'操作未完成，请重试'
        cache.result={...stamp,error}
        set({cache,frame:cache.frame,data:cache.data,result:cache.result})
      }finally{
        if(info?.token)api.releasePreview(info)
      }
    }

    if(saved?.key===key&&saved.again===again){
      publish(saved,'final')
    }else if(!cache.frame&&basis&&!neutral(params)&&!retrying){
      // A restored grade cannot be inverted. Prepare its ungraded source
      // before the first edit and keep it decoded for the following drag.
      void load('base').then(()=>{if(!expired)void load('final')})
    }else if(photo||retrying){
      void load('final')
    }else if(!cache.frame){
      // First open has no previous pixels. Give large files a head start
      // without waiting for the edit debounce or the final encoder.
      if(Math.max(file.width||0,file.height||0)>768)void load('fast')
      void load('final')
    }else{
      const base=basis&&cache.base?.basis===basis?cache.base.image:null
      if(base)drawLocal(base)
      else if(basis&&(!neutral(params)||cache.preparing?.basis===basis)){
        void load('base')
      }else{
        raf=requestAnimationFrame(()=>{if(!expired&&!settled)void load('fast')})
      }
      timer=setTimeout(()=>{
        cancelAnimationFrame(raf)
        if(!expired)void load('final')
      },settleMs)
    }
    return ()=>{
      expired=true
      clearTimeout(timer)
      cancelAnimationFrame(raf)
      controller.abort()
    }
  },[api,cache,key,again,compare,settleMs])

  const frame=current?.frame
  return {pending,frame,frameCompare,data:current?.data,
    aligned:!!frame&&frame.key===key&&frame.again===again,
    canDraw:!!frame?.maskGeometry&&!frame.compare&&frame.maskGeometry===maskGeometry(request),
    error:!pending&&result?.error,retry:()=>retry(x=>x+1)}
}

function Filter({id,params}){
  const {table,saturation}=useMemo(()=>{
    const options=toneSettings(params),lut=toneTable(options)
    const table=[0,1,2].map(c=>Array.from({length:256},(_,i)=>(lut[4*i+c]/255).toFixed(5)).join(' '))
    return {table,saturation:options.saturation}
  },[params])
  const sharp=(params.sharpen||0)*.001
  return <svg width="0" height="0" aria-hidden="true" style={{position:'absolute'}}>
    <defs><filter id={id} colorInterpolationFilters="sRGB" x="0%" y="0%" width="100%" height="100%">
      {!!params.denoise&&<feGaussianBlur stdDeviation={params.denoise*.006} edgeMode="duplicate"/>}
      <feComponentTransfer>
        <feFuncR type="table" tableValues={table[0]}/>
        <feFuncG type="table" tableValues={table[1]}/>
        <feFuncB type="table" tableValues={table[2]}/>
      </feComponentTransfer>
      {!!sharp&&<feConvolveMatrix order="3" preserveAlpha="true" kernelMatrix={[0,-sharp,0,-sharp,1+4*sharp,-sharp,0,-sharp,0].join(' ')}/>}
      {saturation!==1&&<feColorMatrix type="saturate" values={saturation}/>}
    </filter></defs>
  </svg>
}

export function PreviewImage({frame,allowFade=true}){
  const holder=useRef(null),previous=useRef(null)
  const filterId='mep-'+useId().replace(/[^A-Za-z0-9_-]/g,'')
  // Subscribe to feedback level so switching to reduced/off mid-fade takes
  // effect immediately instead of reading a stale DOM attribute.
  const level=useMotionLevel('feedback')
  const tokens=useMotionTokens()
  useEffect(()=>{
    const node=holder.current
    return ()=>{if(node)cancelCrossfade(node)}
  },[])
  useLayoutEffect(()=>{
    const host=holder.current
    if(!host||!frame?.image)return
    const {image,compare}=frame
    const before=previous.current
    previous.current=frame
    const refine=allowFade&&level==='full'&&frame.phase==='final'&&before?.key===frame.key&&
      before.again===frame.again&&before.phase==='fast'&&frame.format==='jpeg'&&
      !compare&&before.image!==image&&host.contains(before.image)
    image.style.filter=frame.filters?'url(#'+filterId+')':''
    image.alt=compare?'原图':'编辑预览'
    if(refine){
      // Only the incoming, exact image is exposed to assistive technology.
      before.image.alt=''
      crossfadeImage(host,image,{level:'full',ms:tokens.ms.refine,tokens})
    }else if(host.firstElementChild!==image||host.children.length>1){
      crossfadeImage(host,image,{level:'off',tokens})
    }
  },[frame,filterId,level,tokens,allowFade])
  return <>
    {frame.filters&&<Filter id={filterId} params={frame.filters}/>}
    <span ref={holder} className="mep-pixels"/>
  </>
}
