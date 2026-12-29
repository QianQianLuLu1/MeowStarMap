import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import sharp from 'sharp'
import {inspectImage,frameFailure} from '../src/engine/inspect.mjs'
import {analyzeImage,palette,processImage} from '../src/engine/image.mjs'
import {imageSignature} from '../src/engine/discovery.mjs'
import {filterFiles} from '../src/ui/organize.js'
import {createApi} from '../src/ui/api.js'

// Independently authored BMP with red, green, blue columns and a white bottom
// row. Use odd widths to expose padding and vertical orientation mistakes.
function bitmap(width=5,height=2,bits=24,topDown=false){
  const palette=bits===8?16:0
  const stride=Math.ceil(width*bits/32)*4
  const offset=54+palette
  const bmp=Buffer.alloc(offset+stride*height)
  bmp.write('BM')
  for(const [i,v] of [[2,bmp.length],[10,offset],[14,40],[18,width],[22,topDown?-height:height],[34,stride*height],[46,palette/4]])
    bmp.writeInt32LE(v,i)
  bmp.writeUInt16LE(1,26)
  bmp.writeUInt16LE(bits,28)
  const colors=[0xff0000,0x00ff00,0x0000ff,0xffffff]
  if(palette)colors.forEach((c,i)=>bmp.writeUInt32LE(c,54+i*4))
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=y===height-1?3:x%3
    const p=offset+(topDown?y:height-1-y)*stride+x*(bits/8)
    if(bits===8)bmp[p]=i
    else if(bits===16)bmp.writeUInt16LE([0x7c00,0x3e0,0x1f,0x7fff][i],p)
    else{
      bmp.writeUIntLE(colors[i],p,3)
      if(bits===32)bmp[p+3]=i===1?128:255
    }
  }
  return bmp
}

test('BMP 按内容识别，缺少图库尺寸仍能按实际宽高比筛出疑似全景',async()=>{
  const rows=[]
  for(const width of [59,60,61]){
    const info=await inspectImage(bitmap(width,30,24,true))
    assert.deepEqual([info.format,info.pages,info.animated],['bmp',1,false])
    rows.push({id:width,fileName:'错误扩展名.jpg',fileType:'image',...info})
  }
  assert.deepEqual(filterFiles(rows,{kind:'wide'}).map(x=>x.id),[60,61])
  assert.deepEqual(filterFiles(rows,{kind:'panorama'}),[])
  assert.deepEqual(filterFiles(rows,{kind:'animated'}),[])
})

test('BMP 的 8、16、24、32 位输入保留颜色、方向、行对齐及有效透明度，拒绝第二页',async()=>{
  for(const bits of [8,16,24,32])for(const topDown of [false,true]){
    const path=bitmap(5,3,bits,topDown)
    const result=await processImage({path,format:'png',preview:topDown})
    assert.deepEqual([result.width,result.height,result.pages],[5,3,1])
    const rgba=await sharp(result.buffer).ensureAlpha().raw().toBuffer()
    assert.deepEqual([...rgba.subarray(0,12)],[255,0,0,255,0,255,0,bits===32?128:255,0,0,255,255])
    assert.deepEqual([...rgba.subarray(-4)],[255,255,255,255])
  }
  const reserved=bitmap(5,3,32)
  for(let i=57;i<reserved.length;i+=4)reserved[i]=0
  const out=await processImage({path:reserved,format:'png'})
  assert.equal((await sharp(out.buffer).ensureAlpha().raw().toBuffer())[3],255)
  await assert.rejects(processImage({path:reserved,params:{page:1}}),/帧或页/)
})

function bitfields(bits,dib,compression,masks,values){
  const offset=14+Math.max(dib,40+4*masks.length)
  const stride=Math.ceil(3*bits/32)*4
  const bmp=Buffer.alloc(offset+stride*2)
  bmp.write('BM')
  for(const [i,v] of [[2,bmp.length],[10,offset],[14,dib],[18,3],[22,-2],[30,compression],[34,stride*2]])
    bmp.writeInt32LE(v,i)
  bmp.writeUInt16LE(1,26)
  bmp.writeUInt16LE(bits,28)
  masks.forEach((m,i)=>bmp.writeUInt32LE(m,54+4*i))
  for(const [row,colors] of [values,values.toReversed()].entries())
    colors.forEach((v,i)=>bmp.writeUIntLE(v,offset+row*stride+i*bits/8,bits/8))
  return bmp
}

