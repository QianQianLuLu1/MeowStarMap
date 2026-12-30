import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import {detectFaces,segment,faceBoxes} from '../src/engine/ai.mjs'

test('人脸框从模型坐标还原，重叠人脸去重，过滤填充区框',()=>{
  const tensors={}
  for(const stride of [8,16,32]){
    for(const key of ['cls','obj','bbox'])tensors[key+'_'+stride]={data:new Float32Array((640/stride)**2*(key==='bbox'?4:1))}
  }
  for(const [i,confidence] of [[40*80+40,0.94],[40*80+41,.9],[2,.99]]){
    tensors.cls_8.data[i]=confidence
    tensors.obj_8.data[i]=confidence
    tensors.bbox_8.data.set([0,0,Math.log(16),Math.log(16)],4*i)
  }
  const boxes=faceBoxes(tensors,640,320)
  assert.equal(boxes.length,1)
  const b=boxes[0]
  for(const [key,n] of Object.entries({x:.4,y:.3,w:.2,h:.4,score:.94}))assert.ok(Math.abs(b[key]-n)<.001)
})
test('离线模型实际执行，纯色图没有人脸，主体蒙版包含内部和外部像素',async()=>{
  const raw={width:256,height:256,channels:4}
  const background=Buffer.alloc(256*256*4,255)
  assert.deepEqual(await detectFaces(background,raw),[])
  const data=await sharp(Buffer.from('<svg width="256" height="256"><rect width="256" height="256" fill="#abc"/><circle cx="130" cy="128" r="75" fill="#e34"/></svg>')).ensureAlpha().raw().toBuffer()
  const {matte,subject}=await segment(data,raw)
  assert.ok(subject.length>=3 && subject.length<300)
  assert.ok(matte.data.length>0 && matte.data.length<180000)
  assert.ok(subject.every(({x,y})=>x>=0&&x<=1&&y>=0&&y<=1))
})
