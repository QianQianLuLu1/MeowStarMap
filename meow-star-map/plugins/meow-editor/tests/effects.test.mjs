import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {processImage} from '../src/engine/image.mjs'
import {animation} from '../src/engine/animation.mjs'
import {newProject,parseProject} from '../src/studio.js'
import {toneSource} from '../src/preview.js'
import {effectTypes,newEffect} from '../src/effects.js'

const raw={width:128,height:96,channels:4}
const rgba=Buffer.alloc(128*96*4)
for(let i=0;i<128*96;i++){
  const v=i%7>3?178:53
  rgba.set([v,v-15,v+10,i%128<8?85:255],i*4)
}
const path=await sharp(rgba,{raw}).png().toBuffer()
const render=async(effects,preview=false)=>sharp((await processImage({path,preview,params:{effects},format:'png'})).buffer).raw().toBuffer()
test('每款特效可单独开关，导出与预览一致，透明度不变，工坊拒绝无效参数',async()=>{
  assert.equal(Object.keys(effectTypes).length,11)
  const project=newProject('photo',[1])
  for(const key of Object.keys(effectTypes)){
    const fx=newEffect(key)
    const a=await render([fx])
    assert.notDeepEqual(a,rgba,key)
    assert.deepEqual(a,await render([fx],true),key)
    assert.deepEqual(await render([{...fx,strength:0}]),rgba)
    assert.equal(a[3],85)
    assert.equal(toneSource({params:{effects:[fx]}}),null)
    assert.ok(parseProject({...project,effects:[fx]}))
    assert.throws(()=>parseProject({...project,effects:[{...fx,x:-4}]}))
  }
})
test('同一原帧上的飘雪随时间运动，重复导出一致，定时范围以编码时长为准',async()=>{
  const options={width:128,height:96,quality:100,speed:1,format:'webp',effects:[{...newEffect('snow'),start:100,end:300}]}
  const run=()=>animation({sources:[{path}],frames:Array.from({length:4},()=>({source:0,page:0,delay:100})),options})
  const out=await run()
  assert.deepEqual(out.buffer,(await run()).buffer)
  const data=await sharp(out.buffer,{animated:true}).ensureAlpha().raw().toBuffer()
  const frame=i=>data.subarray(i*rgba.length,(i+1)*rgba.length)
  assert.deepEqual(frame(0),frame(3))
  assert.notDeepEqual(frame(1),frame(0))
  assert.notDeepEqual(frame(1),frame(2))
})
