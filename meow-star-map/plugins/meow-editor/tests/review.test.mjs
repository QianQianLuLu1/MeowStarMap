import assert from 'node:assert/strict'
import test from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'
import {scanReview,regroupSimilar,trashReview,restoreReview,effectiveFiles,outfitCandidates,applyOutfits} from '../src/ui/review.js'

const samples=()=>[1,2,3,4,5,6,7].map(id=>({id,filePath:'C:/'+id,fileName:'季节图'+id+'.png',
  fileType:id===7?'video':'image',fileSize:id===6?9:8,isMissing:id===5,isDeleted:false}))
function host(files){
  const trash=[],restore=[],scans=[]
  const api={
    foreground:fn=>fn(new AbortController().signal,()=>{}),
    async scanFiles(kind,list){
      scans.push(list.map(f=>f.id))
      return list.map(({id})=>id===4?{id,failed:true}:{id,digest:'same'})
    },
    async confirm(){return true},
    async invoke(name,{ids,id}){
      if(name==='media:get')return {...files.find(x=>x.id===id)}
      if(name==='media:trash'){
        trash.push(ids[0])
        if(ids[0]===3)return {affected:0}
        files.find(f=>f.id===ids[0]).isDeleted=true
      }else{
        assert.equal(name,'media:restore')
        restore.push(ids[0])
        files.find(f=>f.id===ids[0]).isDeleted=false
      }
      return {affected:1}
    }
  }
  return {api,trash,restore,scans}
}
test('按大小过滤查重候选，只处理经确认且宿主实际回收的图片，撤销不碰其它项',async()=>{
  const files=samples()
  const {api,trash,restore,scans}=host(files)
  const result=await scanReview('duplicate',files,api)
  assert.deepEqual(scans,[[1,2,3,4]])
  assert.equal(result.failed,1)
  assert.deepEqual(result.groups[0].map(x=>x.id),[1,2,3])
  const args={files,api,result,selected:new Set([2,3]),patch(){}}
  await assert.rejects(trashReview({...args,selected:new Set([1,2,3])}),/保留/)
  api.confirm=async()=>false
  assert.equal(await trashReview(args),null)
  assert.deepEqual(trash,[])
  api.confirm=async()=>true
  const receipt=await trashReview(args)
  assert.deepEqual(trash,[2,3])
  assert.deepEqual(receipt.ids,[2])
  assert.equal(receipt.errors.length,1)
  assert.deepEqual([receipt.stopped,receipt.failed,receipt.remaining],[false,1,0])
  const undone=await restoreReview(api,receipt.ids,()=>{})
  assert.deepEqual(undone.ids,[])
  assert.deepEqual(restore,[2])
})
test('确认后保留项已丢失或内容发生变化时整组跳过',async()=>{
  for(const reason of ['missing','changed']){
    const source=samples(),files=structuredClone(source)
    const {api,trash}=host(source)
    const result=await scanReview('duplicate',files,api)
    if(reason==='missing')source[0].isMissing=true
    else api.scanFiles=async(kind,items)=>items.map(f=>({id:f.id,digest:f.id===2?'other':'same'}))
    const receipt=await trashReview({result,selected:new Set([2,3]),files,api,patch(){}})
    assert.equal(receipt.ids.length,0)
    assert.ok(receipt.errors.length>0)
    assert.deepEqual([receipt.stopped,receipt.failed,receipt.remaining],[false,2,0])
    assert.deepEqual(trash,[])
  }
})
test('套装规则只提供建议，文件名和标签可同时匹配，明确标注后覆盖并可撤回宿主原值',()=>{
  const files=samples().slice(0,2)
  files[0].tags=['Spring']
  files[0].outfit='冬日'
  const stored={names:{},rules:[{field:'tag',match:'spring',name:'暖春'},{field:'filename',match:'季节图',name:'四季'}]}
  assert.deepEqual(outfitCandidates(files[0],stored.rules),['暖春','四季'])
  assert.deepEqual(outfitCandidates(files[1],stored.rules),['四季'])
  assert.equal(effectiveFiles(files,stored)[0].outfit,'冬日')
  const next=applyOutfits(stored,[[1,'暖春'],[2,'四季']])
  assert.deepEqual(effectiveFiles(files,next).map(f=>f.outfit),['暖春','四季'])
  assert.deepEqual(stored.names,{})
  assert.equal(effectiveFiles(files,applyOutfits(next,[[1,null]]))[0].outfit,'冬日')
  assert.equal(files[0].outfit,'冬日')
})

