import {test} from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {processImage} from '../src/engine/image.mjs'
import {toneSource} from '../src/preview.js'

const pixels=Buffer.from([255,0,0,255,0,255,0,255,0,0,255,255,128,128,128,126])
const strip=await sharp(pixels,{raw:{width:4,height:1,channels:4}}).png().toBuffer()
async function result(params,preview=false,path=strip){
  const {buffer}=await processImage({path,params,format:'png',preview})
  return sharp(buffer).ensureAlpha().raw().toBuffer()
}
test('HSL 精确选择红色，灰色、相邻原色和透明度不变，预览导出相同',async()=>{
  const params={hsl:{red:[120,0,0]}}
  const data=await result(params)
  assert.deepEqual([...data.subarray(0,4)],[0,255,0,255])
  assert.deepEqual(data.subarray(4),pixels.subarray(4))
  assert.deepEqual(data,await result(params,true))
  assert.equal(toneSource({params}),null)
})
test('通道曲线经过指定点，透明度及非目标通道不变，预设强度为零回到原色',async()=>{
  const opts={curves:{r:[[0,0],[128,210],[255,255]]}}
  const data=await result(opts)
  assert.deepEqual([...data.subarray(12)],[210,128,128,126])
  assert.deepEqual(await result(opts,true),data)
  assert.deepEqual(await result({preset:'noir',presetStrength:0}),pixels)
})

const square=await sharp({create:{width:120,height:80,channels:4,background:'#666666'}}).png().toBuffer()
test('多个蒙版按顺序叠加，笔刷橡皮、反选和保护区仅修改选区和颜色',async()=>{
  const brush={type:'brush',strokes:[{points:[.1,.5,.9,.5],size:30},{points:[.5,.5],size:20,erase:true}],edits:{exposure:1}}
  const polygon={type:'polygon',points:[.5,0,1,0,1,1,.5,1],edits:{exposure:-2}}
  const data=await result({local:[brush,polygon]},false,square)
  const pixel=(x,y)=>data[(y*120+x)*4]
  assert.ok(pixel(20,40)>102)
  assert.equal(pixel(56,40),102)
  assert.ok(pixel(80,40)<102)
  assert.equal(pixel(10,10),102)
  const reversed=await result({local:[{...polygon,invert:true}]},true,square)
  assert.ok(reversed[(10*120+5)*4]<102)
  assert.equal(reversed[(10*120+100)*4],102)
  const protectedData=await result({local:[brush],protect:[{x:0,y:0},{x:.4,y:0},{x:.4,y:1},{x:0,y:1}]},false,square)
  assert.equal(protectedData[(40*120+20)*4],102)
})
test('改变裁切与旋转后线性渐变和径向选区跟随图像，隐藏层无影响',async()=>{
  const linear={type:'linear',line:[0,.5,1,.5],edits:{exposure:1}}
  const p={crop:{x:0,y:0,w:.5,h:1},rotate:90,local:[linear]}
  const data=await result(p,false,square)
  assert.ok(data[50*80*4]>data[0]+12)
  assert.ok(data[50*80*4]<135)
  const radial={type:'radial',line:[.5,.5,.75,.5],edits:{exposure:1}}
  const out=await result({local:[radial]},true,square)
  assert.equal(out[(40*120+60)*4],140)
  assert.equal(out[0],102)
  assert.deepEqual(await result({local:[{...radial,hidden:true}]},true,square),await result({},true,square))
})

test('独立四边留白、圆角阴影与渐变信息卡保留真实布局',async()=>{
  const params={frame:'card',frameWidth:5,frameColor:'#ff0000',caption:'冬日',frameOptions:{
    top:10,right:15,bottom:20,left:25,shadow:8,radius:10,gradient:true,endColor:'#0000ff',align:'left'}}
  const out=await processImage({path:square,params,format:'png'})
  assert.deepEqual([out.width,out.height],[152,114])
  const raw=await sharp(out.buffer).raw().toBuffer()
  assert.ok(raw[0]>raw[2]&&raw.at(-2)>raw.at(-4))
  assert.deepEqual([...raw.subarray((152*30+60)*4,(152*30+60)*4+4)],[102,102,102,255])
})
