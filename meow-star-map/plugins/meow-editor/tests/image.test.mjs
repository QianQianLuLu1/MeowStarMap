import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import sharp from 'sharp'
import { processImage, palette, analyzeImage } from '../src/engine/image.mjs'

const fill = (background, width = 200, height = 120) => sharp({
  create: { width, height, channels: 4, background }
}).png().toBuffer()
const pixels = async (buffer, left, top) => Array.from(await sharp(buffer)
  .extract({ left, top, width: 1, height: 1 }).ensureAlpha().raw().toBuffer())
const png = (path, params = {}, more = {}) => processImage({ path, params, format: 'png', ...more })
const square = [{ x: 0.25, y: 0.25 }, { x: 0.75, y: 0.25 }, { x: 0.75, y: 0.75 }, { x: 0.25, y: 0.75 }]
const blocks = async () => sharp(await fill('#ff0000')).composite([{
  input: await fill('#0000ff', 100, 120), left: 100, top: 0
}]).png().toBuffer()

test('EXIF correction precedes normalized crop and rotation', async () => {
  const path = await sharp(await blocks()).withMetadata({ orientation: 6 }).png().toBuffer()
  const result = await png(path, { crop: { x: 0, y: 0.5, w: 1, h: 0.5 }, rotate: 90 })
  assert.deepEqual([result.width, result.height], [100, 120])
  assert.deepEqual(await pixels(result.buffer, 10, 10), [0, 0, 255, 255])
  assert.equal((await sharp(result.buffer).metadata()).orientation, undefined)
})

test('flips refer to display axes after rotation; source retained', async () => {
  const path = await blocks()
  const before = Buffer.from(path)
  const { buffer } = await png(path, { rotate: 90, flipY: true })
  assert.deepEqual(await pixels(buffer, 40, 5), [0, 0, 255, 255])
  assert.deepEqual(path, before)
})

test('JPEG, PNG and WebP emit real bytes and matching small-image previews', async () => {
  const path = await blocks()
  for (const format of ['jpeg', 'png', 'webp']) {
    const options = { path, format, quality: 86, params: { preset: 'mist', saturation: 21, sharpen: 34, denoise: 50 } }
    const result = await processImage(options)
    const preview = await processImage({ ...options, preview: true })
    assert.equal((await sharp(result.buffer).metadata()).format, format)
    assert.deepEqual(preview.buffer, result.buffer)
    assert.equal(result.buffer.byteLength, result.bytes)
  }
})

test('预览调色与精确导出在全部色阶、半透明像素和保护区内逐字节一致',async()=>{
  const pixels=Buffer.alloc(256*8*4)
  for(let i=0;i<pixels.length/4;i++){
    pixels.set([i&255,255-(i&255),(i*67)&255,(i*31)&255],i*4)
  }
  const path=await sharp(pixels,{raw:{width:256,height:8,channels:4}}).png().toBuffer()
  for(const params of [{exposure:2.75,contrast:83,temperature:-90},{preset:'teal',exposure:-1.5,protect:square},
    {preset:'noir',contrast:-65},{temperature:90,saturation:50,denoise:40}]){
    const preview=await png(path,params,{preview:true})
    const full=await png(path,params)
    assert.deepEqual(preview.buffer,full.buffer)
  }
})

test('preview and export bounds include frame and caption', async () => {
  const path = await fill('#074c51', 1960, 500)
  const p = { frame: 'card', caption: '游戏摄影 · 山野', watermark: '☀ Day 1' }
  const a = await png(path, p, { preview: true })
  const b = await png(path, { ...p, maxEdge: 700 })
  assert.ok(a.width <= 1600 && a.width > 1595)
  assert.ok(b.width <= 700 && b.width > 695)
  assert.ok(a.height > 400)
})

test('protected polygon keeps original RGB and alpha through grading', async () => {
  const path = await fill({ r: 75, g: 64, b: 46, alpha: 0.5 })
  const { buffer } = await png(path, { protect: square, exposure: 1.5, temperature: 21 })
  assert.deepEqual(await pixels(buffer, 100, 60), [75, 64, 46, 128])
  const outside = await pixels(buffer, 2, 2)
  assert.ok(outside[0] > 100)
  assert.equal(outside[3], 128)
})

