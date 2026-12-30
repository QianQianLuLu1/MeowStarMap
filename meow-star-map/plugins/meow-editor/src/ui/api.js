import {selectDirectory} from './fileTools.js'
import {saveVideo} from './videoSave.js'
import {createStateStore} from './state.js'
import {decodedDetails,cameraExif} from '../game.js'

// Host reads have no per-request cancellation. Ignore late replies (including
// errors) locally. Never use this for writes whose outcome is needed for undo.
export async function waitForRead(read,signal){
  signal.throwIfAborted()
  let stop
  const cancelled=new Promise((_,reject)=>{
    stop=()=>reject(abort())
    signal.addEventListener('abort',stop,{once:true})
  })
  try{
    return await Promise.race([read(),cancelled])
  }finally{signal.removeEventListener('abort',stop)}
}
const readOrNull=(read,signal)=>waitForRead(()=>read().catch(()=>null),signal)

async function decodeBatch(ids,other,signal,extra){
  const results=new Map()
  let left=ids
  for(let i=0;left.length && i<3;i++){
    signal.throwIfAborted()
    if(i)extra?.('续取 '+left.length+' 张 · '+i+'/2')
    const response=await readOrNull(()=>other('nikki.decoder','decode-many',{ids:left}),signal)
    signal.throwIfAborted()
    if(!response)break
    for(const r of response.results||[])if(left.includes(r.id))results.set(r.id,r)
    const pending=response.pendingIds||response.summary?.pendingIds||[]
    left=left.filter(id=>!results.has(id)&&pending.includes(id))
    if(response.status==='cancelled')throw abort()
  }
  return results
}

const abort=()=>new DOMException('已停止任务','AbortError')
const sleep=n=>new Promise(r=>setTimeout(r,n))
const size=384*1024
const dateKey=files=>files.length+'-'+files.reduce((seed,f)=>{
  const signature=[f.id,f.isMissing,f.isCorrupted,f.createdAt,f.modifiedAt,f.fileSize,f.tags,f.rating,f.isFavorite,f.albumKey,f.outfit].join('/')
  for(let i=0;i<signature.length;i++)seed=Math.imul(seed^signature.charCodeAt(i),16777619)
  return seed>>>0
},2166136261)
export function insightKey(files){
  const unique=new Map()
  for(const f of files)if(!f.isDeleted&&!f.deleted)unique.set(f.id,f)
  return 'v4-'+dateKey([...unique.values()])
}
export const readable=n=>n>=1e9?(n/1e9).toFixed(2)+' GB':n>=1e6?(n/1e6).toFixed(2)+' MB':n>=1000?Math.round(n/1000)+' KB':(n||0)+' B'

