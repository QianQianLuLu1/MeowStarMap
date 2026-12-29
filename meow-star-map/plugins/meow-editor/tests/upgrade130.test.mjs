import {test} from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {processImage} from '../src/engine/image.mjs'
import {families,looks,bloomStrength} from '../src/looks.js'
import {validOutput,shareSizes,targetSize} from '../src/output.js'
import {toneSource,previewRequest} from '../src/preview.js'
import {syncRecipe,startingRecipe,makeStyle} from '../src/recipe.js'
import {photoEdge,tileBoxes} from '../src/art.js'
import {gameGeometry} from '../src/ui/studio/gameCards.js'
import {newProject,replaceSource,parseProject,asTemplate,applyTemplate,changeSources} from '../src/studio.js'
import {createTimeline} from '../src/timeline.js'
import {defaultPrefs,validPrefs,orderedTools} from '../src/preferences.js'

const w=200,h=100
const scene=Buffer.alloc(w*h*4)
for(let i=0;i<w*h;i++){
  const x=i%w
  scene.fill(x>80&&x<120?255:40,i*4,i*4+3)
  scene[i*4+3]=x<10?121:255
}
const path=await sharp(scene,{raw:{width:w,height:h,channels:4}}).png().toBuffer()
async function pixels(params,preview=false,format='png'){
  const result=await processImage({path,params,format,preview})
  return sharp(result.buffer).ensureAlpha().raw().toBuffer()
}
test('四组 16 款滤镜有独立成图，个人预设和批量同步保持强度，零强度完全还原',async()=>{
  assert.equal(families.length,4)
  const original=startingRecipe({fileName:'game.png'})
  const results=new Set()
  for(const [preset] of looks){
    const params={...original.params,preset,presetStrength:85}
    const recipe={...original,params}
    assert.equal(makeStyle('tone','滤镜',recipe).params.preset,preset)
    assert.equal(syncRecipe(recipe,original,['filter']).params.presetStrength,85)
    assert.deepEqual(await pixels({...params,presetStrength:0}),scene)
    const full=await pixels(params)
    assert.deepEqual(full,await pixels(params,true))
    assert.equal(full[3],121)
    results.add(full.toString('base64'))
    if(bloomStrength(params)){
      assert.equal(toneSource({params}),null)
      assert.ok(full[80*4]>full[20*4],'高光附近应该产生扩散')
    }
  }
  assert.equal(results.size,16)
})
test('六个分享规格与自定义规格共用输出规则，保留选区坐标和透明度',async()=>{
  for(const [id,,width,height] of shareSizes){
    const output={id,width,height,fit:'contain'}
    assert.equal(validOutput(output,true),true)
    assert.deepEqual(targetSize(output),[width,height])
    assert.ok(Math.max(...targetSize(output,1600))<=1600)
  }
  const output={id:'custom',width:120,height:120,fit:'contain'}
  const params={output,frame:'solid',frameWidth:4}
  const from={params,format:'png'}
  assert.deepEqual(syncRecipe(from,{params:{}},['output']).params.output,output)
  assert.equal(previewRequest(1,from,'local').params.output,null)
  assert.equal(toneSource(from),null)
  const a=await pixels(params)
  assert.equal(a.length,120*120*4)
  assert.equal(a[3],0)
  assert.deepEqual(a,await pixels(params,true))
  assert.equal((await pixels(params,false,'jpeg'))[3],255)
  assert.equal((await pixels({output:{...output,fit:'cover'}}))[3],255)
  assert.equal(validOutput({...output,width:7000}),false)
  assert.equal(validOutput({...output,width:121},true),false)
  assert.equal(validOutput({...output,fit:'stretch'}),false)
})
test('工作台设置校验排序、固定和冲突，不允许未知操作或保留快捷键',()=>{
  const v={...defaultPrefs,pinned:['filters'],keys:{...defaultPrefs.keys,filters:'Alt+1'}}
  assert.ok(validPrefs(v))
  assert.equal(orderedTools(v)[0],'filters')
  assert.equal(validPrefs({...v,order:[]}),false)
  assert.equal(validPrefs({...v,side:'float'}),false)
  for(const key of ['B','Control+R','Control+Shift+Z','ArrowDown',''])assert.ok(!validPrefs({...v,keys:{...v.keys,filters:key}}))
})
test('旧项目无损迁移，混剪换机按来源索引重连且可移植模板不包含时间线与配乐',()=>{
  const {output:_output,gameText:_game,tileMode:_tiles,timeline:_timeline,...legacy}=newProject('photo',[14])
  const p=parseProject({...legacy,v:1})
  assert.deepEqual(p.ids,[14])
  assert.equal(p.v,2)
  assert.equal(p.tileMode,'whole')
  const movie=newProject('video',[14,2,3])
  movie.timeline=createTimeline(movie.ids,true)
  movie.timeline.track={key:'a'.repeat(64),name:'music.wav',size:20,extension:'wav'}
  movie.timeline.clips.push({...movie.timeline.clips[0]})
  const r=changeSources(movie,[3,2,14])
  assert.deepEqual(parseProject(r).timeline.clips.map(c=>c.source),[2,1,0,2])
  const swapped=replaceSource(r,2,38)
  assert.deepEqual(swapped.ids,[3,2,38])
  assert.deepEqual(swapped.timeline.clips.map(c=>c.source),[2,1,0,2])
  const oldTemplate={...legacy,v:1,ids:[],adjustments:[],template:true}
  assert.equal(applyTemplate(p,oldTemplate).v,2)
  const template=asTemplate(r,'演示',true)
  assert.equal(template.timeline,null)
  assert.equal(JSON.stringify(template).includes('music.wav'),false)
  assert.deepEqual(applyTemplate(r,template).timeline,r.timeline)
  assert.throws(()=>parseProject({...r,output:{id:'custom',width:1,height:900,fit:'contain'}}))
})
test('九宫格的预览与拆图对齐网格，避免末列和末行混入邻格像素',()=>{
  const p={card:'gridClear',edge:4096,tileMode:'tiles'}
  for(const limit of [1280,Infinity]){
    const edge=photoEdge(p,limit)
    const boxes=tileBoxes(edge,edge)
    const {cells}=gameGeometry(p.card,edge)
    for(const [i,c] of cells.entries()){
      assert.deepEqual({x:c.x,y:c.y,size:c.w},boxes[i])
      assert.equal(c.h,boxes[i].size)
    }
  }
})