test('preset family is distinct and noir is achromatic', async () => {
  const path = await fill('#745bbe')
  const seen = new Set()
  for (const preset of ['none', 'film', 'fade', 'noir', 'sunset', 'teal', 'sakura', 'vivid', 'mist']) {
    const { buffer } = await png(path, { preset })
    const rgb = (await pixels(buffer, 4, 4)).slice(0, 3)
    if (preset === 'noir') assert.ok(Math.max(...rgb) - Math.min(...rgb) <= 1)
    seen.add(rgb.join(','))
  }
  assert.equal(seen.size, 9)
})

test('reference image and swatches both affect Lab transfer', async () => {
  const path = await fill('#747474')
  const one = await png(path, { match: 100, targetColors: ['#00ca14'] })
  const two = await png(path, { match: 100 }, { referencePath: await fill('#df0033') })
  const a = await pixels(one.buffer, 5, 5), b = await pixels(two.buffer, 5, 5)
  assert.ok(a[1] > a[0] + 50)
  assert.ok(b[0] > b[1] + 50)
})

test('framing supports refinement, breakout, outlines and escaped SVG text', async () => {
  const path = await fill('#455c88')
  const p = { frame: 'solid', frameWidth: 10, subject: square, breakout: true }
  const { buffer } = await png(path, p)
  assert.deepEqual(await pixels(buffer, 18, 48), [255, 255, 255, 255])
  assert.deepEqual(await pixels(buffer, 100, 48), [69, 92, 136, 255])
  const glass = await png(await blocks(), {
    ...p, frame: 'glass', outline: 19, refine: true,
    watermark: '月光 <&> </text><image href="file:///never.svg"/>'
  })
  assert.deepEqual([glass.width, glass.height], [224, 144])
})

test('contrasting watermark edge survives matching image and ink colours', async () => {
  const path = await fill('#ffffff', 620, 480)
  const params = { watermark: '喵星图 · Studio', watermarkColor: '#ffffff', watermarkSize: 7 }
  const mark = await png(path, params)
  const hidden = await png(path, { ...params, watermarkOpacity: 0 })
  assert.ok((await sharp(mark.buffer).stats()).channels[0].min < 230)
  assert.equal((await sharp(hidden.buffer).stats()).channels[0].min, 255)
})

test('OpenCV metrics use visible pixels, exclude fully transparent data', async () => {
  const path = await sharp(await fill('transparent')).composite([{
    input: await fill('#000000', 100, 120), left: 0, top: 0
  }]).png().toBuffer()
  const dark = await analyzeImage({ path })
  assert.equal(dark.histogram.length, 256)
  assert.equal(dark.histogram[0], 12000)
  assert.ok(dark.flags.includes('暗光'))
  assert.equal(dark.darkRatio, 1)
  const blown = await analyzeImage({ path: await fill('#ffffff') })
  assert.ok(blown.flags.includes('过曝'))
  assert.ok(blown.flags.includes('模糊'))
  const sharpEdge = await analyzeImage({ path: await blocks() })
  assert.ok(sharpEdge.sharpness > blown.sharpness)
  await assert.rejects(analyzeImage({ path: await fill('transparent') }), /可见/)
})

test('palette is bounded and stable, including one-pixel inputs', async () => {
  const path = await blocks()
  const first = await palette({ path, count: 2 })
  assert.equal(first.length, 2)
  assert.deepEqual(await palette({ path, count: 2 }), first)
  assert.deepEqual(await palette({ path: await fill('#00ff00', 1, 1), count: 10 }), ['#00ff00'])
  assert.ok((await palette({ path, count: 100 })).length <= 10)
})

test('unsupported, corrupt and degenerate input are rejected before export', async () => {
  const path = await blocks()
  await assert.rejects(png(path, {}, { format: 'tiff' }), /JPEG/)
  await assert.rejects(png(Buffer.from('broken input')))
  await assert.rejects(png(path, { crop: { x: 0, y: 0, w: 0, h: 1 } }), /裁切/)
  await assert.rejects(png(path, { subject: [{}, {}, {}] }), /坐标/)
})

test('worker can transfer a native-encoded preview larger than 16 KiB', async () => {
  const path = await sharp({ create: {
    width: 600, height: 420, channels: 3, noise: { type: 'gaussian', mean: 100, sigma: 35 }
  } }).png().toBuffer()
  const worker = new Worker(new URL('../src/engine/worker.mjs', import.meta.url))
  try {
    worker.postMessage({ type: 'preview', id: 1, data: { path, format: 'png', params: { exposure: 1 } } })
    const [result] = await once(worker, 'message')
    assert.equal(result.error, undefined)
    assert.ok(result.value.bytes > 16384)
    assert.equal(result.value.buffer.byteLength, result.value.bytes)
    assert.equal((await sharp(result.value.buffer).metadata()).width, 600)
  } finally {
    await worker.terminate()
  }
})

