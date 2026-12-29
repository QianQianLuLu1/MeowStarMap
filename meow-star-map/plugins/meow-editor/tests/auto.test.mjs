import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {analyzeImage,processImage} from '../src/engine/image.mjs'
import {prepareSync} from '../src/ui/batch.js'
import {startingRecipe} from '../src/recipe.js'
const swatch=background=>sharp({create:{width:96,height:64,channels:4,background}}).png().toBuffer()
test('不同原片独立测光，暖色偏移向冷修正，强度为零及未选择的参数保持原值',async()=>{
  const [dark,light]=await Promise.all(['#665045','#e0e7ed'].map(async color=>analyzeImage({path:await swatch(color)})))
  assert.ok(dark.auto.exposure>0&&light.auto.exposure<0)
  assert.ok(dark.auto.temperature<0)
  const recipe=startingRecipe({fileName:'1.png'})
  const api={state:{readDraft:async()=>({})},analyze:async id=>id===1?dark:light}
  const apply=async(id,power,mode='all')=>(await prepareSync(api,{id,fileName:'a.png'},recipe,[],null,{mode,power})).recipe
  assert.ok((await apply(1,80)).params.exposure>0)
  assert.ok((await apply(2,80)).params.exposure<0)
  assert.deepEqual(await apply(1,0),recipe)
  assert.equal((await apply(1,100,'temperature')).params.exposure,0)
})
test('仿色保护肤色可减弱肤色偏移，保留明暗可控制亮度，透明度恒定',async()=>{
  const path=await swatch('#d69779a0')
  const rgb=async patch=>[...(await sharp((await processImage({path,format:'png',params:{match:88,targetColors:['#112454'],...patch}})).buffer).raw().toBuffer()).subarray(0,4)]
  const base=await rgb({match:0}),match=await rgb({}),skin=await rgb({matchSkin:true}),light=await rgb({matchLight:true})
  assert.equal(match[3],160)
  const difference=c=>c.slice(0,3).reduce((n,v,i)=>n+Math.abs(v-base[i]),0)
  assert.ok(difference(skin)<difference(match)*.5)
  assert.ok(light[1]>match[1]+30)
})
test('同组自动调色包含已预览的当前照片时，强度只计算一次',async()=>{
  const initial=startingRecipe({fileName:'a.jpg'})
  const now={...initial,params:{...initial.params,exposure:.5}}
  const api={state:{readDraft:async()=>({value:{now,past:[],future:[]}})},analyze:async()=>({auto:{exposure:1}})}
  const auto={mode:'exposure',power:50,preview:{id:1,base:initial.params,result:{exposure:.5}}}
  const check=async id=>(await prepareSync(api,{id},now,[],null,auto)).recipe.params.exposure
  assert.equal(await check(1),.5)
  assert.equal(await check(2),.75)
})