test('带显式位域的 BMP 保留全透明、半透明和调换通道的像素，拒绝重叠掩码',async()=>{
  const rgb=[0xff0000,0xff00,0xff],rgba=[...rgb,0xff000000]
  for(const [path,alpha] of [
    [bitfields(32,124,3,rgba,rgb),[0,0,0]],
    [bitfields(32,108,3,[0xff,0xff00,0xff0000,0xff000000],[0xff,0x8000ff00,0xffff0000]),[0,128,255]],
    [bitfields(32,40,6,rgba,[0xff0000,0x8000ff00,0xff0000ff]),[0,128,255]],
    [bitfields(16,56,3,[0x7c00,0x3e0,0x1f,0x8000],[0xfc00,0x3e0,0x801f]),[255,0,255]],
    [bitfields(16,52,3,[0xf800,0x7e0,0x1f],[0xf800,0x7e0,0x1f]),[255,255,255]]
  ]){
    assert.equal((await inspectImage(path)).format,'bmp')
    const {buffer}=await processImage({path,format:'png'})
    const raw=await sharp(buffer).ensureAlpha().raw().toBuffer()
    const [r,g,b]=alpha
    assert.deepEqual([...raw],[255,0,0,r,0,255,0,g,0,0,255,b,0,0,255,b,0,255,0,g,255,0,0,r])
  }
  const invalid=bitfields(32,108,3,[...rgb,0xff00],rgb)
  assert.equal(await frameFailure(invalid),'corrupted')
  await assert.rejects(processImage({path:invalid}),/BMP/)
})

function indexed(bits,compression,bytes){
  const colors=bits===1?[0xff0000,0x00ff00]:[0,0xff0000,0x00ff00,0x0000ff]
  const offset=54+colors.length*4
  const bmp=Buffer.alloc(offset+bytes.length)
  bitmap(4,2,8).copy(bmp,0,0,54)
  for(const [i,v] of [[2,bmp.length],[10,offset],[30,compression],[34,bytes.length],[46,colors.length]])
    bmp.writeUInt32LE(v,i)
  bmp.writeUInt16LE(bits,28)
  colors.forEach((c,i)=>bmp.writeUInt32LE(c,54+4*i))
  bmp.set(bytes,offset)
  return bmp
}

test('调色板 BMP 可读 1/4 位及 RLE4/8，损坏的压缩行不补黑充当完整原图',async()=>{
  for(const path of [
    indexed(1,0,[0xf0,0,0,0,0,0,0,0]),
    indexed(4,0,[0x22,0x22,0,0,0x11,0x11,0,0]),
    indexed(4,2,[4,0x22,0,0,0,4,0x11,0x11,0,0,0,1]),
    indexed(8,1,[4,2,0,0,0,4,1,1,1,1,0,0,0,1])
  ]){
    const {buffer}=await processImage({path,format:'png'})
    const raw=await sharp(buffer).removeAlpha().raw().toBuffer()
    assert.equal(raw.toString('hex'),'ff0000'.repeat(4)+'00ff00'.repeat(4))
  }
  for(const path of [
    indexed(8,1,[4,1,0,0]),
    indexed(8,1,[5,1,0,0,4,2,0,0,0,1]),
    indexed(4,1,[4,1,0,0,4,2,0,0,0,1]),
    indexed(4,2,[0,2,5,0,0,1]),
    indexed(8,1,[0,4,1,2,0,1])
  ]){
    await assert.rejects(inspectImage(path),/BMP/)
    assert.equal(await frameFailure(path),'corrupted')
    await assert.rejects(processImage({path}),/BMP/)
  }
})

