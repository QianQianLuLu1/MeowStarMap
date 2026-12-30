import test from 'node:test'
import assert from 'node:assert/strict'
import {newProject,changeSources,addMark,asTemplate,readTemplate,applyTemplate,sequenceFrames,parseProject} from '../src/studio.js'
import {layoutOptions,geometry} from '../src/ui/studio/geometry.js'

test('拼图各类版式完整覆盖输入，调整、替换、移除与换序按格保留',()=>{
  for(const n of [1,2,3,4,5,6,7,8,9,12,36]){
    const sizes=Array.from({length:n},(_,i)=>({width:i%2?1200:720,height:i%3?800:1280}))
    for(const [layoutId] of layoutOptions(n)){
      const p=newProject('photo',sizes.map((_,i)=>i+1))
      const {width,height,cells}=geometry(sizes,{...p,layoutId},2200)
      assert.equal(cells.length,n,layoutId)
      assert.equal(Math.max(width,height),2200)
      for(const c of cells)assert.ok(c.w>=1&&c.h>=1&&c.x>=0&&c.y>=0&&c.x+c.w<=width+.5&&c.y+c.h<=height+.5,layoutId+JSON.stringify([width,height,c]))
    }
  }
  const p=newProject('photo',[1,2,3])
  p.adjustments[0].zoom=2
  const r=changeSources(p,[3,1,2])
  assert.equal(r.adjustments[1].zoom,2)
  assert.equal(changeSources(r,[3,4,2]).adjustments[1].zoom,1)
  assert.deepEqual(p.ids,[1,2,3])
  assert.throws(()=>changeSources(p,Array(37).fill(1)),/36/)
})
test('模板 JSON 不含源图编号，图片水印只留占位，导入排除任意路径与外部资源',()=>{
  const p=addMark(addMark(newProject('photo',[123456,2]),'text'),'image',345678)
  p.marks[0].text='忆'
  const encoded=asTemplate(p,'手帐',true)
  assert.ok(!/123456|345678/.test(JSON.stringify(encoded)))
  const template=readTemplate(JSON.parse(JSON.stringify(encoded)))
  assert.equal(template.marks[0].text,'忆')
  assert.equal(template.marks[1].imageId,null)
  const applied=applyTemplate(newProject('photo',[77,99]),template)
  assert.deepEqual(applied.ids,[77,99])
  assert.equal(applied.marks.length,2)
  assert.throws(()=>readTemplate({...encoded,marks:[{kind:'image',src:'file:///d:/invalid.png'}]}))
  assert.throws(()=>parseProject({...p,marks:[{...p.marks[0],x:Infinity}]}))
  assert.throws(()=>applyTemplate(newProject('video',[1]),template))
  assert.deepEqual(parseProject(p),p)
})
test('多图动画可选择静帧或展开整段，帧序、倍速模板和时长与素材列表分离',()=>{
  const info=[{pages:3,delay:[100,200,300]},{pages:1,delay:[600]}]
  const frames=sequenceFrames(info,true,800)
  assert.deepEqual(frames.map(f=>[f.source,f.page,f.delay]),[[0,0,100],[0,1,200],[0,2,300],[1,0,800]])
  const p={...newProject('animation',[11,12]),frames:frames.reverse(),speed:2}
  const r=changeSources(p,[12])
  assert.deepEqual(r.frames,[{source:0,page:0,delay:800}])
  const template=readTemplate(asTemplate(p,'动图速度',true))
  assert.deepEqual(template.frames,[])
  assert.equal(applyTemplate(r,template).speed,2)
  assert.throws(()=>sequenceFrames([{pages:481}],true,100),/480/)
})

test('项目导入排除无效布局和空位，换图后的裁切参数可单独重置',()=>{
  const p=newProject('photo',[1,2])
  assert.throws(()=>parseProject({...p,layoutId:'bad'}))
  assert.throws(()=>parseProject({...p,card:'does-not-exist'}))
  assert.throws(()=>parseProject({...p,ids:[1,1]}))
  assert.throws(()=>parseProject({...p,ids:[1,2],frames:[{source:0,page:0,delay:10}]}))
  assert.throws(()=>parseProject({...p,format:'jpeg',transparent:true}))
})
test('所有可见布局、内置照片模板和信息卡均可保存，限制张数的模板有提示',async()=>{
  const {TEMPLATES}=await import('../src/ui/studio/templates.ts')
  assert.equal(TEMPLATES.length,15)
  const p=newProject('photo',[1,2,3])
  for(const t of [...TEMPLATES,...['frame','filmCard','watermark'].map(id=>({id}))]){
    const t1=asTemplate({...p,card:t.id},'个人模板',true)
    const load=readTemplate(t1)
    const selected=changeSources(p,t.slots===2?[1,2]:[1,2,3])
    assert.equal(applyTemplate(selected,load).card,t.id)
    if(t.slots)assert.throws(()=>applyTemplate(changeSources(p,[1]),load),/需要/)
  }
  for(let n=1;n<=36;n++)for(const [key] of layoutOptions(n)){
    assert.equal(parseProject({...p,layoutId:key}).layoutId,key)
  }
})
test('超过帧数上限时不能隐式追加新素材',()=>{
  const p=newProject('animation',[5])
  p.frames=sequenceFrames([{pages:480}],true,220)
  assert.throws(()=>changeSources(p,[5,8]),/480/)
  assert.equal(p.frames.length,480)
})
