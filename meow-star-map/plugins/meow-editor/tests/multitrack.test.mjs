import test from 'node:test'
import assert from 'node:assert/strict'
import {createTimeline,layoutTimeline,playLayers,splitClip,validateTimeline,remapTimeline,
  placeOverlay,putKey,overlayClip,trackState,clipCount,poseAt,basePose,musicGain} from '../src/timeline.js'
import {parseProject,newProject,asTemplate,changeSources,replaceSource,addOverlaySource} from '../src/studio.js'

const sources=[{fileType:'video',duration:4050},{fileType:'image'},{fileType:'video',duration:1900}]
test('变速后按源时间分割，关键帧在切点连续，叠加轨按独立时间与静音开关播放',()=>{
  const t=createTimeline([11,12,13])
  const first=t.clips[0]
  t.clips=[{...first,start:50,rate:2,keys:[{at:0,...basePose},{at:1,...basePose,x:.8,scale:2}]}]
  t.overlays=[[overlayClip(1,500,1400)],[overlayClip(2,800,1200)]]
  t.tracks={a:{muted:true,hidden:true,locked:false},b:{muted:true,hidden:false,locked:true}}
  const layout=layoutTimeline(t,sources)
  assert.equal(layout.frames,60)
  assert.equal(layout.duration,2000)
  const layers=playLayers(layout,1000)
  assert.equal(layers[0].position,2.05)
  assert.equal(layers[0].pose.scale,1.5)
  assert.equal(layers[1].opacity,0)
  assert.equal(layers[2].position,.2)
  assert.equal(layers[2].gain,0)
  assert.equal(trackState(t,'b').locked,true)
  assert.equal(playLayers(layout,499).length,1)
  const [left,right]=splitClip(layout.rows[0],1000)
  assert.equal(right.start,2050)
  assert.equal(left.end,2050)
  assert.deepEqual(poseAt(left,1),poseAt(right,0))
  assert.equal(poseAt(left,1).scale,1.5)
  assert.equal(clipCount(t),3)
  const next=remapTimeline(t,[11,12,13],[13,11])
  assert.equal(next.overlays[0].length,0)
  assert.equal(next.overlays[1][0].source,0)
  const project={...newProject('video',[11,12,13]),timeline:t}
  assert.deepEqual(parseProject(project).timeline,t)
  assert.equal(asTemplate(project,'视频',true).timeline,null)
})
test('旧时间线仍可加载，多轨片段合计不超过 72，同轨不能重叠，变速和关键帧校验严格',()=>{
  const t=createTimeline([1])
  const {overlays,cues,tracks,subtitleStyle,musicFadeIn,musicFadeOut,...legacy}=t
  assert.ok(validateTimeline(legacy,[1]))
  const c=overlayClip(0,0,1000)
  assert.throws(()=>layoutTimeline({...t,overlays:[[c,c],[]]},[{}]),/重叠/)
  assert.throws(()=>validateTimeline({...t,overlays:[Array(72).fill(c),[]]},[1]))
  for(const change of [{rate:.1},{rate:4.1},{keys:[{at:1,...basePose,x:6}]}]){
    assert.throws(()=>validateTimeline({...t,clips:[{...t.clips[0],...change}]},[1]))
  }
  const fades={...t,musicFadeIn:1000,musicFadeOut:2000,musicVolume:80}
  assert.equal(musicGain(fades,500,5000),.4)
  assert.equal(musicGain(fades,4000,5000),.4)
})
test('添加叠加片段寻找可用时段，保留轨道，锁定的素材不可被移除或替换',()=>{
  const t=createTimeline([1,2,3])
  t.overlays=[[overlayClip(1,0,1000),overlayClip(2,1600,600)],[]]
  t.tracks={a:{locked:true}}
  const layout=layoutTimeline(t,sources)
  const added=placeOverlay(layout,'a',0,900,sources[0])
  assert.equal(added.at,1000)
  assert.equal(added.end,600)
  assert.equal(placeOverlay(layout,'b',2,0,sources[2]).end,1900)
  const project={...newProject('video',[1,2,3]),timeline:t}
  assert.throws(()=>changeSources(project,[1,3]),/锁定/)
  assert.throws(()=>replaceSource(project,2,4),/锁定/)
  assert.equal(changeSources(project,[2,1,3]).timeline.overlays[0][0].source,0)
  t.tracks={main:{locked:true}}
  assert.throws(()=>changeSources(project,[1,2,3,4]),/锁定/)
})
test('插入关键帧会读取插值，覆盖同一位置并保持有序',()=>{
  const c={keys:[{at:0,...basePose},{at:1,...basePose,x:.8}]}
  const first=putKey(c,.5,{scale:2})
  assert.equal(first[1].x,.65)
  assert.deepEqual(putKey({...c,keys:first},.5,{opacity:0})[1],{...first[1],opacity:0})
  assert.equal(putKey({...c,keys:first},.5,{}).length,3)
})
test('锁定主轨后，可以从图库直接加叠加素材，主轨不追加副本',()=>{
  const project=newProject('video',[123])
  project.timeline=createTimeline(project.ids)
  project.timeline.tracks.main={locked:true}
  const p=addOverlaySource(project,'b',512,overlayClip(0,300,800))
  assert.deepEqual(p.ids,[123,512])
  assert.deepEqual(p.timeline.clips,project.timeline.clips)
  assert.equal(p.timeline.overlays[1][0].source,1)
  assert.equal(p.adjustments.length,2)
  const reused=addOverlaySource(p,'a',512,overlayClip(0,50,400))
  assert.deepEqual(reused.ids,p.ids)
  reused.timeline.tracks.a={locked:true}
  assert.throws(()=>addOverlaySource(reused,'a',700,overlayClip(0,1200,800)),/锁定/)
})