export function createApi(ctx,sdk,screen){
  const invoke=(name,args)=>ctx.invoke(name,args)
  const other=(plugin,name,payload)=>ctx.handlers.callOther(plugin,name,payload)
  const call=(name,payload)=>ctx.handlers.call(name,payload)
  const controllers=new Set()
  let busy,idle,activePreview,nextPreview,insightRequest,report
  let listVersion=0
  const samples=new Map()
  const previewCleared=new Set()
  const toast=(message,kind='status',operation)=>screen.toast(message,kind,operation)
  async function listFiles(signal,progress){
    const version=++listVersion
    const rows=new Map(),seen=new Set()
    let cursor=null
    do{
      // Pagination total is unknown up front: report completed count with
      // total=0 (indeterminate bar + visible count) rather than a fake ratio.
      progress?.('同步图库',seen.size,0)
      const page=await waitForRead(()=>invoke('media:list',{
        scope:'all',mediaSource:'all',hideDuplicates:false,pageSize:500,cursor,sortBy:'createdAt',sortOrder:'desc'
      }),signal)
      if(version!==listVersion)throw abort()
      if(!Array.isArray(page?.files)||(page.hasMore&&!page.nextCursor))throw Error('无法读取完整图库分页，请重试')
      for(const file of page.files){
        if(file.deleted||file.isDeleted)rows.delete(file.id)
        else rows.set(file.id,file)
      }
      cursor=page.nextCursor
      if(cursor){
        const key=JSON.stringify(cursor)
        if(seen.has(key))throw Error('图库分页没有前进，请重试')
        seen.add(key)
      }
    }while(cursor)
    signal.throwIfAborted()
    progress?.('同步图库',rows.size,rows.size)
    return [...rows.values()]
  }
  async function job(type,payload,signal,onProgress){
    signal?.throwIfAborted()
    // Large local masks travel outside the 1 MiB host RPC envelope.
    if(!payload.paramsToken&&(payload.params?.local?.length||payload.params?.erasures?.length||payload.params?.matte)){
      const blob=new Blob([JSON.stringify(payload.params)])
      if(blob.size>710*1024){
        const token=await upload('sequence',blob,signal||new AbortController().signal)
        try{return await job(type,{...payload,params:undefined,paramsToken:token},signal,onProgress)}
        finally{await dropUpload(token)}
      }
    }
    const {id}=await call('start',{type,payload})
    const stop=()=>void call('cancel',{id}).catch(()=>{})
    signal?.addEventListener('abort',stop,{once:true})
    try{
      if(signal?.aborted)stop()
      for(let n=0;;n++){
        // Even after a local stop, collect the final token of a staged report
        // so an already completed job can release its temporary file.
        if(!payload.toLibrary&&type!=='video'&&type!=='restore'&&!payload.deferCache)signal?.throwIfAborted()
        if(n&&type!=='preview')await sleep(n<6?45:type==='video'?360:120)
        const poll=type==='preview'?performance.now():0
        const r=await call('status',type==='preview'?{id,waitMs:400}:{id})
        if(r.progress)onProgress?.(r.progress)
        if(r.state==='done')return r.value
        if(r.state==='cancelled')throw abort()
        if(r.state==='error')throw Error(r.error)
        // During a hot upgrade the old engine may still ignore waitMs.
        if(type==='preview'&&performance.now()-poll<16)await sleep(32)
        if(r.bytes&&type==='video')screen.extra(readable(r.bytes))
      }
    }finally{signal?.removeEventListener('abort',stop)}
  }
  function releasePreview({url,token}){
    samples.delete(url)
    if(token)void call('release',{token}).catch(()=>{})
  }
  // Superseding an edit is a soft cancellation. A real cancel during a Sharp
  // call kills the shared native child, so reserve it for leaving the file.
  async function runPreview(){
    if(activePreview||!nextPreview)return
    const task=activePreview=nextPreview
    nextPreview=null
    const {payload,controller}=task
    try{
      const info=await job('preview',payload,controller.signal)
      if(task.expired){releasePreview(info);return}
      if(payload.phase!=='fast'&&payload.phase!=='base'){
        samples.set(info.url,info.token)
        if(samples.size>6)samples.delete(samples.keys().next().value)
      }
      task.resolve(info)
    }catch(error){task.reject(error)}
    finally{
      if(activePreview===task)activePreview=null
      void runPreview()
    }
  }
  function cancelPreview(){
    nextPreview?.expire()
    if(activePreview){
      activePreview.expire()
      activePreview.controller.abort()
      activePreview=null
    }
  }
  function preview(payload,signal){
    if(signal?.aborted)return Promise.reject(abort())
    if(activePreview&&activePreview.payload.id!==payload.id)cancelPreview()
    nextPreview?.expire()
    // Fast and final passes for the same revision can both be useful.
    if(!signal||activePreview?.signal!==signal)activePreview?.expire()
    const task={...Promise.withResolvers(),payload,signal,controller:new AbortController()}
    task.expire=()=>{
      if(nextPreview===task)nextPreview=null
      task.expired=true
      task.reject(abort())
    }
    signal?.addEventListener('abort',task.expire,{once:true})
    nextPreview=task
    void runPreview()
    return task.promise.finally(()=>signal?.removeEventListener('abort',task.expire))
  }
  async function chunks({token,bytes},signal,consume=text=>text){
    const parts=[]
    try{
      for(let offset=0;offset<bytes;offset+=size){
        parts.push(await waitForRead(()=>call('chunk',{token,offset}),signal))
      }
      signal.throwIfAborted()
      return await consume(parts.join(''))
    }finally{
      const cleanup=call('release',{token}).catch(()=>{})
      if(!signal.aborted)await cleanup
    }
  }
  const dropUpload=token=>token&&call('releaseTransfer',{token}).catch(()=>{})
  async function upload(kind,blob,signal,show){
    let token
    try{
      for(let offset=0;offset<blob.size;offset+=size){
        signal.throwIfAborted()
        const bytes=new Uint8Array(await blob.slice(offset,offset+size).arrayBuffer())
        let raw=''
        for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384))
        token=await call('transfer',{kind,offset,bytes:blob.size,data:btoa(raw),token})
        show?.(offset+bytes.length,blob.size)
      }
      signal.throwIfAborted()
      if(!token)throw Error('文件内容为空')
      return token
    }catch(e){await dropUpload(token);throw e}
  }
  async function readStats(meta,signal,key,current){
    return chunks(meta,signal,async text=>{
      const raw=atob(text)
      const data=JSON.parse(new TextDecoder().decode(Uint8Array.from(raw,c=>c.charCodeAt(0))))
      if(current){
        if(!current())throw abort()
        if(!await call('commitSummary',{token:meta.token}))throw abort()
      }
      return {...data,libraryKey:key}
    })
  }
  async function foreground(fn,scope){
    // A refresh can supersede a format scan before the previous job has unwound.
    if(scope){
      while(busy)await waitForRead(()=>idle,scope)
      scope.throwIfAborted()
    }
    if(busy)throw Error('请先完成正在进行的任务')
    const ac=busy=new AbortController()
    const {promise,resolve}=Promise.withResolvers()
    idle=promise
    controllers.add(ac)
    const signal=scope?AbortSignal.any([scope,ac.signal]):ac.signal
    try{return await fn(signal,(label,done,total)=>screen.progress({label,done,total}))}
    finally{controllers.delete(ac);busy=null;resolve();screen.progress(null)}
  }
  async function scanFiles(kind,files,label,task){
    const scan=async(signal,progress)=>{
      const result=[]
      const total=files.length,windowSize=kind==='faces'?3:24
      for(let i=0;i<total;i+=windowSize){
        signal.throwIfAborted()
        progress(label,i,total)
        const part=files.slice(i,i+windowSize)
        result.push(...await waitForRead(()=>job('scan',{kind,ids:part.map(f=>f.id)},signal),signal))
        progress(label,Math.min(total,i+part.length),total)
      }
      signal.throwIfAborted()
      progress(label,total,total)
      return result
    }
    return task?scan(task.signal,task.progress):foreground(scan)
  }
  async function prepareReport(rows,key,signal,progress,onProgress,current){
    const files=rows.filter(f=>!f.isMissing&&!f.isCorrupted)
    const skipped={missing:rows.filter(f=>f.isMissing).length,corrupted:rows.filter(f=>!f.isMissing&&f.isCorrupted).length}
    const session=await call('begin',{key,skipped})
    try{
      for(let i=0;i<files.length;i+=20){
        signal.throwIfAborted()
        if(!current())throw abort()
        progress('读取拍摄信息',i,files.length)
        const batch=files.slice(i,i+20)
        const ids=batch.filter(f=>f.fileType==='image'&&f.mediaSource==='game').map(x=>x.id)
        const decoded=await decodeBatch(ids,other,signal,screen.extra)
        const items=[]
        for(const f of batch){
          signal.throwIfAborted()
          const hit=decoded.get(f.id)
          const exif=cameraExif(hit?.exif)||(f.fileType==='image'?
            cameraExif((await readOrNull(()=>invoke('media:get-metadata',{id:f.id}),signal))?.exif):null)
          const game=ids.includes(f.id)
          const {photo}=decodedDetails(hit,game)
          // A valid response without a game payload falls back to ordinary photo metadata.
          const decodeError=game&&(!hit||hit.ok===false||hit.status!=null&&!['ok','partial'].includes(hit.status))
          items.push({id:f.id,metadata:{exif},decoded:photo,decodeError,outfit:f.outfit})
        }
        await job('gather',{session,items},signal)
        signal.throwIfAborted()
        onProgress?.(Math.round((i+batch.length)/files.length*98))
      }
      signal.throwIfAborted()
      if(!current())throw abort()
      progress('汇总拍摄足迹',0,0)
      const meta=await job('summary',{session,deferCache:true},signal)
      if(signal.aborted)void call('release',{token:meta.token}).catch(()=>{})
      return meta
    }finally{void call('discard',{session}).catch(()=>{})}
  }
  // The two tabs share one read for the current immutable view, including a
  // cache miss. A new list instance (even an explicit refresh of the same
  // files) revalidates immediately. Other windows may update the disk cache.
  function peekInsights(files){
    if(report?.files===files && (report.pending || Date.now()-report.at<15000))return report
  }
  function discardReport(){
    report?.controller?.abort()
    report=undefined
  }
  async function readReport(key,signal){
    const meta=await call('cached',{key})
    // Even a late response owns a temporary token. chunks releases it on abort.
    if(meta)return readStats(meta,signal,key)
    signal.throwIfAborted()
    return null
  }
  function cachedReport({files,key}){
    // Explicit API callers may supply mutable rows via screen.files().
    if(!files)return readReport(insightKey(screen.files()),new AbortController().signal)
    const hit=peekInsights(files)
    if(hit)return hit.pending||Promise.resolve(hit.data)
    discardReport()
    const controller=new AbortController()
    const entry=report={files,key,controller}
    entry.pending=readReport(key,controller.signal).then(data=>{
      if(entry!==report)throw abort()
      entry.data=data
      entry.at=Date.now()
      entry.pending=null
      return data
    },error=>{
      if(entry===report)report=undefined
      throw error
    })
    return entry.pending
  }
  async function collect(onProgress){
    return foreground(async(signal,progress)=>{
      const raw=await listFiles(signal,progress)
      const version=listVersion,revision=screen.revision?.()
      const current=()=>version===listVersion&&revision===screen.revision?.()
      const rows=screen.decorate?screen.decorate(raw):raw
      const key=insightKey(rows)
      const meta=await waitForRead(()=>prepareReport(rows,key,signal,progress,onProgress,current),signal)
      const data=await readStats(meta,signal,key,current)
      if(!current())throw abort()
      discardReport()
      report={files:rows,key,data,at:Date.now()}
      screen.publish?.(raw,rows)
      onProgress?.(100)
      return data
    })
  }
  async function exportFiles({files,video=false,recipe,individual,partial=false,allPages=0}){
    if(!files?.length)return
    const total=allPages||files.length
    const description=allPages?'把全部 '+total+' 帧或页分别导出为静态图片。':
      '共 '+total+' 项，'+(partial?'仅同步所选参数，原有草稿保留。':individual?'使用每项各自的设置。':'统一使用当前设置。')
    const target=await screen.confirm(video?
      {title:'压缩视频',text:description+'保留原视频，单个 MP4 副本上限 2 GiB。',primary:'压缩并入库',alternate:'选择文件夹'}:
      {title:'导出图片',text:description+'保存到文件夹时自动避开重名，单张上限 48 MiB。更大的图片可直接存入图库。',primary:'选择文件夹',alternate:'保存到图库'})
    if(!target)return
    const toLibrary=video?target==='primary':target==='alternate'
    let targetDir
    if(!toLibrary){
      if(video){
        if(!globalThis.showDirectoryPicker)throw Error('当前客户端不支持选择视频目录，请更新宿主或保存到图库')
        targetDir=await globalThis.showDirectoryPicker({mode:'readwrite'})
      }else targetDir=(await invoke('import:pick-directory'))?.path
      if(!targetDir)return
    }
    // Business result presentation happens AFTER foreground resolves so its
    // finally block has already cleared the global progress bar (progress never
    // sits above a modal or shows a lingering 100% behind a partial-failure dialog).
    const report=await foreground(async(signal,progress)=>{
      const errors=[]
      let done=0,existing=0,bytes=0,adjusted=0,completed=0
      let baseline
      const label=video?'压缩视频':'导出图片'
      for(let i=0;i<total;i++){
        const f=files[allPages?0:i]
        progress(label,completed,total)
        try{
          signal.throwIfAborted()
          const current=individual?await individual(f,signal,()=>{adjusted++}):recipe
          if(!allPages||i===0){
            try{baseline=await state.exportBaseline(f.id)}
            catch(e){baseline=null;errors.push(f.fileName+' · 无法读取编辑进度，仍将导出 · '+e.message)}
          }
          const {params,format,quality,referenceId}=current
          const settings=video?{video:current.video}:{format,quality,referenceId,params:allPages?{...params,page:i}:params}
          const batchDefaults=!individual&&files.length>1
          const r=await job(video?'video':'render',{...settings,id:f.id,toLibrary,batchDefaults},signal)
          if(!toLibrary&&video){
            await saveVideo(targetDir,r,call,signal,(n,size)=>screen.extra('写入 '+readable(n)+' / '+readable(size)))
          }else if(!toLibrary){
            const dataBase64=await chunks(r,signal)
            signal.throwIfAborted()
            const out=await invoke('media:save-image',{targetDir,suggestedName:r.name,mimeType:'image/'+r.format,dataBase64})
            if(out.cancelled)throw abort()
          }
          if(r.status==='duplicate')existing++
          else bytes+=r.bytes
          done++
          completed++
          if(baseline&&r.status!=='duplicate'&&(!allPages||done===total&&existing===0)){
            try{await state.recordExport(baseline)}
            catch(e){errors.push(f.fileName+' · 副本已保存，但导出记录未保存 · '+e.message)}
          }
          progress(label,completed,total)
          if(r.stopBatch&&i+1<total){errors.push('已取消后续任务');break}
        }catch(e){
          if(signal.aborted){if(e.name!=='AbortError')errors.push(f.fileName+' · '+e.message);errors.push('已取消后续任务');break}
          if(e.name==='AbortError'){errors.push('已取消后续任务');break}
          completed++
          errors.push(f.fileName+(allPages?' 第 '+(i+1)+' 帧':'')+' · '+e.message)
          progress(label,completed,total)
        }
      }
      const msg='已保存 '+(done-existing)+' 个副本 · '+readable(bytes)+(existing?'，'+existing+' 项已在图库':'')+
        (adjusted?' · '+adjusted+' 份草稿的越界帧已改为首帧':'')
      return {msg,errors,toLibrary,savedCount:done-existing,bytes,existing,adjusted}
    })
    if(report.errors.length){
      await screen.confirm({title:report.msg,text:report.errors.join('\n'),primary:'知道了',info:true,alert:true})
    }else{
      toast(report.msg,'success')
    }
    if(report.toLibrary&&(report.savedCount>0||report.existing>0))screen.refresh()
    return report
  }
  const state=createStateStore(call)
  return {
    invoke,toast,scanFiles,listFiles,state,storage:ctx.storage,confirm:screen.confirm,foreground,exportFiles,
    async backup(){
      const dir=await selectDirectory()
      await state.flushAll()
      return foreground(async(signal,progress)=>{
        const label='核对备份文件'
        progress(label,0,0)
        const data=await job('backup',{},signal,({done,total})=>progress(label,done,total))
        return saveVideo(dir,data,call,signal,(i,n)=>progress('写入备份',i,n))
      })
    },
    checkBackup:file=>foreground(async(signal,progress)=>{
      if(file.size>256*1024**2)throw Error('备份文件超过 256 MiB')
      await state.flushAll()
      const token=await upload('archive',file,signal,(i,n)=>progress('读取备份',i,n))
      try{
        progress('按内容匹配照片与视频',0,0)
        const r=await job('restoreCheck',{token},signal,({done,total})=>progress('按内容匹配照片与视频',done,total))
        const view=await readStats(r,signal)
        return {...view,token}
      }catch(e){await dropUpload(token);throw e}
    }),
    dropUpload,
    recover:(token,links,overwrite)=>foreground(async(signal,progress)=>{
      await state.flushAll()
      const options=await upload('sequence',new Blob([JSON.stringify({links,overwrite})]),signal)
      try{
        progress('复核并恢复编辑数据',0,0)
        const result=await job('restore',{token,options},signal,({done,total})=>progress('复核并恢复编辑数据',done,total))
        discardReport()
        state.refreshProgress()
        return result
      }finally{await dropUpload(options)}
    }),
    frames:async(id,signal)=>{
      const meta=await job('frames',{id},signal)
      return meta.token?readStats(meta,signal):meta
    },
    async picture(id,recipe,edge,signal,full=false){
      signal.throwIfAborted()
      const r=await job(full?'render':'preview',{id,params:{...recipe?.params,output:null,maxEdge:edge},referenceId:recipe?.referenceId,
        format:'png',quality:100,proof:true,toLibrary:false},full?signal:undefined)
      const image=new Image()
      image.src=await chunks(r,signal,base64=>'data:image/png;base64,'+base64)
      await image.decode()
      signal.throwIfAborted()
      return image
    },
    async playSequence(sequence){
      return foreground(async(signal,progress)=>{
        progress('生成动图预览',0,0)
        const token=await upload('sequence',new Blob([JSON.stringify(sequence)]),signal)
        try{
          const out=await job('animation',{token,toLibrary:false,previewOnly:true},signal,({done,total})=>progress('生成动图预览',done,total))
          return chunks(out,signal,base64=>'data:image/'+out.format+';base64,'+base64)
        }finally{await dropUpload(token)}
      })
    },
    async exportTiles({id,format,toLibrary,produce}){
      const dir=toLibrary?null:await selectDirectory()
      let count=0
      try{
        await foreground(async(signal,progress)=>{
          const pieces=await produce(signal,progress)
          for await(const blob of pieces){
            signal.throwIfAborted()
            progress('保存九宫格',count,9)
            const token=await upload('art',blob,signal)
            try{
              const r=await job('art',{id,format,toLibrary,token,tile:count+1},signal)
              if(dir)await saveVideo(dir,r,call,signal,()=>{})
              count++
            }finally{await dropUpload(token)}
          }
          if(count!==9)throw Error('拆图不完整')
        })
        toast('已完成九宫格 · 9 张','success')
      }catch(error){
        if(count)toast('九宫格已完成 '+count+' / 9 张，保留已保存的图片')
        throw error
      }finally{if(count&&toLibrary)screen.refresh()}
      return {count}
    },
    saveMusic:file=>foreground(async(signal,progress)=>{
      const token=await upload('music',file,signal,(done,total)=>progress('保存本机配乐',done,total))
      try{return await call('musicSave',{name:file.name,token})}finally{await dropUpload(token)}
    }),
    async openMusic(track,signal){
      const {token,bytes}=await call('musicOpen',{track})
      const parts=[]
      try{
        for(let offset=0;offset<bytes;offset+=size){
          signal.throwIfAborted()
          const data=await call('chunk',{token,offset})
          parts.push(Uint8Array.fromBase64?Uint8Array.fromBase64(data):Uint8Array.from(atob(data),c=>c.charCodeAt(0)))
        }
        return new Blob(parts,{type:'audio/'+({mp3:'mpeg',m4a:'mp4'}[track.extension]||track.extension)})
      }finally{await call('release',{token}).catch(()=>{})}
    },
    clearMusic:track=>call('musicClean',{track}),
    async exportMovie({toLibrary,produce}){
      const directory=toLibrary?null:await selectDirectory()
      const result=await foreground(async(signal,progress)=>{
        progress('准备视频素材',0,0)
        const {options,ink}=await produce(signal,progress)
        const movie=await upload('sequence',new Blob([JSON.stringify(options)]),signal)
        let layers
        try{
          if(ink?.size)layers=await upload('layers',ink,signal,(n,t)=>progress('传送定时图层',n,t))
          progress('合成视频',0,0)
          const r=await job('video',{movie,layers,toLibrary,id:options.sources[0].id},signal,
            ({done,total})=>progress(total?'准备剪辑片段':'合成视频',done,total))
          if(directory)r.name=await saveVideo(directory,r,call,signal,(n,t)=>progress('写入文件',n,t))
          return r
        }finally{await dropUpload(movie);await dropUpload(layers)}
      })
      if(toLibrary)screen.refresh()
      toast(result.status==='duplicate'?'这份作品已在图库':(toLibrary?'已保存到图库':'已另存 '+result.name)+' · '+readable(result.bytes),'success')
      return result
    },
    async exportWork({kind='art',id,label,format,toLibrary,video,produce}){
      const directory=toLibrary?null:await selectDirectory()
      const stage=kind==='animation'?'生成动图':kind==='video'?'合成视频':label==='报告'?'导出报告':'导出作品'
      const result=await foreground(async(signal,progress)=>{
        progress('准备素材',0,0)
        const source=await produce(signal,progress)
        signal.throwIfAborted()
        const blob=kind==='animation'?new Blob([JSON.stringify(source)]):source
        const purpose={art:'art',animation:'sequence',video:'overlay'}[kind]
        const token=blob?await upload(purpose,blob,signal,(n,t)=>progress('传送作品数据',n,t)):null
        try{
          progress(stage,0,0)
          const payload=kind==='video'?{id,video,toLibrary,overlay:token}:{id,label,format,toLibrary,token}
          const r=await job(kind,payload,signal,({done,total})=>progress(stage,done,total))
          if(directory)r.name=await saveVideo(directory,r,call,signal,(n,t)=>progress('写入文件',n,t))
          return r
        }finally{await dropUpload(token)}
      })
      if(toLibrary)screen.refresh()
      toast(result.status==='duplicate'?'这份作品已在图库':(toLibrary?'已保存到图库':'已另存 '+result.name)+' · '+readable(result.bytes),'success')
      return result
    },
    async proof(id,{params,referenceId},edge=272,signal){
      signal?.throwIfAborted()
      const r=await job('preview',{id,params:{...params,maxEdge:edge},format:'webp',quality:88,referenceId,proof:true})
      return chunks(r,signal||new AbortController().signal,base64=>'data:image/webp;base64,'+base64)
    },
    info:()=>call('info'),async clear(){
      const result=await call('clear')
      discardReport()
      samples.clear()
      for(const notify of previewCleared)notify()
      return result
    },
    onPreviewClear(fn){previewCleared.add(fn);return ()=>previewCleared.delete(fn)},
    async inspectPages(id,signal){
      // A per-file draft can be restored from an already running batch.
      const [info]=await job('scan',{kind:'inspect',ids:[id]},signal)
      if(info?.id!==id||info.failed||!Number.isSafeInteger(info.pages)||info.pages<1)
        throw Error('无法检查图片帧数，已保留旧草稿')
      return info.pages
    },
    async details(file){
      const d=file.mediaSource==='game'?await other('nikki.decoder','decode',{id:file.id}).catch(()=>null):null
      return {...decodedDetails(d,file.mediaSource==='game'),exif:cameraExif(d?.exif)||cameraExif((await invoke('media:get-metadata',{id:file.id}).catch(()=>null))?.exif)}
    },
    // The host thumbnail service also relies on libvips. Chromium can display
    // BMP through the existing library-only original URL, even without sizes.
    thumb:(file,q='standard')=>file.format==='bmp'||/^\.?bmp$/i.test(file.fileExt)||/\.bmp$/i.test(file.fileName)
      ?sdk.photoUrl(file.filePath):sdk.thumbnailUrl(file.filePath,q),
    photo:file=>sdk.photoUrl(file.filePath),
    subjectAction:(type,id,params)=>foreground((signal,progress)=>{
      // Single long jobs have no intermediate units: show indeterminate status
      // and spinner rather than a premature numeric bar.
      progress(({repair:'离线消除选中区域',segment:'离线识别主体',faces:'离线检测人脸',refine:'细化前景轮廓'})[type],0,0)
      return job(type,{id,params},signal)
    }),
    analyze:(id,signal,page)=>job('analyze',{id,page},signal),
    measure:request=>foreground((signal,progress)=>{
      progress('测算完整成图',0,0)
      return job('render',{...request,measure:true},signal)
    }),
    palette:(id,count,signal,page)=>job('palette',{id,count,page},signal),
    sample:({url,x,y})=>job('sample',{token:samples.get(url),x,y}),
    preview,cancelPreview,releasePreview,
    peekInsights,
    insights:(...args)=>{
      if(args[1]?.cachedOnly)return cachedReport(args[1])
      if(!insightRequest)insightRequest=collect(...args).finally(()=>{insightRequest=null})
      return insightRequest
    },
    cancel:()=>busy?.abort(),
    cleanup:()=>{discardReport();cancelPreview();samples.clear();for(const c of controllers)c.abort()},
  }
}
