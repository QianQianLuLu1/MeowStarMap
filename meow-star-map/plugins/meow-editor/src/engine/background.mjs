import {userUploads} from './uploads.mjs'
import {createArchive,inspectArchive,restoreArchive,recoverRestore} from './archive.mjs'
import {registerState} from './state.mjs'
import {stat} from 'node:fs/promises'
import {fork} from 'node:child_process'
import {randomUUID,createHash} from 'node:crypto'
import {basename,parse,normalize} from 'node:path'
import {transcode} from './video.mjs'
import {composeMovie} from './timeline.mjs'
import {localMusic} from './music.mjs'

const MiB=1024*1024
const cancelled=()=>new DOMException('任务已取消','AbortError')
const commandTypes=['animation','art','frames','backup','restoreCheck','restore','repair','refine','segment','faces','scan','preview','render','palette','analyze','sample','video','gather','summary']
const CHUNK=384*1024
let close

function computePool(){
  let worker,next=0,timer
  const calls=new Map()
  function fail(target,err){
    if(target!==worker)return
    worker=undefined
    for(const c of calls.values())c.reject(err)
    calls.clear()
    target.kill()
  }
  function scheduleClose(){
    clearTimeout(timer)
    timer=setTimeout(()=>{if(!calls.size&&worker)fail(worker,cancelled())},900)
    timer.unref()
  }
  function get(){
    if(worker)return worker
    // A shared utilityProcess retains native DLLs on Windows after a worker thread exits.
    // Load Sharp only in a request-scoped Node child and release the DLLs between bursts.
    const target=fork(new URL('./worker.mjs',import.meta.url),[],{
      execArgv:[],windowsHide:true,serialization:'advanced',
      stdio:['ignore','ignore','ignore','ipc'],
      env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}
    })
    worker=target
    target.on('message',({id,error,value,progress})=>{
      const call=calls.get(id)
      if(!call)return
      if(progress){call.progress?.(progress);return}
      calls.delete(id)
      if(error)call.reject(Error(error))
      else call.resolve(value)
      scheduleClose()
    })
    target.on('error',e=>fail(target,e))
    target.on('exit',()=>fail(target,Error('计算线程已退出')))
    return target
  }
  return {
    run(type,data,signal,progress){
      signal.throwIfAborted()
      const target=get(),id=++next
      const abort=()=>fail(target,cancelled())
      signal.addEventListener('abort',abort,{once:true})
      return new Promise((resolve,reject)=>{
        calls.set(id,{resolve,reject,progress})
        try{target.send({type,data,id},err=>{if(err)fail(target,err)})}catch(err){fail(target,err)}
      }).finally(()=>signal.removeEventListener('abort',abort))
    },
    stop(){clearTimeout(timer);if(worker)fail(worker,cancelled())}
  }
}

