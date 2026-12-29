import {test} from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {groupSimilar,groupIdentical} from '../src/groups.js'
import {imageSignature} from '../src/engine/discovery.mjs'

test('图片改变尺寸、质量和曝光后仍可找到，相似度分组排除不同内容和纯色误报',async()=>{
  const draw=x=>sharp(Buffer.from('<svg width="500" height="300"><rect width="500" height="300" fill="#8899bb"/><circle cx="'+x+'" cy="96" r="75" fill="#223"/><rect width="200" height="70" x="140" y="192" fill="#fb6"/></svg>'))
  const original=await draw(114).png().toBuffer()
  const second=await draw(114).resize(200).modulate({brightness:1.1}).jpeg({quality:68}).toBuffer()
  const third=await draw(373).png().toBuffer()
  const inputs=[original,second,third,await draw(114).flatten().linear(0,255).png().toBuffer(),await draw(114).linear(0,0).png().toBuffer()]
  const files=await Promise.all(inputs.map(async(p,i)=>({id:i+1,...await imageSignature(p)})))
  assert.match(files[0].hash,/^[0-9a-f]{16}$/)
  const pairs=groupSimilar(files,8)
  assert.deepEqual(pairs.map(row=>row.map(m=>m.id)),[[1,2]])
  assert.equal(pairs[0][0].distance,0)
  assert.ok(pairs[0][1].distance<=8)
  assert.deepEqual(groupIdentical([{id:1,digest:'aa'},{id:2,digest:'bb'},{id:3,digest:'aa'},{id:4,failed:true}]).map(row=>row.map(m=>m.id)),[[1,3]])
})
test('三档匹配只归入一个代表组，组内每项满足对应阈值',()=>{
  const rows=['0000000000000000','000000000000000f','00000000000000ff','0000000000000fff'].map((hash,i)=>({hash,id:i+1}))
  assert.deepEqual(groupSimilar(rows,4).map(g=>g.map(x=>x.id)),[[1,2],[3,4]])
  assert.deepEqual(groupSimilar(rows,8).map(g=>g.map(x=>x.id)),[[1,2,3]])
  assert.equal(groupSimilar(rows,12)[0].length,4)
})
