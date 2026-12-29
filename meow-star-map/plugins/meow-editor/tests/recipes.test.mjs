import {test} from 'node:test'
import assert from 'node:assert/strict'
import {startingRecipe, syncRecipe, makeStyle, applyStyle, parseStyle} from '../src/recipe.js'

import {prepareSync,writeBatch} from '../src/ui/batch.js'
import {stepHistory} from '../src/ui/state.js'
import {fieldCaption} from '../src/game.js'

const image={fileName:'花园.png'}
test('同步调色和水印只替换所选参数，不影响目标取景、草稿、选帧或输出格式',()=>{
  const a=startingRecipe(image), b=startingRecipe({fileName:'桥.jpg'})
  const from={...a,params:{...a.params,exposure:1.5,watermark:'蓝调',page:2,subject:[{x:.5,y:0}]}}
  const to={...b,params:{...b.params,hsl:{red:[0,10,20]},crop:{x:0,y:0,w:.5,h:.8},page:3,erasures:[{page:3}]}}
  const out=syncRecipe(from,to,['tone','watermark'])
  assert.equal(out.params.watermark,'蓝调')
  assert.equal(out.params.exposure,1.5)
  assert.equal(to.params.exposure,0)
  assert.deepEqual(out.params.crop,to.params.crop)
  assert.equal(out.format,'jpeg')
  assert.equal(out.params.page,3)
  assert.deepEqual(out.params.erasures,to.params.erasures)
  assert.deepEqual(out.params.hsl,to.params.hsl)
  assert.deepEqual(out.params.subject,[])
})
test('预设导入、强度和边框模板不携带来源照片信息',()=>{
  const a=startingRecipe(image)
  const from={...a,params:{...a.params,exposure:2,watermark:'签名',frame:'card',caption:'原图地点',page:5}}
  const item=makeStyle('tone','暖色',from)
  const round=parseStyle(JSON.parse(JSON.stringify(item)),'tone')
  assert.equal(applyStyle(a,round,50).params.exposure,1)
  assert.equal(applyStyle(a,round,0).params.exposure,0)
  assert.equal(applyStyle(a,round,100).params.watermark,'')
  const border=makeStyle('frame','旅行',from)
  assert.ok(!JSON.stringify(border).includes('原图地点'))
  assert.equal(applyStyle(a,border,100,'海边').params.caption,'海边')
  assert.throws(()=>parseStyle({...item,v:888},'tone'))
  assert.throws(()=>parseStyle({...item,params:{hsl:{red:['bad']}}},'tone'))
})
test('选择批量参数只生成导出副本，显式写入可逐项撤销，遇到错误或取消不会改写剩余项目',async()=>{
  const files=[1,2,3,4].map(id=>({...image,id,fileName:id+'.png'}))
  const original=startingRecipe(image)
  const from={...original,params:{...original.params,exposure:.7,page:1,local:[{page:1}],erasures:[{page:1}]}}
  const stored=new Map(),controller=new AbortController()
  const api={state:{flushAll:async()=>{},readDraft:async id=>({signature:String(id),value:stored.get(id),changed:id===2}),
    saveDraft:async(id,sig,value)=>{assert.equal(sig,String(id));stored.set(id,value);if(id===3)controller.abort()}},
    foreground:fn=>fn(controller.signal,()=>{})}
  const {recipe}=await prepareSync(api,files[0],from,['tone'])
  assert.equal(recipe.params.exposure,.7)
  assert.equal(recipe.params.erasures,undefined)
  assert.equal(stored.size,0)
  const outcome=await writeBatch(api,files,from,['tone'])
  assert.deepEqual(outcome.saved,[1,3])
  assert.equal(outcome.failures.length,2)
  assert.match(outcome.failures[0],/2.png.*变化/)
  assert.match(outcome.failures[1],/停止/)
  for(const entry of stored.values())assert.deepEqual(stepHistory(entry,false).now,original)
  assert.equal(stored.size,2)
})
test('新信息卡默认选项与预设、批量自动填写一致',()=>{
  const recipe=startingRecipe(image)
  const template=makeStyle('frame','信息卡',{...recipe,params:{...recipe.params,frame:'card'}})
  const meta={photo:{weather:0,place:'花园'},exif:{model:'X100',takenAt:'2026-06-15'}}
  assert.deepEqual(template.params.captionFields,['date','place','camera','device','weather'])
  assert.equal(fieldCaption(meta),fieldCaption(meta,template.params.captionFields))
  assert.match(fieldCaption(meta),/花园.*X100.*天气 0/)
})
test('边框模板和批量同步保留已填写的信息卡，只补全空白标题',async()=>{
  const a=startingRecipe(image)
  const from={...a,params:{...a.params,frame:'card',captionFields:['place']}}
  const existing={...a,params:{...a.params,caption:'手动标题'}}
  const border=makeStyle('frame','卡片',from)
  assert.equal(applyStyle(existing,border,100,'新地点').params.caption,'手动标题')
  const api={state:{readDraft:async id=>({value:{now:id===1?existing:a}})},details:async()=>({photo:{place:'新地点'}})}
  assert.equal((await prepareSync(api,{id:1},from,['frame'])).recipe.params.caption,'手动标题')
  assert.equal((await prepareSync(api,{id:2},from,['frame'])).recipe.params.caption,'新地点')
})