export function activate(ctx) {
  const pool=computePool(), jobs=new Map(),artifacts=new Map(),batches=new Map()
  const runId=randomUUID()
  const uploads=userUploads(register)
  let stateBusy=false,stateTail=Promise.resolve()
  let recovering=recoverRestore(ctx).then(()=>null,e=>e)
  function stateAction(name,fn){
    register(name,args=>{
      if(stateBusy)throw Error('备份或恢复进行中，请稍后重试')
      const result=stateTail.then(async()=>{
        if(await recovering)throw Error('恢复回滚未完成，请检查存储空间后重新启用插件')
        return fn(args)
      })
      stateTail=result.catch(()=>{})
      return result
    })
  }
  let active,closed=false,tail=Promise.resolve()
  const remove=rel=>ctx.files.remove(rel).catch(()=>{})
  const expired=ms=>Date.now()-ms>10*60*1000
  async function dispose(token){
    const a=artifacts.get(token)
    artifacts.delete(token)
    if(a?.summary)await remove(a.summary.path)
    if(a?.path||a?.video)await remove(a.path||a.video)
  }
  const clear=async()=>{
    uploads.expire()
    for(const [k,t] of jobs)if(t.state!=='running'&&t.state!=='queued'&&expired(t.at))jobs.delete(k)
    for(const [k,a] of artifacts)if(expired(a.at))await dispose(k)
    for(const [k,b] of batches)if(expired(b.at))batches.delete(k)
  }
  const timer=setInterval(()=>void clear(),60000);timer.unref()
  const startup=ctx.files.list('temp').then(entries=>Promise.all(entries.filter(e=>e.type==='directory'&&e.name!==runId).map(e=>remove(e.path)))).catch(()=>{})
  function artifact(token){
    const a=artifacts.get(token)
    if(!a)throw Error('临时结果已释放，请重新处理')
    a.at=Date.now()
    return a
  }
  async function fileFor(id,type,skipped){
    if(!Number.isSafeInteger(id)||id<=0)throw Error('无效媒体编号')
    const f=await ctx.library.get(id)
    if(skipped){
      if(f?.deleted||f?.isDeleted)return null
      if(f?.isMissing){skipped.missing++;return null}
      if(f?.isCorrupted){skipped.corrupted++;return null}
    }
    if(!f||f.deleted||f.isDeleted||f.isCorrupted||f.isMissing)throw Error('媒体不可用，可能已移动或损坏')
    if((type&&f.fileType!==type)||!/^[a-z]:[\\/][^:]*$/i.test(f.filePath))throw Error('仅支持本地盘符下的图库文件')
    return {...f,filePath:normalize(f.filePath)}
  }
  const write=async(path,buf,signal)=>{
    for(let n=0;n<buf.length;n+=4*MiB){
      signal.throwIfAborted()
      const chunk=buf.subarray(n,n+4*MiB).toString('base64')
      if(n===0)await ctx.files.writeBase64(path,chunk)
      else await ctx.files.appendBase64(path,chunk)
    }
  }
  async function saveMedia(path,file,fileName,job){
    job.ctrl.signal.throwIfAborted()
    job.committing=true
    const data=await ctx.library.import({items:[{path,fileName,source:file.mediaSource||'game',albumKey:file.albumKey||'unknown'}]})
    const item=data.items?.[0]
    if(!item||item.status==='failed')throw Error(item?.message||'宿主导入失败')
    return {status:item.status,id:item.mediaId}
  }
  const cacheFile='insights/summary-v4.json'
  let issued=0,published=0,commits=Promise.resolve()
  // The page and a gallery overlay can both generate reports. Serialize pointer
  // changes and cleanup in this engine, keeping the most recent successful run.
  function commitSummary(token){
    const result=commits.then(()=>publishSummary(token))
    commits=result.catch(()=>{})
    return result
  }
  // Publish only a complete, readable report. A failed or abandoned transfer
  // keeps the previous cache pointer, and release() removes its staged file.
  async function publishSummary(token){
    const a=artifact(token)
    if(!a.summary)throw Error('洞察结果已失效，请重新生成')
    const {key,path,order}=a.summary
    if(order<published)return false
    await ctx.files.writeBase64(cacheFile,Buffer.from(JSON.stringify({key,path})).toString('base64'))
    published=order
    delete a.summary
    const entries=await ctx.files.list('insights').catch(()=>[])
    const keep=new Set([cacheFile,path])
    for(const item of artifacts.values())if(item.summary)keep.add(item.summary.path)
    for(const entry of entries)if(!keep.has(entry.path))await remove(entry.path)
    return true
  }
  // Compute workers are short-lived. Keep a small, versioned patch cache here
  // so a tone slider never needs a new inference just because the worker exited.
  const patches=new Map()
  async function repairsFor(f,params={},run){
    const page=params.page||0
    const ops=params.erasures?.filter(op=>op.page===page)
    if(!ops?.length)return
    if(ops.length>64)throw Error('一张图片最多保留 64 次消除操作')
    const snapshot=async()=>{
      const s=await stat(f.filePath,{bigint:true})
      return [f.filePath,s.ino,s.mtimeNs,s.size,page].join('|')
    }
    const version=await snapshot()
    const cacheKey=n=>createHash('sha256').update(version).update(JSON.stringify(ops.slice(0,n))).digest('hex')
    const key=cacheKey(ops.length)
    let value=patches.get(key)
    if(!value){
      const previous=patches.get(cacheKey(ops.length-1))
      value=await run('repair',{path:f.filePath,params:{page,erasures:ops},previous})
      if(await snapshot()!==version)throw Error('消除期间原件已变化，请重新操作')
    }
    patches.delete(key);patches.set(key,value)
    let memory=0
    for(const [k,rows] of [...patches].reverse()){
      memory+=rows.reduce((n,r)=>n+r.rgba.length,0)
      if(memory>96*MiB||patches.size>16&&k!==key)patches.delete(k)
    }
    return value
  }
  async function result(type,payload,job) {
    const signal=job.ctrl.signal
    signal.throwIfAborted()
    const run=(task,args)=>pool.run(task,args,signal,value=>{job.progress=value})
    if(payload.paramsToken)payload={...payload,params:JSON.parse(uploads.take(payload.paramsToken,'sequence'))}
    if(type==='art'||type==='animation'){
      let f,buffer,info
      if(type==='art'){
        f=await fileFor(payload.id)
        buffer=uploads.take(payload.token,'art')
        info=await run('art',{buffer,format:payload.format})
      }else{
        const {sources,frames,options}=JSON.parse(uploads.take(payload.token,'sequence'))
        if(!Array.isArray(sources)||!sources.length||sources.length>480)throw Error('动图来源数量无效')
        const inputs=[]
        for(const item of sources){
          signal.throwIfAborted()
          const file=await fileFor(item.id,'image')
          f??=file
          const referencePath=item.referenceId?(await fileFor(item.referenceId,'image')).filePath:undefined
          inputs.push({path:file.filePath,referencePath,params:item.params})
        }
        const out=await run('animation',{sources:inputs,frames,options})
        buffer=Buffer.from(out.buffer.buffer,out.buffer.byteOffset,out.buffer.byteLength)
        info={width:out.width,height:out.height,pages:out.pages,format:out.format}
      }
      signal.throwIfAborted()
      const ext=info.format==='jpeg'?'jpg':info.format
      const label=type==='animation'?'动图':payload.label==='报告'?'报告':'工坊'
      const tile=type==='art'&&Number.isInteger(payload.tile)&&payload.tile>0&&payload.tile<=9?'-九宫格-0'+payload.tile:''
      const name='喵星图-'+label+'-'+new Date().toISOString().slice(0,10)+tile+'.'+ext
      const path='temp/'+runId+'/'+job.id+'.'+ext
      const meta={...info,name,bytes:buffer.length}
      if(!payload.toLibrary)return {...meta,token:storeBuffer(buffer)}
      try{
        await write(path,buffer,signal)
        return {...meta,...await saveMedia(path,f,name,job)}
      }finally{await remove(path)}
    }
    if(['backup','restoreCheck','restore'].includes(type)){
      // Jobs run serially. Seal state RPCs before awaiting writes that were already in flight.
      stateBusy=true
      const progress=(done,total)=>{job.progress={done,total}}
      try{
        await stateTail
        if(await recovering)throw Error('恢复回滚未完成，请检查存储空间后重新启用插件')
        signal.throwIfAborted()
        if(type==='backup'){
          const buffer=await createArchive(ctx,signal,progress)
          return {token:storeBuffer(buffer),bytes:buffer.length,name:'喵星图编辑器-'+new Date().toISOString().slice(0,10)+'.zip'}
        }
        const data=uploads.take(payload.token,'archive')
        if(type==='restore'){
          const options=JSON.parse(uploads.take(payload.options,'sequence'))
          let r
          try{
            r=await restoreArchive(ctx,data,options,signal,progress,()=>{job.committing=true})
            invalidateUploads()
          }catch(e){
            recovering=recoverRestore(ctx).then(()=>null,e=>e)
            await recovering
            throw e
          }
          return {...r,skipped:r.skipped.slice(0,100),totalSkipped:r.skipped.length}
        }
        const buffer=Buffer.from(JSON.stringify(await inspectArchive(ctx,data,signal,progress)))
        return {token:storeBuffer(buffer),bytes:buffer.length}
      }finally{stateBusy=false}
    }
    if(type==='scan'){
      const {ids,kind}=payload
      if(!['inspect','similar','duplicate','faces'].includes(kind)||(kind==='faces'&&ids?.length>12)||!Array.isArray(ids)||!ids.length||ids.length>40)throw Error('请每批传入 1 至 40 张照片')
      const items=[]
      for(const id of ids){
        signal.throwIfAborted()
        const file=await fileFor(id,'image').catch(()=>null)
        items.push({id,path:file?.filePath})
      }
      return run('scan',{items,kind})
    }
    if(type==='gather'||type==='summary'){
      const b=batches.get(payload.session)
      if(!b)throw Error('洞察任务已过期')
      b.at=Date.now()
      if(type==='gather'){
        if(!Array.isArray(payload.items)||payload.items.length>50)throw Error('每批最多 50 项')
        const rows=[],ids=new Set(),skipped={missing:0,corrupted:0,readFailed:0}
        for(const {id,decoded,metadata,outfit,decodeError} of payload.items){
          signal.throwIfAborted()
          if(b.seen.has(id)||ids.has(id))continue
          ids.add(id)
          const f=await fileFor(id,null,skipped).catch(()=>{skipped.readFailed++;return null})
          if(!f)continue
          const {id:mediaId,filePath,fileType,createdAt,modifiedAt,favorite,tags}=f
          try{
            if(!(await stat(filePath)).isFile()){skipped.readFailed++;continue}
          }catch(e){
            if(['ENOENT','ENOTDIR'].includes(e.code))skipped.missing++
            else skipped.readFailed++
            continue
          }
          const file={id:mediaId,fileType,createdAt,modifiedAt,tags,outfit,albumKey:f.albumKey,isFavorite:favorite}
          rows.push({file,decoded,metadata,decodeError,gps:null,path:filePath})
        }
        const checked=await run('gps',rows)
        signal.throwIfAborted()
        for(const id of ids)b.seen.add(id)
        b.rows.push(...checked.rows)
        for(const key of Object.keys(skipped))b.skipped[key]+=skipped[key]+checked.skipped[key]
        return {count:b.rows.length}
      }
      batches.delete(payload.session)
      const summary=await run('aggregate',{rows:b.rows,skipped:b.skipped})
      // The catalog can still list unreadable originals. Exclude their IDs from
      // tone sampling and playback, including after reloading this report.
      if(b.seen.size>b.rows.length){
        for(const {file} of b.rows)b.seen.delete(file.id)
        summary.excludedIds=[...b.seen].filter(Number.isSafeInteger)
      }
      const data=Buffer.from(JSON.stringify(summary))
      if(data.length>16*MiB)throw Error('统计结果超出缓存容量')
      const path='insights/'+job.id+'.json'
      const token=storeBuffer(data)
      artifact(token).summary={key:b.key,path,order:b.order}
      try{
        await write(path,data,signal)
        signal.throwIfAborted()
        if(!payload.deferCache)await commitSummary(token)
        return {token,bytes:data.length}
      }catch(e){await dispose(token);throw e}
    }
    if(type==='sample'){
      const a=artifact(payload.token)
      if(!a.path||![payload.x,payload.y].every(Number.isFinite))throw Error('无法取色')
      return run('sample',{x:payload.x,y:payload.y,buffer:Buffer.from(await ctx.files.readBase64(a.path),'base64')})
    }
    const f=await fileFor(payload.id,type==='video'?(payload.movie?null:'video'):'image')
    if(type==='frames'){
      const meta=await run('frames',{path:f.filePath})
      if(meta.pages<=480)return meta
      const buffer=Buffer.from(JSON.stringify(meta))
      return {token:storeBuffer(buffer),bytes:buffer.length}
    }
    if(type==='analyze'||type==='palette')return run(type,{path:f.filePath,page:payload.page,count:Math.max(1,Math.min(10,Number(payload.count)||5))})
    if(type==='repair'){
      await repairsFor(f,payload.params,run)
      return {ok:true}
    }
    if(['refine','segment','faces'].includes(type))return run(type,{path:f.filePath,params:payload.params,repairs:await repairsFor(f,payload.params,run)})
    const stem=parse(basename(f.fileName)).name.slice(0,145)
    if(type==='video'){
      const folder=payload.toLibrary===false
      const path='temp/'+runId+'/'+job.id+(folder?'.parts':'.mp4')
      let remainder=Buffer.alloc(0),index=0,retained=false
      const stage=part=>ctx.files.writeBase64(path+'/'+index++ +'.part',part.toString('base64'))
      try{
        const overlay=payload.overlay?uploads.take(payload.overlay,'overlay'):null
        const append=async chunk=>{
          signal.throwIfAborted()
          if(folder){
            const data=remainder.length?Buffer.concat([remainder,chunk]):chunk
            let i=0
            for(;i+CHUNK<=data.length;i+=CHUNK){
              signal.throwIfAborted()
              await stage(data.subarray(i,i+CHUNK))
            }
            remainder=data.subarray(i)
          }else await ctx.files.appendBase64(path,chunk.toString('base64'))
          job.bytes=(job.bytes||0)+chunk.length
        }
        let bytes
        if(payload.movie){
          const options=JSON.parse(uploads.take(payload.movie,'sequence'))
          if(!Array.isArray(options.sources)||!options.sources.length||options.sources.length>36||options.sources[0].id!==f.id)
            throw Error('视频素材列表无效')
          const sources=[]
          for(const source of options.sources){
            signal.throwIfAborted()
            const item=await fileFor(source.id)
            const referencePath=source.referenceId?(await fileFor(source.referenceId,'image')).filePath:undefined
            sources.push({duration:source.duration,params:source.params,referencePath,fileType:item.fileType,filePath:item.filePath})
          }
          const ink=payload.layers?uploads.take(payload.layers,'layers'):null
          bytes=await composeMovie({...options,sources,ink},signal,append,{
            readMusic,progress:value=>{job.progress=value},
            photo:async({filePath,params,referencePath})=>{
              const repairs=await repairsFor({filePath},params,run)
              const out=await run('render',{path:filePath,params:{...params,maxEdge:Math.max(options.width,options.height)},repairs,referencePath,format:'png'})
              return Buffer.from(out.buffer)
            }
          })
        }else bytes=await transcode(f,{...payload.video,overlay},signal,append)
        signal.throwIfAborted()
        const name=stem+(payload.movie?'-短片.mp4':overlay?'-工坊.mp4':'-压缩.mp4')
        if(folder){
          if(remainder.length)await stage(remainder)
          signal.throwIfAborted()
          const token=randomUUID()
          artifacts.set(token,{video:path,at:Date.now(),bytes})
          retained=true
          return {token,name,bytes}
        }
        return {...await saveMedia(path,f,name,job),bytes}
      }finally{if(!retained)await remove(path)}
    }
    const referencePath=payload.referenceId?(await fileFor(payload.referenceId,'image')).filePath:undefined
    const format=['jpeg','webp','png'].includes(payload.format)?payload.format:'jpeg'
    const quality=Math.min(100,Math.max(1,Math.round(Number(payload.quality)||90)))
    const params={...payload.params}
    if(type==='render'&&payload.batchDefaults&&Number.isSafeInteger(params.page)&&params.page>0){
      const [info]=await run('scan',{items:[{id:f.id,path:f.filePath}],kind:'inspect'})
      if(!info.failed&&params.page>=info.pages)params.page=0
    }
    for(const k of ['protect','subject'])if(params[k]?.length>10000)throw Error('选区过于复杂')
    const phase=type==='preview'&&['fast','base'].includes(payload.phase)?payload.phase:undefined
    const repairs=await repairsFor(f,params,run)
    const out=await run(type,{path:f.filePath,referencePath,format,params,quality,phase,repairs})
    const data=Buffer.from(out.buffer.buffer,out.buffer.byteOffset,out.buffer.byteLength)
    const token=randomUUID(),ext=out.format||format
    const path=`temp/${runId}/${token}.${ext}`
    const info={width:out.width,height:out.height,format:ext,bytes:data.length,pages:out.pages}
    const suffix=out.pages>1?'-第'+String((params.page??0)+1).padStart(Math.max(3,String(out.pages).length),'0')+'帧':''
    const name=stem+'-编辑'+suffix+'.'+(ext==='jpeg'?'jpg':ext)
    if(type==='preview'&&payload.proof){
      if(data.length>16*MiB)throw Error('效果预览过大')
      return {...info,token:storeBuffer(data)}
    }
    if(type==='preview'){
      if(data.length>16*MiB)throw Error('预览图超出宿主读取限制')
      try{
        await write(path,data,signal)
        signal.throwIfAborted()
      }catch(error){await remove(path);throw error}
      // Temporary frames must not evict the six full previews used for sampling.
      const temporary=!!phase
      artifacts.set(token,{path,temporary,at:Date.now()})
      const previous=[...artifacts].filter(([,a])=>a.path&&a.temporary===temporary)
      for(const [old] of previous.slice(0,temporary?-3:-6))await dispose(old)
      return {...info,sourceWidth:out.sourceWidth,sourceHeight:out.sourceHeight,token,
        displayWidth:out.displayWidth,displayHeight:out.displayHeight,url:`plugin://meow.editor/__files__/${path}`}
    }
    if(payload.measure)return info
    if(payload.toLibrary){
      try{
        await write(path,data,signal)
        signal.throwIfAborted()
        return {...info,...await saveMedia(path,f,name,job)}
      }finally{await remove(path)}
    }
    if(data.length>48*MiB)throw Error('成图超过宿主另存上限 48 MiB，请选择保存到图库或调低尺寸')
    return {...info,token:storeBuffer(data),name}
  }
  function storeBuffer(buffer){
    const token=randomUUID()
    artifacts.set(token,{buffer,at:Date.now()})
    const old=[...artifacts].filter(([,a])=>a.buffer)
    for(const [k] of old.slice(0,-4))void dispose(k)
    return token
  }
  function abort(job){
    if(!job||!['queued','running'].includes(job.state))return
    if(job.committing)job.finishAfterCommit=true
    else job.ctrl.abort()
  }
  ctx.task.onCancel(()=>abort(active))
  function register(name,fn){ctx.handlers.register(name,fn)}
  const invalidateUploads=registerState({register:stateAction,files:ctx.files,fileFor,storeBuffer})
  const readMusic=localMusic({register:stateAction,files:ctx.files,uploads,storeBuffer})
  register('info',()=>({version:1,release:__EDITOR_VERSION__,platform:process.platform,arch:process.arch,offline:true}))
  register('begin',({key,skipped={}})=>{
    if(batches.size>=3)throw Error('已有洞察任务进行中，请稍后重试')
    const session=randomUUID()
    const count=n=>Number.isSafeInteger(n)&&n>0?n:0
    batches.set(session,{rows:[],seen:new Set(),key,order:++issued,at:Date.now(),skipped:{missing:count(skipped.missing),corrupted:count(skipped.corrupted),readFailed:0}})
    return session
  })
  register('discard',({session})=>batches.delete(session))
  register('commitSummary',({token})=>commitSummary(token))
  register('cached',async({key})=>{
    try{
      const meta=JSON.parse(Buffer.from(await ctx.files.readBase64(cacheFile),'base64'))
      if(key!==meta.key||!/^insights\/[0-9a-f-]+\.json$/.test(meta.path))return null
      const data=Buffer.from(await ctx.files.readBase64(meta.path),'base64')
      return {token:storeBuffer(data),bytes:data.length}
    }catch{return null}
  })
  register('chunk',({token,offset})=>{
    const {video,bytes,buffer:data}=artifact(token)
    if(video){
      if(!Number.isSafeInteger(offset)||offset<0||offset>=bytes||offset%CHUNK)throw Error('视频分块请求无效')
      return ctx.files.readBase64(video+'/'+offset/CHUNK+'.part')
    }
    if(!data||!Number.isSafeInteger(offset)||offset<0||offset>=data.length)throw Error('无效的分块请求')
    return data.subarray(offset,offset+CHUNK).toString('base64')
  })
  register('release',async({token})=>{await dispose(token);return true})
  register('clear',async()=>{
    if(active||batches.size)throw Error('请等待当前任务完成')
    pool.stop();patches.clear()
    await Promise.all([...artifacts.keys()].map(dispose));await remove('insights');return true
  })
  register('start',({type,payload={}})=>{
    if(closed||!commandTypes.includes(type))throw Error('任务无法启动')
    if([...jobs.values()].filter(t=>['queued','running'].includes(t.state)).length>32)throw Error('任务队列已满')
    const id=randomUUID()
    const job={id,state:'queued',at:Date.now(),ctrl:new AbortController()}
    if(type==='preview')job.finished=Promise.withResolvers()
    jobs.set(id,job)
    const notify=['video','render','summary','animation','art'].includes(type)&&!(type==='animation'&&payload.previewOnly&&!payload.toLibrary)
    tail=tail.then(async()=>{
      await startup
      active=job
      try{
        job.ctrl.signal.throwIfAborted()
        job.state='running'
        if(notify)ctx.task.report({label:{art:'保存作品',animation:'生成动图',video:payload.overlay||payload.movie?'视频工坊':'视频压缩',render:'图片导出',summary:'生成洞察'}[type],state:'running',percent:null})
        job.value=await result(type,payload,job)
        if(job.finishAfterCommit)job.value.stopBatch=true
        job.ctrl.signal.throwIfAborted()
        job.state='done'
      }catch(e){
        job.state=job.ctrl.signal.aborted?'cancelled':'error'
        job.error=job.state==='cancelled'?'任务已取消':String(e.message||e).slice(0,240)
      }finally{
        active=null;job.at=Date.now()
        job.finished?.resolve()
        if(notify&&!closed)ctx.task.report({state:job.state,message:job.error||null})
      }
    }).catch(()=>{})
    return {id}
  })
  register('status',async({id,waitMs})=>{
    const j=jobs.get(id)
    if(!j)throw Error('计算任务已过期')
    if(j.finished&&Number.isFinite(waitMs)&&waitMs>0&&['queued','running'].includes(j.state)){
      let timer
      try{
        await Promise.race([j.finished.promise,new Promise(resolve=>{timer=setTimeout(resolve,Math.min(1000,waitMs))})])
      }finally{clearTimeout(timer)}
    }
    if(!['queued','running'].includes(j.state))jobs.delete(id)
    return {state:j.state,value:j.value,error:j.error,bytes:j.bytes,progress:j.progress}
  })
  register('cancel',({id})=>{abort(jobs.get(id));return true})
  close=async()=>{
    closed=true;clearInterval(timer)
    for(const job of jobs.values())abort(job)
    pool.stop();await tail;await commits
    await remove('temp/'+runId)
    jobs.clear();batches.clear();artifacts.clear();uploads.clear();patches.clear()
  }
}
export async function deactivate(){await close?.();close=null}