test('相似组始终把代表照片与当前候选并排，奇数张也能看到对照',async()=>{
  const {reviewPair}=await import('../src/ui/review.js')
  const group=[{id:1},{id:2},{id:3}]
  assert.deepEqual(reviewPair(group,0),[group[0],group[1]])
  assert.deepEqual(reviewPair(group,1),[group[0],group[2]])
  assert.deepEqual(reviewPair([group[0]],0),[group[0]])
})

// Simulate a host that can keep stale metadata while the underlying file changes.
function similarHost(){
  const files=samples().slice(0,4),mock=host(files)
  const hashes=['0000000000000000','000000000000000f','ffffffffffffffff','ffffffffffffff00']
  const rows=hashes.map((hash,i)=>({id:i+1,hash,mean:[128,80,60],flat:false,version:'1',digest:String(i+1).repeat(64)}))
  mock.api.scanFiles=async(kind,items)=>items.map(({id})=>{
    const {hash,mean,flat,version,digest}=rows[id-1]
    if(kind==='similar')return {id,hash,mean:[...mean],flat,version}
    return digest?{id,digest,version}:{id,failed:true}
  })
  return {...mock,files,rows}
}
test('切换相似度为新成员补做完整校验，不覆盖已扫描组的原始校验值，只回收未发生变化的组',async()=>{
  const {files,api,rows,trash,restore}=similarHost()
  const strict=await scanReview('similar',files,api,4)
  assert.deepEqual(strict.groups.map(g=>g.map(r=>r.id)),[[1,2]])
  rows[0].digest='f'.repeat(64)
  const standard=await regroupSimilar(strict,8,api)
  assert.deepEqual(standard.groups.map(g=>g.map(r=>r.id)),[[1,2],[3,4]])
  const receipt=await trashReview({result:standard,files,api,selected:new Set([2,4]),patch(){}})
  assert.deepEqual(trash,[4])
  assert.deepEqual(receipt.ids,[4])
  assert.equal(receipt.errors.length,1)
  await restoreReview(api,receipt.ids,()=>{})
  assert.deepEqual(restore,[4])
})
test('相似照片校验失败、特征漂移、路径改变或磁盘版本不一致均不得回收',async()=>{
  for(const change of ['initial','digest','flat','mean','hash','path','version','deleted','wrongId','getFailed']){
    const {files,api,rows,trash}=similarHost()
    if(change==='initial')rows[1].digest=null
    const result=await scanReview('similar',files,api)
    if(change==='initial'){
      assert.equal(result.skippedGroups,1)
      assert.deepEqual(result.groups.map(g=>g.map(r=>r.id)),[[3,4]])
      continue
    }
    if(change==='path')files[0].filePath='C:/changed'
    else if(change==='deleted')files[0].deleted=true
    else if(change==='wrongId'||change==='getFailed'){
      const invoke=api.invoke
      api.invoke=async(name,args)=>{
        if(name!=='media:get'||args.id!==1)return invoke(name,args)
        if(change==='getFailed')throw Error('图库查询失败')
        return {...files[0],id:10}
      }
    }
    else rows[0][change]={digest:null,flat:true,mean:[129,80,60],hash:'0000000000000001',version:'2'}[change]
    const receipt=await trashReview({result,files,api,selected:new Set([2]),patch(){}})
    assert.deepEqual(trash,[])
    assert.deepEqual(receipt.ids,[])
    assert.match(receipt.errors.join(''),/重新扫描/)
  }
})
test('相似照片复核中途取消，已回收项仍可撤销，未处理的组保持原样',async()=>{
  const {files,api,trash,restore}=similarHost()
  const result=await scanReview('similar',files,api)
  const scan=api.scanFiles
  api.scanFiles=async(kind,items)=>{
    if(kind==='duplicate'&&items.some(f=>f.id===3))throw new DOMException('停止','AbortError')
    return scan(kind,items)
  }
  const receipt=await trashReview({result,files,api,selected:new Set([2,4]),patch(){}})
  assert.deepEqual(trash,[2])
  assert.deepEqual(receipt.ids,[2])
  assert.deepEqual([receipt.stopped,receipt.failed,receipt.remaining],[true,0,1])
  assert.deepEqual(receipt.errors,[])
  await restoreReview(api,receipt.ids,()=>{})
  assert.deepEqual(restore,[2])
})

