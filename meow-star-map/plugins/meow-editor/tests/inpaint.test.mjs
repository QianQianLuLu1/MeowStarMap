import {test} from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {processImage} from '../src/engine/image.mjs'
import {prepareRepairs} from '../src/engine/repair.mjs'

test('真实离线消除模型移除色块，选区外像素和透明度不变，二次调整复用修复结果',async()=>{
  const w=600,h=400
  const source=Buffer.alloc(w*h*4,120)
  for(let y=190;y<212;y++)for(let x=290;x<310;x++)source[(y*w+x)*4]=255
  const path=await sharp(source,{raw:{width:w,height:h,channels:4}}).png().toBuffer()
  const op={page:0,strokes:[{points:[.5,.5],size:14}]}
  const params={erasures:[op]}
  const repairs=await prepareRepairs(path,params)
  assert.equal(repairs.length,1)
  const {buffer}=await processImage({path,params,repairs,format:'png'})
  const out=await sharp(buffer).raw().toBuffer()
  const center=(200*w+300)*4
  assert.ok(out[center]<185)
  assert.equal(out[center+3],120)
  assert.deepEqual(out.subarray(0,150*w*4),source.subarray(0,150*w*4))
  const second=await processImage({path,params,repairs,preview:true,format:'png'})
  assert.deepEqual(await sharp(second.buffer).raw().toBuffer(),out)
  const moved=await processImage({path,params:{...params,rotate:90,crop:{x:.25,y:0,w:.5,h:1}},repairs,format:'png'})
  assert.ok((await sharp(moved.buffer).raw().toBuffer())[(150*400+200)*4]<185)
  await assert.rejects(prepareRepairs(path,{erasures:[{page:0,strokes:[]}]}),/涂抹/)
})
