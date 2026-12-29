import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {processImage} from '../src/engine/image.mjs'
import {syncRecipe} from '../src/recipe.js'
import {toneSource} from '../src/preview.js'

const raw={width:80,height:60,channels:4}
const path=await sharp({create:{...raw,background:'#70605080'}}).png().toBuffer()
const skin={id:'skin',part:'skin',page:0,x:.1,y:.2,w:.3,h:.6,brighten:80,soften:44,warmth:35}
const pixels=async(params,preview=false)=>sharp((await processImage({path,params,preview,format:'png'})).buffer).raw().toBuffer()
test('人像修饰只作用于本页选区，旋转后仍在原位，预览与导出同色且透明度不变',async()=>{
  const params={portraits:[skin]}
  const p=await pixels(params),base=await pixels({})
  assert.ok(p[4*(30*80+20)]>130)
  assert.equal(p[4*(30*80+20)+3],128)
  assert.equal(p[4*(30*80+50)],112)
  assert.deepEqual(p,await pixels(params,true))
  assert.deepEqual(base,await pixels({portraits:[{...skin,page:1}]}))
  assert.deepEqual(base,await pixels({portraits:[{...skin,hidden:true}]}))
  const rotated=await pixels({...params,rotate:90})
  assert.ok(rotated[4*(20*60+30)]>130)
  assert.equal(toneSource({params}),null)
  assert.equal(syncRecipe({params},{params:{}},['tone','detail','geometry']).params.portraits,undefined)
  await assert.rejects(pixels({portraits:[{...skin,w:2}]}),/人像/)
})

test('缩放眼部不会改变范围外像素，唇色强度可以关闭，坐标经裁切镜像往返',async()=>{
  const {portraitSource,portraitView}=await import('../src/portrait.js')
  const p={rotate:270,flipX:true,crop:{x:.1,y:.25,w:.6,h:.4}}
  const position={x:.3,y:.1,w:.2,h:.3}
  const copy=portraitView(p,portraitSource(p,position))
  for(const k of Object.keys(position))assert.ok(Math.abs(copy[k]-position[k])<.00001)
  const scene=Buffer.alloc(100*100*4,255)
  for(let i=0;i<scene.length;i+=4)scene[i]=i/4%100*2
  const image=await sharp(scene,{raw:{width:100,height:100,channels:4}}).png().toBuffer()
  const eye={id:'a',page:0,x:.1,y:.1,w:.8,h:.8,part:'eye',size:100}
  const render=async layer=>sharp((await processImage({path:image,params:{portraits:[layer]},format:'png'})).buffer).raw().toBuffer()
  const after=await render(eye)
  assert.ok(after[4*5065]<scene[4*5065])
  assert.equal(after[4*5004],scene[4*5004])
  const lip={...eye,part:'lip',size:0,color:'#ff0022',tint:0}
  assert.deepEqual(await render(lip),scene)
  assert.ok((await render({...lip,tint:90}))[4*5050+1]<130)
})

test('1.3 自定义顺序、固定工具和快捷键在新增人像和特效工具后均保留',async()=>{
  const {defaultPrefs,migratePrefs,validPrefs}=await import('../src/preferences.js')
  const old={...defaultPrefs,order:['filters','tune','geometry','color','advanced','mask','local','heal','frame','save'],pinned:['geometry']}
  const prefs=migratePrefs(old)
  assert.ok(validPrefs(prefs))
  assert.equal(prefs.order[0],'filters')
  assert.deepEqual(prefs.pinned,['geometry'])
  assert.ok(prefs.order.includes('portrait')&&prefs.order.includes('effects'))
  assert.equal(prefs.order.at(-1),'save')
})
