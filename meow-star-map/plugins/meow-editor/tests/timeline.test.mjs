import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import sharp from 'sharp'
import {composeMovie} from '../src/engine/timeline.mjs'
import {ffmpeg} from '../src/engine/video.mjs'
import {localMusic} from '../src/engine/music.mjs'
import {createTimeline,validateTimeline,layoutTimeline,remapTimeline,playLayers,splitClip,isVisibleAt} from '../src/timeline.js'

test('时间线按帧计算叠化，分割与替换后保留原件映射',()=>{
  const t=createTimeline([1,2,3],true)
  const layout=layoutTimeline(t,[{}, {fileType:'video',duration:2000},{}])
  assert.equal(layout.duration,7000)
  const layers=playLayers(layout,2750)
  assert.equal(layers.length,2)
  assert.equal(layers[1].opacity,.5)
  const [a,b]=splitClip(layout.rows[1],830)
  assert.equal(a.end,830)
  assert.equal(b.start,830)
  assert.equal(a.transition,'cut')
  assert.throws(()=>splitClip(layout.rows[1],1999))
  const m=remapTimeline({...t,clips:[a,b,t.clips[2]]},[1,2,3],[3,2,4])
  assert.deepEqual(m.clips.map(c=>c.source),[1,1,0,2])
  assert.ok(validateTimeline(m,[3,2,4]))
  const remaining=remapTimeline({...t,clips:[t.clips[0]]},[1,2,3],[2,3])
  assert.equal(remaining.clips[0].source,0)
  assert.ok(validateTimeline(remaining,[2,3]))
  assert.equal(remapTimeline(remaining,[2,3],[]).clips.length,0)
  assert.throws(()=>validateTimeline({...t,track:{key:'../'}},[1,2,3]))
  assert.equal(isVisibleAt({start:10,end:20},20),false)
  assert.equal(isVisibleAt({start:10,end:20},10),true)
})
const ff=async(...args)=>(await promisify(execFile)(ffmpeg,['-nostdin','-loglevel','error',...args],{windowsHide:true,encoding:'buffer',maxBuffer:8*1024**2})).stdout
const png=color=>sharp({create:{width:128,height:96,channels:3,background:color}}).png().toBuffer()
async function wav(){
  const data=await ff('-f','lavfi','-i','sine=frequency=740:duration=0.3','-c:a','pcm_s16le','-f','wav','pipe:1')
  // A pipe is non-seekable. Complete both WAV length fields as a file encoder would.
  const start=data.indexOf('data')+8
  data.writeUInt32LE(data.length-8,4)
  data.writeUInt32LE(data.length-start,start-4)
  return data
}

test('音频落盘按内容去重，清理保护当前与已保存项目',async()=>{
  const data=await wav(),calls={},disk=new Map()
  const load=localMusic({register:(k,fn)=>{calls[k]=fn},uploads:{take:()=>data},files:{
    stat:async p=>disk.has(p),writeBase64:async(p,b)=>disk.set(p,b),readBase64:async p=>disk.get(p),
    list:async()=>[...disk.keys()].filter(p=>p.endsWith('complete')).map(p=>({type:'directory',name:p.split('/')[1]})),
    remove:async d=>{for(const p of disk.keys())if(p.startsWith(d+'/'))disk.delete(p)}
  }})
  const track=await calls.musicSave({name:'测试.wav'})
  assert.equal((await calls.musicSave({name:'更名.wav'})).key,track.key)
  assert.equal(disk.size,2)
  assert.deepEqual(await load(track),data)
  assert.equal((await calls.musicClean({track})).count,0)
  const {gzipSync}=await import('node:zlib')
  disk.set('state/studio.gz',gzipSync(JSON.stringify({v:1,value:[{name:'项目',id:'1',timeline:{track}}]})).toString('base64'))
  assert.equal((await calls.musicClean({})).count,0)
  disk.delete('state/studio.gz')
  const {newProject}=await import('../src/studio.js')
  const project={...newProject('video',[1]),timeline:{...createTimeline([1]),track}}
  disk.set('state/recovery.gz',gzipSync(JSON.stringify({v:1,value:[{name:'',id:'2',time:1,stamp:'a',project}]})).toString('base64'))
  assert.equal((await calls.musicClean({})).count,0)
  disk.delete('state/recovery.gz')
  assert.equal((await calls.musicClean({})).count,1)
  await assert.rejects(load(track),/找不到/)
})

test('FFmpeg 混剪有声和无声视频、照片、叠化、定时图层和循环配乐，解码核对时间',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'editor-movie-test-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=join(dir,'test.mp4'),red=join(dir,'red.mp4'),blue=join(dir,'blue.mp4')
  await ff('-f','lavfi','-i','color=red:s=128x96:r=30','-f','lavfi','-i','sine=frequency=240','-t','2','-c:v','libx264','-c:a','aac',red)
  await ff('-f','lavfi','-i','color=blue:s=128x96:r=30','-t','1','-c:v','libx264',blue)
  const sources=[{fileType:'video',filePath:red,duration:2000},{fileType:'video',filePath:blue,duration:1000},{fileType:'image'}]
  const timeline=createTimeline([1,2,3],true)
  Object.assign(timeline.clips[0],{start:500,end:1500,overlap:400})
  Object.assign(timeline.clips[1],{transition:'black',overlap:200})
  timeline.clips[2].duration=1000
  const audio=await wav()
  timeline.track={key:'f'.repeat(64),extension:'wav',name:'tone.wav',size:audio.length}
  const ink=await png('yellow'),chunks=[]
  await composeMovie({timeline,sources,video:{audio:true},width:128,height:96,fit:'contain',layers:[{start:200,end:400,bytes:ink.length}],ink},
    AbortSignal.timeout(25000),chunk=>chunks.push(chunk),{photo:()=>png('lime'),readMusic:()=>audio})
  await writeFile(file,Buffer.concat(chunks))
  const frames=await ff('-i',file,'-map','0:v:0','-vsync','0','-f','rawvideo','-pix_fmt','rgb24','pipe:1')
  const stride=128*96*3
  assert.ok(Math.abs(frames.length/stride-78)<=1,'帧数 '+frames.length/stride)
  const at=n=>[...frames.subarray(n*stride,n*stride+3)]
  assert.ok(at(2)[0]>225&&at(2)[1]<20)
  assert.ok(at(9)[0]>225&&at(9)[1]>225)
  assert.ok(at(16)[1]<20)
  assert.ok(at(24)[0]>60&&at(24)[2]>60)
  assert.ok(at(35)[2]>220)
  assert.ok(at(65)[1]>210)
  const pcm=await ff('-i',file,'-map','0:a:0','-ac','1','-ar','16000','-f','s16le','pipe:1')
  assert.ok(pcm.length>2.5*32000&&pcm.subarray(2.1*32000,2.4*32000).some(x=>x!==0))
})
