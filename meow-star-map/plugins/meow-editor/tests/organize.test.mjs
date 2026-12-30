import {test} from 'node:test'
import assert from 'node:assert/strict'
import {deckFor,filterFiles} from '../src/ui/organize.js'
import {createApi} from '../src/ui/api.js'
import {nearestGlobeAngle} from '../src/ui/globe.js'
test('跨日期线聚焦沿最短方向旋转，保留拖动积累的整圈角度',()=>{
  const angle=d=>d*Math.PI/180
  for(const sign of [-1,1]){
    const from=angle(sign*(360*3+179))
    const to=nearestGlobeAngle(from,angle(-sign*179))
    assert.ok(Math.abs(to-from-angle(2*sign))<1e-8)
  }
})
const now=new Date(2026,11,20)
const files=Array.from({length:70},(_,id)=>({id:id+1,fileName:'照片'+id,fileType:id===4?'video':'image',albumKey:id===5?'风景':'人物',fileSize:id,createdAt:new Date(id===0?2025:2026,11,id===0||id===1?20:16),tags:['标签'],isFavorite:id===3,isDeleted:id===7}))
test('filters combine, respect local calendar, skip trash and sort by size',()=>{
  const filter=state=>filterFiles(files,state,new Map(),now).map(f=>f.id)
  assert.deepEqual(filter({date:'anniversary'}),[1])
  assert.deepEqual(filter({date:'today'}),[2])
  assert.deepEqual(filter({kind:'video',search:'标签'}),[5])
  assert.deepEqual(filter({album:'人物',favorite:true}),[4])
  assert.equal(filter({order:'big'})[0],70)
  assert.ok(!filter({}).includes(8))
  assert.deepEqual(filterFiles(files,{quality:'暗光'},new Map([[2,{flags:['暗光']}]])),[files[1]])
})
test('random and sequential rounds preserve source order outside the round',()=>{
  const copy=[...files]
  assert.equal(new Set(deckFor(files,16,true)).size,16)
  assert.deepEqual(deckFor(files,8,false),files.slice(0,8))
  assert.deepEqual(copy,files)
})
test('回收后刷新过的图库接收完整恢复记录，保持拍摄时间和编号倒序，不插入孤立状态',async()=>{
  const {patchLibrary}=await import('../src/ui/organize.js')
  const current=[{...files[0],id:5,createdAt:'2026-12-12'},{...files[0],id:4,createdAt:'2026-12-10'},{...files[0],id:2,createdAt:'2026-12-10'}]
  const recovered={...current[1],id:3,fileName:'找回.png',isDeleted:false}
  const refreshed=patchLibrary(current,recovered)
  assert.deepEqual(refreshed.map(f=>f.id),[5,4,3,2])
  assert.deepEqual(patchLibrary(refreshed,recovered),refreshed)
  assert.deepEqual(patchLibrary(refreshed,{id:3,isFavorite:true})[2],{...recovered,isFavorite:true})
  for(const row of [{id:6,isFavorite:true},{...recovered,id:7,isDeleted:true},null])
    assert.deepEqual(patchLibrary(refreshed,row),refreshed)
  assert.deepEqual(current.map(f=>f.id),[5,4,2])
})
test('insight cache key changes after a photo leaves the gallery',async()=>{
  let key
  const rows=structuredClone(files)
  const api=createApi({handlers:{call:async(n,v)=>{key=v.key;return null}}},{},{files:()=>rows})
  await api.insights(null,{cachedOnly:true})
  const before=key
  rows[0].isDeleted=true
  await api.insights(null,{cachedOnly:true})
  assert.notEqual(key,before)
})

test('洞察和回顾合并在途读取，清理后的迟到结果只释放令牌，失败允许重试',async()=>{
  const pending=Promise.withResolvers(),calls=[]
  let reads=0
  const api=createApi({handlers:{call:async(name,args)=>{
    calls.push([name,args])
    if(name==='cached'){
      if(++reads===1)return pending.promise
      if(reads===2)throw Error('缓存暂不可读')
      return null
    }
  }}},{},{files:()=>files})
  const read=()=>api.insights(null,{cachedOnly:true,files,key:'one'})
  const first=read()
  assert.equal(read(),first)
  assert.equal(reads,1)
  await api.clear()
  await assert.rejects(read(),/缓存暂不可读/)
  assert.equal(await read(),null)
  pending.resolve({token:'expired',bytes:512})
  await assert.rejects(first,{name:'AbortError'})
  assert.deepEqual(calls.at(-1),['release',{token:'expired'}])
  assert.equal(await read(),null)
  assert.equal(reads,3)
  api.cleanup()
  assert.equal(api.peekInsights(files),undefined)
})
test('实拍地球只响应正面的标记，旋转后可点选不同地点',async()=>{
  const {pickOnGlobe}=await import('../src/ui/globe.js')
  const p=[[0,0,2,'A',11],[0,180,1,'B',12],[30,0,1,'C',13]]
  assert.equal(pickOnGlobe(p,1.5*Math.PI,0,0,0,400),11)
  assert.equal(pickOnGlobe(p,Math.PI/2,0,0,0,400),12)
  assert.equal(pickOnGlobe(p,1.5*Math.PI,0,0,-78,400),13)
  assert.equal(pickOnGlobe(p,1.5*Math.PI,0,140,140,400),null)
})

