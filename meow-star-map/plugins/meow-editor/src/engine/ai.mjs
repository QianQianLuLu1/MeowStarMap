import {readFile} from 'node:fs/promises'
import {deflateSync} from 'node:zlib'
import sharp from 'sharp'
import {maskOutline} from './vision.mjs'

// Keep model loading and WASM entirely in the short-lived compute process.
const vendor=name=>new URL('./vendor/ai/'+name,import.meta.url)
const sessions=new Map()
let runtime
async function loadRuntime(){
  const ort=await import('./vendor/ai/ort.wasm.bundle.min.mjs')
  ort.env.wasm.numThreads=1
  ort.env.wasm.proxy=false
  ort.env.wasm.wasmBinary=new Uint8Array(await readFile(vendor('ort-wasm-simd-threaded.wasm')))
  return ort
}
async function modelSession(name){
  const ort=await (runtime??=loadRuntime())
  if(!sessions.has(name))sessions.set(name,readFile(vendor(name+'.onnx')).then(data=>
    ort.InferenceSession.create(new Uint8Array(data),{executionProviders:['wasm']})))
  try{return {session:await sessions.get(name),ort}}
  catch(e){sessions.delete(name);throw e}
}
async function infer(name,values,size){
  const {session,ort}=await modelSession(name)
  const input=new ort.Tensor('float32',values,[1,3,size,size])
  const output=await session.run({[session.inputNames[0]]:input})
  return {output,first:output[session.outputNames[0]].data}
}
function overlap(a,b){
  const w=Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)
  const h=Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)
  return w<=0||h<=0?0:w*h/(a.w*a.h+b.w*b.h-w*h)
}
const clip=x=>Math.max(0,Math.min(1,x))
export function faceBoxes(output,w,h){
  const left=Math.floor((640-w)/2), top=Math.floor((640-h)/2)
  const candidates=[]
  for(const stride of [8,16,32]){
    const cls=output['cls_'+stride].data, obj=output['obj_'+stride].data, bbox=output['bbox_'+stride].data
    const cols=640/stride
    for(let i=0;i<cls.length;i++){
      const score=Math.sqrt(clip(cls[i])*clip(obj[i]))
      if(!(score>=.65))continue
      const cx=((i%cols+bbox[i*4])*stride-left)/w,cy=((Math.floor(i/cols)+bbox[i*4+1])*stride-top)/h
      if(cx<0||cx>1||cy<0||cy>1)continue
      const dx=Math.exp(bbox[i*4+2])*stride/w/2,dy=Math.exp(bbox[i*4+3])*stride/h/2
      const x=clip(cx-dx),y=clip(cy-dy)
      const box={x,y,w:clip(cx+dx)-x,h:clip(cy+dy)-y,score}
      if(box.w>0&&box.h>0)candidates.push(box)
    }
  }
  const kept=[]
  for(const box of candidates.sort((a,b)=>b.score-a.score)){
    if(!kept.some(b=>overlap(b,box)>.35))kept.push(box)
    if(kept.length===256)break
  }
  return kept
}
export async function detectFaces(data,raw){
  const size=640,n=size*size
  const {data:rgb,info:{width:w,height:h}}=await sharp(data,{raw}).resize(size,size,{fit:'inside'})
    .flatten({background:'#000'}).raw().toBuffer({resolveWithObject:true})
  const bgr=new Float32Array(3*n), left=Math.floor((size-w)/2),top=Math.floor((size-h)/2)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=3*(y*w+x),j=(y+top)*size+x+left
    bgr[j]=rgb[i+2];bgr[j+n]=rgb[i+1];bgr[j+2*n]=rgb[i]
  }
  return faceBoxes((await infer('yunet',bgr,size)).output,w,h)
}
export async function segment(data,raw){
  const size=320,n=size*size
  const rgb=await sharp(data,{raw}).resize(size,size,{fit:'fill'}).flatten({background:'#000'}).raw().toBuffer()
  const input=new Float32Array(3*n)
  let maximum=1
  for(const channel of rgb)maximum=Math.max(channel,maximum)
  const mean=[.485,.456,.406],std=[.229,.224,.225]
  for(let i=0;i<n;i++)for(let c=0;c<3;c++)input[i+c*n]=(rgb[3*i+c]/maximum-mean[c])/std[c]
  const {first}=await infer('u2netp',input,size)
  let min=Infinity,max=-Infinity
  for(const x of first){min=Math.min(min,x);max=Math.max(max,x)}
  if(!(max-min>.05))throw Error('未能分离主体，请手动标记轮廓')
  const alpha=Buffer.alloc(n)
  for(let i=0;i<n;i++)alpha[i]=Math.round(255*clip((first[i]-min)/(max-min)))
  const subject=await maskOutline(alpha,size,size)
  if(subject.length<3)throw Error('主体轮廓不清晰，请手动标记')
  return {matte:{data:deflateSync(alpha).toString('base64'),base:subject},subject}
}

// MI-GAN's official pipeline expects planar RGB and white for known pixels.
export async function inpaint(pixels,mask,width,height){
  const {session,ort}=await modelSession('migan_pipeline_v2')
  const n=width*height
  if(mask.length!==n||pixels.length!==4*n)throw Error('消除选区尺寸错误')
  const rgb=new Uint8Array(n*3),known=new Uint8Array(n)
  for(let i=0;i<n;i++){
    rgb[i]=pixels[i*4];rgb[n+i]=pixels[i*4+1];rgb[n*2+i]=pixels[i*4+2]
    known[i]=mask[i]>=32?0:255
  }
  const {result}=await session.run({image:new ort.Tensor('uint8',rgb,[1,3,height,width]),mask:new ort.Tensor('uint8',known,[1,1,height,width])})
  const patch=Buffer.alloc(n*4)
  for(let i=0;i<n;i++){
    if(!mask[i])continue
    patch[i*4]=result.data[i];patch[i*4+1]=result.data[i+n];patch[i*4+2]=result.data[i+2*n]
    patch[i*4+3]=mask[i]
  }
  return patch
}
