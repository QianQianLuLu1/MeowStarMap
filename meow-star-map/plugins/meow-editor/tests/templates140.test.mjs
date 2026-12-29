import assert from 'node:assert/strict'
import test from 'node:test'
import {newProject,asTemplate,addMark,parseProject} from '../src/studio.js'
import {createTimeline} from '../src/timeline.js'
import {makeStyle,startingRecipe} from '../src/recipe.js'
import {newEffect} from '../src/effects.js'
import {styleOf,readItem,portable,applyToProject,applyToPhoto,parseLibraryStyle} from '../src/templates.js'

test('模板中心兼容旧预设、信息卡和工坊，不分享素材、水印编号或收藏标记',()=>{
  const recipe=startingRecipe({fileName:'1.png'})
  for(const kind of ['tone','frame']){
    const old=makeStyle(kind,'旧样式',recipe)
    const entry=readItem(old)
    assert.deepEqual(portable({...entry,favorite:true}),old)
    assert.equal(applyToPhoto(recipe,entry).format,'png')
  }
  const p=addMark(newProject('photo',[8162]),'image',8960)
  const fav={...asTemplate(p,'图层'),favorite:true}
  assert.ok(parseProject(fav).favorite)
  const share=portable(fav)
  assert.equal(share.marks[0].imageId,null)
  assert.deepEqual(share.ids,[])
  assert.ok(!share.favorite)
  assert.ok(!applyToProject(p,readItem(share)).favorite)
  assert.throws(()=>readItem(fav))
  assert.throws(()=>readItem(p))
})
test('视频主题和字幕样式只带调整参数，应用时保留配乐、文字、轨道和时间',()=>{
  const p=newProject('video',[7788])
  p.timeline={...createTimeline(p.ids,true),title:'不应导出的标题',cues:[{start:0,end:888,text:'不应导出的文字'}]}
  p.videoStyle='news'
  p.timeline.subtitleStyle.y=60
  const target=newProject('video',[1,2])
  target.timeline={...createTimeline(target.ids),title:'已有标题',cues:[{start:0,end:400,text:'已有文字'}]}
  for(const kind of ['theme','subtitles']){
    const entry=readItem(styleOf(kind,'个人样式',p))
    assert.doesNotMatch(JSON.stringify(portable(entry)),/不应导出|7788|track|clips/)
    const out=applyToProject(target,entry)
    assert.equal(out.timeline.title,'已有标题')
    assert.deepEqual(out.timeline.cues,target.timeline.cues)
    assert.equal(out.timeline.subtitleStyle.y,kind==='subtitles'?60:88)
    assert.equal(out.videoStyle,kind==='theme'?'news':'plain')
    assert.ok(parseProject(out))
    assert.throws(()=>applyToProject(newProject('photo'),entry))
    assert.throws(()=>parseLibraryStyle({...entry,params:{...entry.params,url:'file:///test'}}))
  }
})
test('可跨媒体应用特效，静态图取消时段，动图和视频保留时段，拒绝无效文件',()=>{
  const p=newProject('video',[12])
  p.effects=[{...newEffect('snow'),start:1200,end:3600}]
  const entry=readItem(styleOf('effects','雪天',p))
  const photo=applyToPhoto(startingRecipe({fileName:'1.png'}),entry)
  assert.equal(photo.params.effects[0].start,0)
  assert.equal(photo.params.effects[0].end,null)
  assert.equal(applyToProject(newProject('animation'),entry).effects[0].start,1200)
  assert.equal(applyToProject(newProject('photo'),entry).effects[0].start,0)
  assert.equal(entry.params.effects[0].start,1200)
  assert.throws(()=>readItem({...entry,params:{effects:[{type:'fake'}]}}))
  assert.throws(()=>readItem({...entry,privatePath:'C:/x'}))
  assert.throws(()=>readItem({...entry,v:3}))
  assert.throws(()=>readItem(null))
})
