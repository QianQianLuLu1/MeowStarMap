import test from 'node:test'
import assert from 'node:assert/strict'
import {decorations,gameTemplates,blends,tileBoxes,snapPoint} from '../src/art.js'
import {newProject,parseProject,addMark,asTemplate,readTemplate,applyTemplate} from '../src/studio.js'
import {captionData,gameGeometry} from '../src/ui/studio/gameCards.js'

test('12 款游戏版式都覆盖正确张数，换图按实际照片数量校验模板',()=>{
  const groups=new Map()
  for(const t of gameTemplates){
    groups.set(t.group,1+(groups.get(t.group)||0))
    const project=newProject('photo',Array.from({length:t.slots},(_,i)=>i+1))
    const preset=readTemplate(asTemplate({...project,card:t.id,gameText:{subtitle:'春日'}},t.name,true))
    const applied=applyTemplate(project,preset)
    assert.equal(applied.card,t.id)
    assert.equal(applied.gameText.subtitle,'春日')
    assert.throws(()=>applyTemplate(newProject('photo',[1,2,3,4]),preset),/需要/)
    for(const edge of [64,541,1280,2400,6144]){
      const {width,height,cells}=gameGeometry(t.id,edge)
      assert.equal(height,edge)
      assert.equal(cells.length,t.slots)
      for(const {x,y,w,h} of cells)assert.ok(x>=0&&y>=0&&w>0&&h>0&&x+w<=width+.01&&y+h<=height+.01)
      if(t.id==='gridClear')assert.equal(cells.reduce((n,c)=>n+c.w*c.h,0),width*height)
    }
  }
  assert.deepEqual([...groups.values()],[3,3,3,3])
})

test('自动文案只读所需信息，保留手填字段和主动清空的空字符串',()=>{
  const file={outfit:'纸鸢',createdAt:'2026-06-01T16:30:00'}
  const details={photo:{place:'城郊',uid:'secret'}}
  assert.deepEqual(captionData(file,details),{title:'纸鸢',place:'城郊',date:'2026.06.01 16:30',subtitle:''})
  assert.equal(captionData(file,details,{title:'自定义'}).title,'自定义')
  assert.equal(captionData(file,details,{place:''}).place,'')
  assert.equal(captionData({},{}).place,'')
})

test('装饰、锁定、混合与九宫格可往返，模板不保留图片编号，禁止未知资源',()=>{
  const p=addMark(newProject('photo',[6543]),'image',9876)
  for(const [i,item] of decorations.entries()){
    const row=addMark(p,item.kind)
    const mark=row.marks[1]
    Object.assign(mark,{asset:item.id,blend:blends[i%blends.length][0],locked:true})
    const template=readTemplate(asTemplate({...row,tileMode:'tiles'},'夜空',true))
    assert.deepEqual(template.marks[1],mark)
    assert.equal(template.marks[0].imageId,null)
    assert.equal(template.tileMode,'tiles')
    for(const bad of [{asset:'file:///C:/image.png'},{locked:'true'},{blend:'copy'},{asset:null}]){
      assert.throws(()=>parseProject({...row,marks:[{...mark,...bad}]}))
    }
  }
  assert.throws(()=>parseProject({...p,gameText:{title:'长'.repeat(65)}}))
  assert.throws(()=>parseProject({...p,gameText:{url:'https://example.com'}}))
  assert.throws(()=>parseProject({...p,tileMode:'bad'}))
  assert.throws(()=>parseProject({...newProject('video',[4]),card:'lookBook'}))
  const {gameText,tileMode,output,timeline,...old}=p
  const imported=parseProject({...old,v:1})
  assert.equal(imported.tileMode,'whole')
  assert.deepEqual(imported.marks,p.marks)
})

test('九宫格按行切出九个无缝同尺寸方块，奇数边长居中，过窄图有提示',()=>{
  const boxes=tileBoxes(1001,719)
  assert.equal(boxes.length,9)
  assert.deepEqual(boxes[0],{x:142,y:1,size:239})
  assert.deepEqual(boxes[1],{x:381,y:1,size:239})
  assert.deepEqual(boxes[3],{x:142,y:240,size:239})
  assert.deepEqual(boxes[8],{x:620,y:479,size:239})
  assert.equal(tileBoxes(6144,6144)[8].size,2048)
  assert.throws(()=>tileBoxes(2,640),/过窄/)
})

test('中心和其他图层可吸附，离开辅助线保持自由移动，坐标不越界',()=>{
  assert.deepEqual(snapPoint({x:254,y:102},500,400,[{x:.8,y:.25}]),{x:250,y:100,vertical:250,horizontal:100})
  assert.deepEqual(snapPoint({x:260,y:187},500,400),{x:260,y:187,vertical:null,horizontal:null})
  assert.equal(snapPoint({x:-5,y:404},500,400).x,0)
})
