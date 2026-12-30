import {test} from 'node:test'
import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
import {unzipSync} from 'fflate'
import {registerState} from '../src/engine/state.mjs'
import {createArchive,inspectArchive,restoreArchive} from '../src/engine/archive.mjs'
import {progressRevision} from '../src/engine/progress.mjs'
import {createStateStore,packHistory} from '../src/ui/state.js'
import {writeBatch,undoBatch} from '../src/ui/batch.js'
import {filterFiles,progressLabel} from '../src/ui/organize.js'
import {createApi} from '../src/ui/api.js'
import {backupConflicts} from '../src/ui/backupReview.js'
import {startingRecipe} from '../src/recipe.js'

function workspace(ids=[1,2,3,4]){
  const docs=new Map(),handlers=new Map(),buffers=new Map()
  const media=ids.map((id,i)=>({id,fileName:'相片'+id+'.jpg',fileType:'image',isFavorite:i===0,
    filePath:new URL(['./progress.test.mjs','./organize.test.mjs','./recipes.test.mjs','./collections.test.mjs'][i],import.meta.url)}))
  const fileFor=id=>{
    const file=media.find(f=>f.id===id)
    if(!file||file.isMissing)throw Error('素材不可用')
    return file
  }
  const files={
    stat:async path=>docs.has(path),readBase64:async path=>docs.get(path),writeBase64:async(path,v)=>docs.set(path,v),
    remove:async path=>{for(const k of docs.keys())if(k===path||k.startsWith(path+'/'))docs.delete(k)},
    list:async dir=>[...docs.keys()].filter(k=>k.startsWith(dir+'/')).map(path=>({path,name:path.split('/').at(-1)}))
  }
  const ctx={files,library:{list:async()=>({items:media}),get:fileFor},storage:{get:async()=>null}}
  const register=(k,fn)=>handlers.set(k,fn)
  let token=0
  const storeBuffer=b=>{buffers.set(++token,b);return token}
  register('chunk',({token,offset})=>buffers.get(token).subarray(offset,offset+384*1024).toString('base64'))
  register('release',({token})=>buffers.delete(token))
  const call=async(k,args)=>handlers.get(k)(args)
  const foreground=fn=>fn(new AbortController().signal,()=>{})
  const connect=()=>{
    registerState({register,files,fileFor,storeBuffer})
    return {state:createStateStore(call),foreground}
  }
  return {api:connect(),connect,ctx,docs,media,call}
}
const recipe=(exposure=0,ref=null)=>{
  const r=startingRecipe({fileName:'a.jpg'})
  return {...r,params:{...r.params,exposure},referenceId:ref}
}
const history=now=>({past:[],now,future:[]})
async function save(state,id,h){
  const {signature}=await state.readDraft(id)
  await state.saveDraft(id,signature,h)
}
test('撤销整批跨重启恢复旧草稿和完整重做链，移除批次新建稿并保护后续操作和已变化原件',async()=>{
  const {api,media,connect,docs}=workspace()
  const initial={past:[recipe(0)],now:recipe(.2),future:[recipe(.4)]}
  await save(api.state,1,initial)
  const old=docs.get('drafts/1.gz')
  const result=await writeBatch(api,media,recipe(1),['tone'])
  assert.deepEqual(result.saved,[1,2,3,4])
  const next=connect()
  await save(next.state,3,history(recipe(.9)))
  media[3].sha256='replacement'
  const receipt=await next.state.draftBatch()
  const {restored,skipped,errors}=await undoBatch(next,receipt)
  assert.deepEqual(errors,[])
  assert.equal(skipped.length,2)
  assert.deepEqual(restored,[1,2])
  assert.equal(docs.get('drafts/1.gz'),old)
  assert.deepEqual((await next.state.readDraft(1)).value,initial)
  assert.equal((await next.state.readDraft(2)).value,null)
  assert.equal((await next.state.readDraft(3)).value.now.params.exposure,.9)
  assert.equal((await next.state.readDraft(4)).value.now.params.exposure,1)
  assert.equal(await next.state.draftBatch(),null)
})
test('批量中止可继续撤销，写入失败不覆盖上一次可撤销记录，清空草稿清除本机快照',async()=>{
  const {api,media,ctx,docs}=workspace()
  await writeBatch(api,media,recipe(1),['tone'])
  const first=await api.state.draftBatch()
  await writeBatch(api,media,recipe(1),['tone'])
  assert.deepEqual(await api.state.draftBatch(),first)
  const put=ctx.files.writeBase64
  ctx.files.writeBase64=async(k,b)=>{if(k==='drafts/1.gz')throw Error('无空间');await put(k,b)}
  const failed=await writeBatch(api,[media[0]],recipe(2),['tone'])
  assert.equal(failed.failures.length,1)
  assert.deepEqual(await api.state.draftBatch(),first)
  ctx.files.writeBase64=put
  const stop=new AbortController()
  const partial={...api,foreground:fn=>fn(stop.signal,()=>stop.abort())}
  const outcome=await undoBatch(partial,first)
  assert.equal(outcome.stopped,true)
  assert.deepEqual(outcome.restored,[1])
  media[1].isMissing=true
  const rest=await undoBatch(api,await api.state.draftBatch())
  assert.deepEqual(rest.restored,[3,4])
  assert.equal(rest.errors.length,1)
  assert.deepEqual((await api.state.draftBatch()).ids,[2])
  media[1].isMissing=false
  assert.deepEqual((await undoBatch(api,await api.state.draftBatch())).restored,[2])
  await writeBatch(api,media,recipe(.25),['tone'])
  await writeBatch(api,[media[2]],recipe(.45),['tone'])
  assert.deepEqual((await api.state.draftBatch()).ids,[3])
  await api.state.clearDrafts()
  assert.equal(await api.state.draftBatch(),null)
  assert.equal([...docs].length,0)
})
test('写入前核对读取时版本，跳过另一窗口修改的草稿',async()=>{
  const {api}=workspace()
  const {version,signature}=await api.state.readDraft(1)
  const key=await api.state.beginDraftBatch()
  await api.state.saveDraft(1,signature,history(recipe(.9)))
  await assert.rejects(api.state.saveDraft(1,signature,history(recipe(.2)),null,key,version),/其他窗口/)
  assert.equal((await api.state.readDraft(1)).value.now.params.exposure,.9)
  assert.equal(await api.state.draftBatch(),null)
})
test('旧草稿自动识别，编辑进度按当前配方判断，与收藏及搜索条件组合，撤销后恢复原标记',async()=>{
  const {api,docs,media,connect}=workspace()
  const {signature}=await api.state.readDraft(1)
  docs.set('drafts/1.gz',gzipSync(JSON.stringify({v:1,signature,value:packHistory(history(recipe(1)))})).toString('base64'))
  const {state}=connect()
  await save(state,2,history(recipe()))
  await state.recordExport(await state.exportBaseline(1))
  await state.recordExport(await state.exportBaseline(3))
  const select=async(stage,more={})=>filterFiles(media,{stage,progressById:await state.progress(media),...more}).map(x=>x.id)
  assert.deepEqual(await select('original'),[2,3,4])
  assert.deepEqual(await select('draft'),[1,2])
  assert.deepEqual(await select('edited'),[1])
  assert.deepEqual(await select('exported'),[1,3])
  assert.deepEqual(await select('exported',{favorite:true,search:'相片'}),[1])
  assert.deepEqual(await select('modified'),[])
  await save(state,1,{past:[recipe(1)],now:recipe(.9),future:[]})
  assert.deepEqual(await select('modified'),[1])
  assert.equal(progressLabel((await state.progress(media)).get(1)),'导出后有修改')
  await save(state,1,{past:[],now:recipe(1),future:[recipe(.9)]})
  assert.deepEqual(await select('modified'),[])
  media[0].sha256='stale'
  assert.deepEqual(await select('exported'),[3])
  assert.deepEqual(await select('edited'),[])
  assert.deepEqual(await select('draft'),[1,2])
  assert.equal(progressLabel((await state.progress(media)).get(1)),'待核对')
})
test('导出进度区分蒙版内容，忽略与当前配方无关的历史记录',()=>{
  const off=recipe()
  Object.assign(off.params,{preset:'film',presetStrength:0,output:null})
  assert.equal(progressRevision(packHistory(history(off)),{fileName:'a.jpg'}),'original')
  const now=recipe(.1)
  now.params.matte={data:0}
  const rev=(a,b)=>progressRevision({now,masks:[a,b]},{fileName:'a.jpg'})
  assert.notEqual(rev('a','a'),rev('b','a'))
  assert.equal(rev('a','a'),rev('a','b'))
})
test('导出副本只登记新写入的素材，重复、取消与失败不记入，逐帧未完成不标记',async()=>{
  const {media,call}=workspace()
  const outputs=['imported','duplicate','error','imported','imported','error','imported','abort','imported']
  const handlers={call:async(name,payload)=>{
    if(name==='start')return {id:'test'}
    if(name==='status'){
      const status=outputs.shift()
      if(status==='error')throw Error('模拟失败')
      if(status==='abort')throw new DOMException('停止','AbortError')
      return {state:'done',value:{status,bytes:123}}
    }
    return call(name,payload)
  }}
  const api=createApi({handlers},{},{confirm:async()=>'alternate',toast(){},progress(){},refresh(){}})
  const result=await api.exportFiles({files:media,recipe:recipe()})
  assert.equal(result.errors.length,1)
  assert.equal(result.existing,1)
  assert.deepEqual([...(await api.state.progress(media)).keys()],[1,4])
  await api.exportFiles({files:[media[1]],recipe:recipe(),allPages:2})
  assert.deepEqual([...(await api.state.progress(media)).keys()],[1,4])
  const stopped=await api.exportFiles({files:[media[1],media[2],media[3]],recipe:recipe()})
  assert.equal(stopped.savedCount,1)
  assert.deepEqual([...(await api.state.progress(media)).keys()],[1,2,4])
  assert.deepEqual(outputs,['imported'])
})
test('恢复中断的首份写入只把已持久化的批次登记到撤销列表',async()=>{
  const {api,media,connect,docs}=workspace()
  await writeBatch(api,[media[0]],recipe(.2),['tone'])
  const first=await api.state.draftBatch()
  const marker='state/batch/current.json'
  const pending={key:'next',previous:first.key,pending:2,after:'not-committed'}
  docs.set(marker,Buffer.from(JSON.stringify(pending)).toString('base64'))
  assert.deepEqual(await connect().state.draftBatch(),first)
  await writeBatch(api,[media[1]],recipe(.8),['tone'])
  const next=await api.state.draftBatch()
  const {version}=await api.state.readDraft(2)
  docs.set(marker,Buffer.from(JSON.stringify({...pending,key:next.key,after:version})).toString('base64'))
  assert.deepEqual(await connect().state.draftBatch(),next)
})
test('备份导出记录可迁移，签名和参考图随重连更新，撤销仅留本机，冲突默认保留',async()=>{
  const src=workspace(),{state}=src.api
  await save(state,1,history(recipe(1,2)))
  await state.recordExport(await state.exportBaseline(1))
  await state.recordExport(await state.exportBaseline(2))
  await writeBatch(src.api,[src.media[2]],recipe(2),['tone'])
  const data=await createArchive(src.ctx)
  assert.equal(Object.keys(unzipSync(data)).some(k=>k.startsWith('state/batch')),false)
  const dest=workspace([91,92,93,94])
  const view=await inspectArchive(dest.ctx,data)
  assert.equal(view.counts.exports,2)
  const links=view.refs.map(r=>[r.id,r.target])
  await restoreArchive(dest.ctx,data,{links})
  const next=dest.connect()
  const rows=await next.state.progress(dest.media)
  assert.equal(rows.get(91).exported,true)
  assert.equal(rows.get(91).modified,false)
  assert.equal(rows.get(92).exported,true)
  assert.equal(await next.state.draftBatch(),null)
  const again=await inspectArchive(dest.ctx,data)
  assert.equal(backupConflicts(again,Object.fromEntries(links)).filter(x=>x.includes('导出记录')).length,2)
  await save(next.state,91,history(recipe(.5,92)))
  await next.state.recordExport(await next.state.exportBaseline(91))
  await restoreArchive(dest.ctx,data,{links})
  assert.equal((await dest.connect().state.progress(dest.media)).get(91).modified,false)
})
