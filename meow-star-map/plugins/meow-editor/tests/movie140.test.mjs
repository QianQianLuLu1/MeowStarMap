import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {promisify} from 'node:util'
import sharp from 'sharp'
import {ffmpeg} from '../src/engine/video.mjs'
import {composeMovie} from '../src/engine/timeline.mjs'
import {createTimeline,overlayClip,basePose} from '../src/timeline.js'
import {newEffect} from '../src/effects.js'

const ff=async(...args)=>(await promisify(execFile)(ffmpeg,['-nostdin','-loglevel','error',...args],{windowsHide:true,encoding:'buffer',maxBuffer:12*1024**2})).stdout
const png=background=>sharp({create:{width:128,height:96,channels:4,background}}).png().toBuffer()
const stride=128*96*3
async function movie(t,options,readMusic){
  const dir=await mkdtemp(join(tmpdir(),'editor-v140-test-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const path=join(dir,'movie.mp4')
  const chunks=[]
  await composeMovie({width:128,height:96,fit:'contain',video:{audio:true},...options},AbortSignal.timeout(55000),
    b=>chunks.push(b),{readMusic,photo:f=>png(f.color),progress:e=>{if(process.env.MEOW_VERBOSE)console.log(e)}})
    .catch(e=>{if(e.cause)console.error(e.cause);throw e})
  await writeFile(path,Buffer.concat(chunks))
  const data=await ff('-i',path,'-map','0:v:0','-vsync','0','-f','rawvideo','-pix_fmt','rgb24','pipe:1')
  const at=(n,x,y)=>[...data.subarray(n*stride+(y*128+x)*3,n*stride+(y*128+x)*3+3)]
  return {at,path,data,frames:data.length/stride}
}
test('解码成片验证双叠加、关键帧、定时特效及水印，输出主轨长度不变',async t=>{
  const timeline=createTimeline([1])
  timeline.clips[0].duration=1000
  const a=overlayClip(1,200,600),b=overlayClip(2,400,600)
  a.keys=[{at:0,...basePose,scale:.3,x:.2},{at:1,...basePose,scale:.3,x:.8}]
  b.pose={...basePose,scale:.25,x:.5}
  timeline.overlays=[[a],[b]]
  const ink=await png('yellow')
  const options={timeline,sources:['red','lime','blue'].map(color=>({color})),ink,layers:[{start:0,end:100,bytes:ink.length}],
    effects:[{...newEffect('halo'),x:.5,y:.5,color:'#ffffff',strength:100,start:100,end:200}]}
  const {at,frames}=await movie(t,options)
  assert.equal(frames,30)
  assert.ok(at(0,64,48)[1]>200,'定时水印')
  assert.ok(at(4,64,48)[1]>180,'光晕')
  assert.ok(at(7,30,48)[1]>200,'绿色叠加轨前段')
  assert.ok(at(15,64,48)[2]>200,'蓝色叠加轨在上方')
  assert.ok(at(22,94,48)[1]>200,'关键帧移动到右侧')
  assert.ok(at(26,94,48)[0]>200,'叠加轨结束后还原')
})
test('有声视频 4 倍速与 0.25 倍速，音画总时长一致且慢放末段仍有原声',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'editor-rate-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=join(dir,'source.mp4')
  await ff('-f','lavfi','-i','color=blue:s=128x96:r=30,drawbox=x=0:y=0:w=128:h=96:color=red:t=128:enable=gte(t\\,1)','-f','lavfi','-i','sine=frequency=630','-t','2','-c:v','libx264','-c:a','aac',file)
  const sources=[{filePath:file,fileType:'video',duration:2000}]
  const timeline=createTimeline([1])
  timeline.clips=[{...timeline.clips[0],rate:4},{...timeline.clips[0],rate:.25,end:400}]
  const {frames,path,at}=await movie(t,{timeline,sources})
  assert.equal(frames,63)
  assert.ok(at(3,64,48)[2]>220)
  assert.ok(at(12,64,48)[0]>220)
  assert.ok(at(55,64,48)[2]>220)
  const pcm=await ff('-i',path,'-map','0:a:0','-ac','1','-ar','16000','-f','s16le','pipe:1')
  assert.ok(Math.abs(pcm.length/32000-2.1)<.09)
  assert.ok(pcm.subarray(43000,52500).some(x=>x!==0))
})
test('平推、擦除、缩放与滑入逐帧过渡，隐藏轨道只保留底色',async t=>{
  for(const transition of ['push','wipe','zoom','slide']){
    const timeline=createTimeline([1,2])
    timeline.clips=timeline.clips.map(c=>({...c,transition,duration:600,overlap:200}))
    const {frames,at}=await movie(t,{timeline,sources:[{color:'red'},{color:'blue'}]})
    assert.equal(frames,30)
    assert.ok(at(0,64,48)[0]>220)
    assert.ok(at(29,64,48)[2]>220)
    if(transition==='zoom'){
      const mid=at(15,64,48)
      assert.ok(mid[0]>95&&mid[2]>95)
    }else assert.ok(at(15,25,48)[transition==='wipe'?2:0]>220,transition)
  }
  const timeline=createTimeline([1])
  timeline.clips[0].duration=300
  timeline.tracks.main={hidden:true}
  const {at}=await movie(t,{timeline,sources:[{color:'red'}]})
  assert.ok(at(3,64,48).every(c=>c<8))
})
test('配乐首尾淡化，静音不读取配乐，取消后停止输出帧',async t=>{
  const audio=await ff('-f','lavfi','-i','sine=frequency=840','-t','2','-f','wav','pipe:1')
  audio.writeUInt32LE(audio.length-8,4)
  audio.writeUInt32LE(audio.length-audio.indexOf('data')-8,audio.indexOf('data')+4)
  const timeline=createTimeline([1])
  timeline.clips[0].duration=2000
  timeline.musicFadeIn=timeline.musicFadeOut=700
  timeline.track={key:'d'.repeat(64),extension:'wav',name:'测试.wav',size:audio.length}
  timeline.loop=false
  const sources=[{color:'red'}]
  const {path}=await movie(t,{timeline,sources},async()=>audio)
  const pcm=await ff('-i',path,'-map','0:a:0','-ac','1','-ar','16000','-f','s16le','pipe:1')
  function level(start){
    let sum=0
    for(let i=start;i<start+2400;i+=2)sum+=Math.abs(pcm.readInt16LE(i))
    return sum/1200
  }
  assert.ok(level(30000)>150)
  assert.ok(level(3000)<level(30000)*.35)
  assert.ok(level(59000)<level(30000)*.38)
  timeline.tracks.music={muted:true}
  const muted=await movie(t,{timeline,sources},async()=>assert.fail('不能读取静音配乐'))
  await assert.rejects(ff('-i',muted.path,'-map','0:a:0','-f','null','-'),/matches no streams/)
  const ac=new AbortController()
  await assert.rejects(composeMovie({timeline,sources,width:128,height:96,fit:'contain',video:{audio:true}},ac.signal,()=>{},
    {photo:()=>png('blue'),progress:({done})=>{if(done>1)ac.abort()}}),{name:'AbortError'})
})
