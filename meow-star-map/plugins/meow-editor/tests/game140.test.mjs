import test from 'node:test'
import assert from 'node:assert/strict'
import {createApi} from '../src/ui/api.js'
import {fieldCaption} from '../src/game.js'
import {buildCardData} from '../src/ui/studio/infocard.ts'

test('读取原片保留零值和灯光，过滤私人字段；部分解码、重试和缺失数据有明确提示',async()=>{
  const file={id:6,mediaSource:'game',fileType:'image'}
  let decoded={status:'partial',photo:{roleId:'private',place:'花园',weather:0,taken:{hour:0,minute:7},
    camera:{lightId:'DirectionLight_T',filterId:'Fresh_001',lightStrength:0,focalLength:31,raw:'private'}}}
  const api=createApi({handlers:{callOther:async()=>decoded},invoke:async()=>({exif:{make:'相机'}})},{},{})
  const info=await api.details(file)
  assert.match(info.message,/部分/)
  assert.doesNotMatch(JSON.stringify(info),/private/)
  assert.match(fieldCaption(info,['date','place','weather','filter','light']),/00:07.*花园.*天气 0.*清新-薄雾.*顶光.*0%/)
  const card=buildCardData(file,info.exif,info.photo,{camera:true})
  assert.match(card.camera,/清新-薄雾/)
  assert.doesNotMatch(card.camera,/NaN|undefined/)
  decoded={status:'invalid-input',code:'UID_NOT_FOUND',error:'private'}
  const retry=await api.details(file)
  assert.match(retry.message,/目录/)
  assert.doesNotMatch(JSON.stringify(retry),/private/)
  assert.equal(retry.photo,null)
  assert.equal(retry.exif.make,'相机')
  decoded={ok:true,photo:{roleId:5,camera:{internal:2}}}
  assert.equal((await api.details(file)).photo,null)
})
test('失败返回携带的旧载荷不参与填充，识别滤镜和灯光名称并保留未知编号',async()=>{
  const {aggregate}=await import('../src/engine/insights.mjs')
  const {decodedDetails}=await import('../src/game.js')
  assert.equal(decodedDetails({ok:false,photo:{place:'无效'}},true).photo,null)
  const rows=['Fresh_001','original_4'].map((filterId,i)=>({file:{id:i+1,fileType:'image',createdAt:'2026-05-01'},
    decoded:{worldId:0,location:{x:i,y:0},place:'测试花园',camera:{filterId,lightId:'DirectionLight_T'}}}))
  const report=await aggregate(rows)
  assert.deepEqual(report.lights,[['方向补光-顶光',2]])
  assert.deepEqual(new Set(report.filters.map(([k])=>k)),new Set(['清新-薄雾','original_4']))
  assert.equal(report.worlds[0].key,'0')
  assert.equal(report.places[0].ids.length,2)
})