test('部分撤销失败列出文件，下次只重试剩余项，原回收统计不变',async()=>{
  const {files,api,restore}=similarHost()
  const result=await scanReview('similar',files,api)
  const receipt=await trashReview({result,files,api,selected:new Set([2,4]),patch(){}})
  assert.deepEqual([receipt.ids,receipt.failed,receipt.remaining],[[2,4],0,0])
  const invoke=api.invoke
  api.invoke=async(name,args)=>name==='media:restore'&&args.ids[0]===4?{affected:0}:invoke(name,args)
  const pending=await restoreReview(api,receipt.ids,()=>{})
  assert.deepEqual(pending.ids,[4])
  assert.match(pending.errors[0],/季节图4\.png/)
  api.invoke=invoke
  assert.deepEqual(await restoreReview(api,pending.ids,()=>{}),{ids:[],errors:[]})
  assert.deepEqual(restore,[2,4])
  assert.deepEqual([receipt.ids,receipt.failed,receipt.remaining],[[2,4],0,0])
})

test('初扫和切换阈值时都能停止相似分组，不继续校验，也不改变上次结果',async()=>{
  const {files,api}=similarHost()
  const previous=await scanReview('similar',files,api,4)
  const original=structuredClone(previous)
  const scan=api.scanFiles
  for(const initial of [true,false]){
    const controller=new AbortController(),calls=[]
    let tasks=0
    api.foreground=fn=>{
      tasks++
      return fn(controller.signal,label=>{if(label.includes('分组'))controller.abort()})
    }
    api.scanFiles=async(kind,items,label,task)=>{
      calls.push(kind)
      assert.equal(task?.signal,controller.signal)
      return scan(kind,items)
    }
    await assert.rejects(initial?scanReview('similar',files,api):regroupSimilar(previous,8,api),{name:'AbortError'})
    assert.equal(tasks,1)
    assert.deepEqual(calls,initial?['similar']:[])
    assert.deepEqual(previous,original)
  }
})

test('核对图库状态时停止，无需等待读取响应，保留已回收记录并忽略迟到的回复',async()=>{
  for(const fail of [false,true]){
    const {files,api,trash,restore}=similarHost()
    const result=await scanReview('similar',files,api)
    const controller=new AbortController(),requested=Promise.withResolvers(),pending=Promise.withResolvers()
    api.foreground=fn=>fn(controller.signal,()=>{})
    const invoke=api.invoke
    api.invoke=(name,args)=>{
      if(name==='media:get'&&args.id===3){
        requested.resolve()
        return pending.promise
      }
      return invoke(name,args)
    }
    const running=trashReview({result,files,api,selected:new Set([2,4]),patch(){}})
    await requested.promise
    controller.abort()
    try{
      const receipt=await Promise.race([running,sleep(500,null)])
      assert.ok(receipt?.stopped)
      assert.deepEqual([receipt.ids,receipt.failed,receipt.remaining],[[2],0,1])
      await restoreReview(api,receipt.ids,()=>{})
      assert.deepEqual(restore,[2])
    }finally{
      if(fail)pending.reject(Error('旧查询超时'))
      else pending.resolve(files[2])
      await running
    }
    assert.deepEqual(trash,[2])
  }
})
