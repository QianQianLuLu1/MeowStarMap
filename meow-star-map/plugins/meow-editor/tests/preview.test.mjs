import test from 'node:test'
import assert from 'node:assert/strict'
import {createApi} from '../src/ui/api.js'
import {previewRequest,toneSource} from '../src/preview.js'

// Host boundary: hold the first completed job's reply while the slider continues.
test('连续参数覆盖只保留最后一次请求，已运行的同图预览自然完成，旧结果不再取色',async()=>{
  const held=Promise.withResolvers(),entered=Promise.withResolvers()
  const requests=[],cancelled=[],released=[]
  const api=createApi({handlers:{async call(name,p){
    if(name==='start'){
      requests.push(p.payload.params.exposure)
      return {id:requests.length}
    }
    if(name==='cancel'){cancelled.push(p.id);return true}
    if(name==='release'){released.push(p.token);return true}
    if(name==='status'){
      if(p.id===1){entered.resolve();await held.promise}
      return {state:'done',value:{url:'image-'+p.id,token:p.id}}
    }
    throw Error(name)
  }}},{},{})
  const change=exposure=>api.preview({id:4,params:{exposure}}).catch(error=>error.name)
  const first=change(0)
  await entered.promise
  const rest=Array.from({length:12},(_,i)=>change((i+1)/10))
  held.resolve()
  const all=await Promise.all([first,...rest])
  assert.deepEqual(all.slice(0,-1),Array(12).fill('AbortError'))
  assert.deepEqual(all.at(-1),{url:'image-2',token:2})
  assert.deepEqual(requests,[0,1.2])
  assert.deepEqual(cancelled,[])
  assert.deepEqual(released,[1])
  api.cleanup()
})

test('选区变更不重算底图，裁切和原图对比使用指定页，保护区与装饰图不做整图滤镜',()=>{
  const shape=[{x:0,y:0},{x:.4,y:0},{x:.5,y:.8}]
  const recipe={format:'jpeg',quality:92,params:{page:3,exposure:1,crop:{x:.1,y:.1,w:.75,h:.5}}}
  const edited={...recipe,params:{...recipe.params,subject:shape,protect:shape,cutout:true,matte:{data:'a'},outline:7,watermark:'Meow',caption:'Photo',frame:'solid',breakout:true}}
  for(const tool of ['subject','protect','faces']){
    assert.deepEqual(previewRequest(6,edited,tool),previewRequest(6,recipe,tool))
  }
  assert.deepEqual(previewRequest(6,edited,'original'),{id:6,format:'png',params:{page:3}})
  assert.deepEqual(previewRequest(6,edited,'crop'),{id:6,format:'webp',quality:95,params:{page:3}})
  assert.equal(toneSource(edited),null)
  for(const extra of [{protect:shape},{watermark:'a'},{match:12},{frame:'card'},{subject:shape,cutout:true}]){
    assert.equal(toneSource({...recipe,params:{...recipe.params,...extra}}),null)
  }
  const key=changes=>toneSource({...recipe,params:{...recipe.params,...changes}})
  assert.equal(key({exposure:2,preset:'film'}),key({}))
  for(const delta of [{rotate:90},{flipX:true},{page:2},{crop:null}])assert.notEqual(key(delta),key({}))
})

test('切换文件时取消旧计算，迟到回复不会干扰新文件，快速结果不能用于取色',async()=>{
  const waiting=Promise.withResolvers(),old=Promise.withResolvers(),stops=[],releases=[]
  const api=createApi({handlers:{async call(name,args){
    if(name==='start'){
      if(args.type==='sample')throw Error('无效令牌 '+args.payload.token)
      return {id:args.payload.id}
    }
    if(name==='status'){
      if(args.id===1){waiting.resolve();await old.promise}
      return {state:'done',value:{url:'u'+args.id,token:args.id}}
    }
    if(name==='cancel')stops.push(args.id)
    if(name==='release')releases.push(args.token)
  }}},{},{})
  const first=api.preview({id:1}).catch(e=>e.name)
  await waiting.promise
  const fast=await api.preview({id:2,phase:'fast'})
  assert.equal(await first,'AbortError')
  assert.equal(fast.url,'u2')
  old.resolve()
  await assert.rejects(api.sample({url:fast.url,x:.2,y:.7}),/无效令牌 undefined/)
  assert.deepEqual(stops,[1])
  assert.deepEqual(releases,[1])
  api.cleanup()
})

test('蒙版连点可沿用相同取景，换帧、取景、方向、文件和带边框的前一帧不可复用',async()=>{
  const {maskGeometry,previewRequest}=await import('../src/preview.js')
  const params={frame:'card',page:3,crop:{x:.1,y:.1,w:.8,h:.8},local:[{type:'polygon',points:[.1,.3]}]}
  const request=changes=>previewRequest(5,{params:{...params,...changes}},'local')
  const view=maskGeometry(request({}))
  assert.ok(view)
  assert.equal(maskGeometry(request({local:[{points:[.1,.3,.5,.7]}],exposure:1})),view)
  for(const patch of [{crop:undefined},{page:0},{flipX:true},{flipY:true},{rotate:90},{maxEdge:420}]){
    assert.notEqual(maskGeometry(request(patch)),view)
  }
  assert.notEqual(maskGeometry({...request({}),id:8}),view)
  assert.equal(maskGeometry({params}),null)
  assert.equal(maskGeometry(previewRequest(5,{params},'original')),null)
})