test('磁盘上跨读取块的位域、RLE 及未填文件长度的旧式 BMP 与原始像素相符',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'editor-bmp-'))
  const path=join(dir,'旧式位图 100%.bmp')
  try{
    const base=bitmap(1025,128,16)
    const fields=Buffer.concat([bitfields(16,40,3,[0x7c00,0x3e0,0x1f],[0,0,0]).subarray(0,66),base.subarray(54)])
    fields.writeUInt32LE(fields.length,2)
    fields.writeUInt32LE(1025,18)
    fields.writeUInt32LE(128,22)
    fields.writeUInt32LE(fields.length-66,34)
    await writeFile(path,fields)
    const expected=await processImage({path:base,format:'png'})
    assert.deepEqual((await processImage({path,format:'png'})).buffer,expected.buffer)
    const runs=Array.from({length:9000},()=>[0,4,1,1,1,1,0,0]).flat()
    const compressed=indexed(8,1,[...runs,0,1])
    compressed.writeUInt32LE(9000,22)
    await writeFile(path,compressed)
    const {buffer}=await processImage({path,format:'png'})
    const raw=await sharp(buffer).removeAlpha().raw().toBuffer()
    assert.equal(raw.toString('hex'),'ff0000'.repeat(4*9000))
    const old=Buffer.from('424d22000000000000001a0000000c00000002000100010018000000ff00ff000000','hex')
    const unsigned=bitmap(2,1)
    unsigned.writeUInt32LE(0,2)
    for(const data of [old,unsigned]){
      await writeFile(path,data)
      const result=await processImage({path,format:'png'})
      assert.deepEqual([result.width,result.height],[2,1])
      assert.deepEqual((await processImage({path:new Uint8Array(data),format:'png'})).buffer,result.buffer)
      if(data===old)assert.equal((await sharp(result.buffer).removeAlpha().raw().toBuffer()).toString('hex'),'ff000000ff00')
      else assert.equal(data.readUInt32LE(2),0)
    }
  }finally{
    await unlink(path)
    await rmdir(dir)
  }
})

test('BMP 可分析质量、取色和仿色，和相同像素的 PNG 得到一致的相似特征',async()=>{
  const path=bitmap(99,70)
  const png=(await processImage({path,format:'png'})).buffer
  const stats=await analyzeImage({path})
  assert.equal(stats.histogram.reduce((a,b)=>a+b,0),99*70)
  assert.deepEqual(await palette({path,count:4}),await palette({path:png,count:4}))
  assert.deepEqual(await imageSignature(path),await imageSignature(png))
  const gray=await sharp({create:{width:80,height:50,channels:3,background:'#444444'}}).png().toBuffer()
  const match=async referencePath=>(await processImage({path:gray,format:'png',params:{match:90},referencePath})).buffer
  assert.deepEqual(await match(path),await match(png))
  assert.notDeepEqual(await match(path),await match(null))
})

test('BMP 不依赖宿主 Sharp 的缩略图接口，正常 JPEG 保留宿主缩略图',()=>{
  const api=createApi({},{
    thumbnailUrl:(path,q)=>'thumb:'+q+':'+path,
    photoUrl:path=>'photo:'+path
  },{})
  const file={fileType:'image',fileName:'图片.BMP',filePath:'local.BMP',width:null,height:null}
  assert.equal(api.thumb(file,'high'),'photo:local.BMP')
  const other={...file,fileName:'改名.jpg',filePath:'local.jpg',fileExt:'.jpg',width:101,height:42}
  assert.equal(api.thumb({...other,format:'bmp'}),'photo:local.jpg')
  assert.equal(api.thumb(other,'high'),'thumb:high:local.jpg')
})

test('截断、越界和无效的 BMP 不能进入宽幅列表或输出成图，超限与损坏分别计数',async()=>{
  const bmp=bitmap(64,20)
  const broken=[bmp.subarray(0,15),bmp.subarray(0,-1)]
  for(const [offset,value] of [[10,14],[18,0],[22,0],[26,2],[28,12],[30,99]]){
    const data=Buffer.from(bmp)
    data.writeUInt32LE(value,offset)
    broken.push(data)
  }
  for(const data of broken){
    await assert.rejects(inspectImage(data),/BMP/)
    await assert.rejects(processImage({path:data}),/BMP/)
    assert.equal(await frameFailure(data),'corrupted')
  }
  const huge=Buffer.from(bmp)
  huge.writeInt32LE(20000,18)
  huge.writeInt32LE(20000,22)
  await assert.rejects(processImage({path:huge}),/过大/)
  assert.equal(await frameFailure(huge),'readFailed')
  assert.equal(await frameFailure(bmp),null)
})