test('GIF、WebP、TIFF 只解码指定帧，识别单帧与宽幅，越界不会导出其它帧',async()=>{
  const {inspectImage}=await import('../src/engine/inspect.mjs')
  const area=32*16
  const pixels=Buffer.alloc(2*area*3)
  for(let n=0;n<area;n++){pixels[n*3]=255;pixels[(area+n)*3+2]=255}
  for(const format of ['gif','webp','tiff']){
    const input=await sharp(pixels,{raw:{width:32,height:32,channels:3,pageHeight:16}})[format](
      format==='tiff'?{compression:'none'}:{lossless:true,delay:[100,130]}).toBuffer()
    const inspect=await inspectImage(input)
    assert.equal(inspect.pages,2)
    assert.equal(inspect.animated,format!=='tiff')
    const second=await processImage({path:input,params:{page:1},format:'png'})
    assert.equal(second.pages,2)
    assert.deepEqual([second.width,second.height],[32,16])
    assert.deepEqual([...(await sharp(second.buffer).removeAlpha().raw().toBuffer()).subarray(0,3)],[0,0,255])
    await assert.rejects(processImage({path:input,params:{page:2}}))
  }
  const still=sharp({create:{width:60,height:20,channels:3,background:'red'}})
  const one=await inspectImage(await still.clone().gif().toBuffer())
  assert.equal(one.animated,false)
  assert.equal(one.panorama,'wide')
  const xmp='<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:GPano="http://ns.google.com/photos/1.0/panorama/" GPano:ProjectionType="equirectangular"/></rdf:RDF></x:xmpmeta>'
  const pano=await inspectImage(await still.clone().withXmp(xmp).jpeg().toBuffer())
  assert.equal(pano.panorama,'confirmed')
})

test('全景按 XML 命名空间识别属性与元素，兼容别名、换行、继承和默认命名空间',async()=>{
  const {inspectImage}=await import('../src/engine/inspect.mjs')
  const ns='http://ns.google.com/photos/1.0/panorama/'
  for(const content of [
    '<d xmlns:pano="'+ns+'" pano:ProjectionType="equirectangular"/>',
    '<d xmlns:q="'+ns+'"><q:UsePanoramaViewer>\n True </q:UsePanoramaViewer></d>',
    '<d xmlns="'+ns+'"><FullPanoWidthPixels>2500</FullPanoWidthPixels></d>',
    '<d xmlns:g="'+ns+'"><g:ProjectionType><![CDATA[equirectangular]]></g:ProjectionType></d>',
    '<d xmlns:myTag="'+ns+'"><e myTag:UsePanoramaViewer="1"/></d>'
  ]){
    const input=await sharp({create:{width:30,height:30,channels:3,background:'red'}}).withXmp(content).jpeg().toBuffer()
    assert.equal((await inspectImage(input)).panorama,'confirmed',content)
  }
})

test('错误命名空间、注释、伪字段、坏 XML 和 DTD 均不确认全景，仍按宽高比筛选',async()=>{
  const {inspectImage}=await import('../src/engine/inspect.mjs')
  const ns='http://ns.google.com/photos/1.0/panorama/'
  for(const xmp of [
    '<d xmlns:GPano="urn:other" GPano:ProjectionType="equirectangular"/>',
    '<d xmlns:GPano="'+ns+'"><e xmlns:GPano="urn:other" GPano:UsePanoramaViewer="True"/></d>',
    '<d><!-- GPano:FullPanoWidthPixels="10000" --></d>',
    '<d>GPano:ProjectionType="equirectangular"</d>',
    '<d xmlns:GPano="'+ns+'" GPano:UsePanoramaViewer="false" GPano:FullPanoWidthPixels="0"/>',
    '<d xmlns:GPano="'+ns+'" GPano:ProjectionType="equirectangular-extra"/>',
    '<d xmlns:GPano="'+ns+'" GPano:UsePanoramaViewer="1"><bad></d>',
    '<!DOCTYPE d SYSTEM "urn:denied"><d xmlns:GPano="'+ns+'" GPano:UsePanoramaViewer="1"/>'
  ]){
    for(const [width,expected] of [[59,''],[60,'wide']]){
      const bytes=await sharp({create:{width,height:30,channels:3,background:'red'}}).withXmp(xmp).jpeg().toBuffer()
      assert.equal((await inspectImage(bytes)).panorama,expected,xmp)
    }
  }
})