test('按元数据筛选动画、全景与宽幅，排除视频、单帧 GIF',()=>{
  const source=[{fileName:'one.gif'},{fileName:'run.webp',animated:true},{fileName:'wide.mp4',fileType:'video',width:2400,height:900},{panorama:'confirmed'},{panorama:'wide'}].map((x,i)=>({fileType:'image',id:i,...x}))
  const match=kind=>filterFiles(source,{kind},new Map()).map(f=>f.id)
  assert.deepEqual(match('animated'),[1])
  assert.deepEqual(match('panorama'),[3])
  assert.deepEqual(match('wide'),[4])
})

test('保持筛选刷新后只补查新增、变更、恢复或上次失败的图片，移除旧的命中结果',async()=>{
  const {formatPlan}=await import('../src/ui/organize.js')
  assert.equal(typeof formatPlan,'function','刷新时需要按最新图库生成格式检查清单')
  const photo=id=>({id,fileType:'image',filePath:id+'.png',modifiedAt:'A',fileSize:100})
  const initial=[1,2,3,4,5,6,7].map(photo)
  const first=formatPlan(initial,new Map())
  const catalog=first.merge([
    {id:1,animated:true,pages:2},{id:2,panorama:'wide',pages:1},{id:3,panorama:'confirmed',pages:1},
    {id:4,animated:true,pages:2},{id:5,failed:true},{id:6,panorama:'wide',pages:1},{id:7,animated:true,pages:2}
  ])
  const updated=[
    {...photo(1),isFavorite:true},{...photo(2),fileSize:95},{...photo(3),modifiedAt:'B'},
    {...photo(4),filePath:'moved.gif'},photo(5),{...photo(6),isMissing:true},photo(8),
    {...photo(9),fileType:'video'},{...photo(10),isDeleted:true},{...photo(11),isCorrupted:true}
  ]
  const next=formatPlan(updated,catalog)
  assert.deepEqual(next.missing.map(f=>f.id),[2,3,4,5,8])
  assert.deepEqual(next.stamped.filter(f=>f.animated||f.panorama).map(f=>f.id),[1])
  assert.ok(next.stamped[0].isFavorite)
  const refreshed=next.merge([
    {id:8,animated:true,pages:2},{id:3,panorama:'wide',pages:1},{id:5,panorama:'confirmed',pages:1},
    {id:4,pages:1},{id:2,pages:1}
  ])
  const current=formatPlan(updated,refreshed)
  assert.equal(current.missing.length,0)
  for(const [kind,ids] of [['animated',[1,8]],['wide',[3]],['panorama',[5]]])
    assert.deepEqual(filterFiles(current.stamped,{kind},new Map()).map(f=>f.id),ids)
  const recovered=formatPlan([...updated.filter(f=>f.id!==6),photo(6),photo(7)],refreshed)
  assert.deepEqual(recovered.missing.map(f=>f.id),[6,7])
})

test('切换筛选时丢弃过期检查，最后一次补查等前一任务退出后再运行',async()=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers(),scans=[]
  const api=createApi({handlers:{call:async(method,payload)=>{
    if(method==='start'){
      const id=payload.payload.ids[0]
      scans.push(id)
      return {id}
    }
    if(method==='status'){
      if(payload.id===1){started.resolve();await gate.promise}
      return {state:'done',value:[{id:payload.id,pages:1}]}
    }
  }}},{},{progress(){}})
  const run=(id,controller)=>api.foreground((signal,progress)=>
    api.scanFiles('inspect',[{id}],'检查格式',{signal,progress}),controller.signal)
  const first=new AbortController(),second=new AbortController()
  const previous=run(1,first)
  await started.promise
  first.abort()
  const waiting=run(2,second)
  second.abort()
  const latest=run(3,new AbortController())
  gate.resolve()
  const outcomes=await Promise.allSettled([previous,waiting,latest])
  assert.deepEqual(outcomes.map(r=>r.reason?.name||r.value),['AbortError','AbortError',[{id:3,pages:1}]])
  assert.deepEqual(scans,[1,3])
})
