import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {execFile} from 'node:child_process'
import sharp from 'sharp'
import {animation,frameInfo} from '../src/engine/animation.mjs'
import {ffmpeg,transcode} from '../src/engine/video.mjs'

sharp.cache(false)
async function sample(t){
  const dir=await mkdtemp(join(tmpdir(),'工坊导出-'))
  const dest=n=>join(dir,n)
  t.after(async()=>{
    for(const n of ['in.gif','a.png','b.png','in.mp4','out.mp4'])await unlink(dest(n)).catch(e=>{if(e.code!=='ENOENT')throw e})
    await rmdir(dir)
  })
  return dest
}
const pixel=(bytes,page)=>sharp(bytes,{page}).extract({left:16,top:16,width:1,height:1}).ensureAlpha().raw().toBuffer()
for(const format of ['gif','webp']){
  test(format+' 实际编码保留相同帧、透明边缘、逐帧停留、顺序、循环及不同照片的编辑参数',async t=>{
    const path=await sample(t)
    for(const [name,bg] of [['a.png','#ff0000'],['b.png','#0000ff']]){
      await sharp({create:{width:128,height:64,channels:4,background:bg}}).png().toFile(path(name))
    }
    const sources=[{path:path('a.png'),params:{}},{path:path('b.png'),params:{exposure:-1}}]
    const frames=[{source:1,page:0,delay:90},{source:1,page:0,delay:140},{source:0,page:0,delay:280}]
    const calls=[]
    const result=await animation({sources,frames,options:{format,width:32,height:32,loop:3,quality:100,transparent:true}},p=>calls.push(p))
    const info=await frameInfo(result.buffer)
    assert.deepEqual([info.pages,info.width,info.height,info.loop,info.delay],[3,32,32,3,[90,140,280]])
    const blue=await pixel(result.buffer,0),red=await pixel(result.buffer,2)
    assert.ok(blue[2]>50&&blue[2]<220&&blue[0]<10,'blue exposure '+blue)
    assert.ok(red[0]>235&&red[2]<15)
    assert.equal((await sharp(result.buffer).ensureAlpha().raw().toBuffer())[3],0)
    assert.equal(calls.at(-1).done,3)
    assert.equal(calls.at(-1).total,3)
  })
}
test('从动图读取原时长，重排帧，改变倍速，GIF 帧时长按厘秒取整',async t=>{
  const path=await sample(t)
  const data=Buffer.alloc(48*48*3*3)
  for(let i=0;i<data.length;i+=3)data[i+Math.floor(i/(48*48*3))]=255
  await sharp(data,{raw:{width:48,height:144,pageHeight:48,channels:3}}).gif({delay:[100,210,310],loop:0}).toFile(path('in.gif'))
  const info=await frameInfo(path('in.gif'))
  assert.equal(info.loop,0)
  const frames=[2,0,1].map(page=>({source:0,page,delay:info.delay[page]}))
  const out=await animation({sources:[{path:path('in.gif')}],frames,options:{format:'gif',width:48,height:48,speed:2,loop:0}})
  assert.deepEqual((await frameInfo(out.buffer)).delay,[160,50,110])
  assert.ok((await pixel(out.buffer,0))[2]>240)
  assert.ok((await pixel(out.buffer,1))[0]>240)
})
test('拒绝越界帧、单张静图和超大动图',async()=>{
  const valid={source:0,page:0,delay:200}
  const run=(frames,width=100)=>animation({sources:[{}],frames,options:{format:'gif',width,height:width}})
  await assert.rejects(run([valid]),/至少|2 至/)
  await assert.rejects(run([valid,{...valid,source:2}]),/帧/)
  await assert.rejects(run(Array(200).fill(valid),2048),/尺寸|容量|像素/)
})
test('视频图层内嵌到 MP4，音轨可保留，静态水印贯穿末帧',async t=>{
  const path=await sample(t)
  const encode=(...args)=>promisify(execFile)(ffmpeg,['-nostdin','-loglevel','error',...args],{encoding:'buffer',windowsHide:true})
  await encode('-f','lavfi','-i','color=blue:s=128x96:r=12','-f','lavfi','-i','anullsrc','-t','1','-c:v','libx264','-c:a','aac',path('in.mp4'))
  const overlay=await sharp({create:{width:128,height:96,channels:4,background:'#00000000'}})
    .composite([{input:{create:{width:64,height:96,channels:3,background:'#ff0000'}},left:0,top:0}]).png().toBuffer()
  const chunks=[]
  await transcode({filePath:path('in.mp4')},{overlay,audio:true},new AbortController().signal,part=>chunks.push(part))
  await writeFile(path('out.mp4'),Buffer.concat(chunks))
  await encode('-i',path('out.mp4'),'-map','0:a:0','-f','null','-')
  const {stdout}=await encode('-i',path('out.mp4'),'-ss','0.8','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1')
  assert.ok(stdout[0]>230&&stdout[2]<10&&stdout[125*3+2]>230)
  await assert.rejects(transcode({filePath:path('in.mp4')},{overlay:Buffer.from('invalid')},new AbortController().signal,()=>{}),/图层/)
})
test('长动图可截取第 480 帧以后的片段，时长沿用原片',async t=>{
  const file=(await sample(t))('in.gif')
  const pages=500,delay=Array.from({length:pages},(_,i)=>100+(i%17)*10)
  const data=Buffer.alloc(4*4*3*pages)
  for(let i=0;i<pages;i++)data.fill(i%2*240,i*48,i*48+48)
  await sharp(data,{raw:{width:4,height:pages*4,pageHeight:4,channels:3}})
    .gif({delay,loop:2,keepDuplicateFrames:true}).toFile(file)
  const meta=await frameInfo(file)
  assert.equal(meta.pages,pages)
  assert.deepEqual(meta.delay.slice(497),delay.slice(497))
  const frames=[497,498,499].map(page=>({source:0,page,delay:meta.delay[page]}))
  const result=await animation({sources:[{path:file}],frames,options:{width:4,height:4,format:'webp',loop:meta.loop}})
  assert.deepEqual((await frameInfo(result.buffer)).delay,delay.slice(497))
})
