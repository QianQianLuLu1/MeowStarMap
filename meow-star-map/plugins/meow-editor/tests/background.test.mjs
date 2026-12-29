import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, unlink, rmdir, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import sharp from 'sharp'
import { activate, deactivate } from '../dist/activate.mjs'
import manifest from '../manifest.json' with {type:'json'}

// Run the built backend and the actual worker/encoder. Only host RPCs are mocked.
const MiB = 1024 ** 2
const ffmpeg = fileURLToPath(new URL('../node_modules/ffmpeg-static-electron/bin/win/x64/ffmpeg.exe', import.meta.url))
const encode = args => promisify(execFile)(ffmpeg, ['-nostdin', '-loglevel', 'error', ...args], { windowsHide: true })
const samples = ['蓝色 取样.png', '大图.png', '拍摄地点.jpg', '录屏 01.mp4', '导出.mp4']
const handlers = new Map(), reports = [], imports = [], media = new Map(), staged = new Map()
let folder, hostCancel, rejectImport = false

function checkPath(path) {
  assert.match(path, /^(temp|insights|drafts|state)(\/[a-zA-Z0-9_.-]+)*$/)
  assert.ok(path.split('/').every(part => part !== '..' && part !== '.'))
}
function stage(path, base64, append) {
  checkPath(path)
  const data = Buffer.from(base64, 'base64')
  assert.ok(data.length <= 8 * MiB)
  const bytes = append && staged.has(path) ? Buffer.concat([staged.get(path), data]) : data
  assert.ok(bytes.length <= 2 ** 31)
  staged.set(path, bytes)
}

const ctx = {
  manifest,
  handlers: {
    register(name, handler) {
      assert.ok(!handlers.has(name))
      handlers.set(name, handler)
    }
  },
  task: {
    onCancel(fn) { hostCancel = fn },
    report(event) { reports.push(event) }
  },
  files: {
    async stat(path) {checkPath(path);return staged.has(path)?{type:'file',size:staged.get(path).length}:null},
    async list(dir) {
      checkPath(dir)
      const entries = new Map()
      for (const [path, data] of staged) if (path.startsWith(dir + '/')) {
        const [name, child] = path.slice(dir.length + 1).split('/')
        entries.set(name, { name, path: dir + '/' + name, type: child ? 'directory' : 'file', size: data.length })
      }
      return Array.from(entries.values())
    },
    async remove(path) {
      checkPath(path)
      for (const key of staged.keys()) if (key === path || key.startsWith(path + '/')) staged.delete(key)
    },
    async writeBase64(path, base64) { stage(path, base64, false) },
    async appendBase64(path, base64) { stage(path, base64, true) },
    async readBase64(path) {
      checkPath(path)
      const data = staged.get(path)
      if (!data || data.length > 16 * MiB) throw Error('file missing or over limit')
      return data.toString('base64')
    }
  },
  library: {
    async get(id) { return structuredClone(media.get(id) ?? null) },
    async import({ items, removeSource = true }) {
      assert.equal(items.length, 1)
      const [item] = items
      checkPath(item.path)
      const data = staged.get(item.path)
      assert.ok(data?.length > 0)
      if (rejectImport) return { failed: 1, items: [{ status: 'failed', path: item.path, message: '测试图库空间不足' }] }
      imports.push({ ...item, data })
      if (removeSource) staged.delete(item.path)
      return { imported: 1, items: [{ status: 'imported', path: item.path, mediaId: 100 + imports.length }] }
    }
  }
}

function exchange(value) {
  if (value === undefined) return
  const json = JSON.stringify(value)
  assert.ok(Buffer.byteLength(json) <= MiB, 'host handler RPC must not exceed 1 MiB')
  return JSON.parse(json)
}
async function call(name, args) {
  const handler = handlers.get(name)
  assert.equal(typeof handler, 'function')
  return exchange(await handler(exchange(args)))
}
const start = (type, payload) => call('start', { type, payload })
async function finish(job, expected = 'done') {
  const deadline = Date.now() + 30000
  do {
    const status = await call('status', job)
    if (['done', 'cancelled', 'error'].includes(status.state)) {
      assert.equal(status.state, expected, status.error)
      return expected === 'done' ? status.value : status.error
    }
    await sleep(12)
  } while (Date.now() < deadline)
  throw new Error('Job timed out')
}
const run = async (type, payload, expected) => finish(await start(type, payload), expected)
async function readChunks({ token, bytes }) {
  const parts = []
  for (let offset = 0; offset < bytes; offset += 384 * 1024) {
    parts.push(await call('chunk', { token, offset }))
  }
  const output = Buffer.from(parts.join(''), 'base64')
  assert.equal(output.length, bytes)
  assert.equal(await call('release', { token }), true)
  await assert.rejects(call('chunk', { token, offset: 0 }))
  return output
}

before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'meow-editor-后台测试-'))
  const source = name => join(folder, name)
  const picture = () => sharp({ create: { width: 320, height: 240, channels: 3, background: '#2367b9' } })
  await picture().png().toFile(source(samples[0]))
  await sharp({ create: {
    width: 1440, height: 1280, channels: 3, noise: { type: 'gaussian', mean: 125, sigma: 48 }
  } }).png().toFile(source(samples[1]))
  await picture().withExif({ IFD3: {
    GPSLatitudeRef: 'N', GPSLatitude: '31/1 13/1 45/1', GPSLongitudeRef: 'E', GPSLongitude: '121/1 28/1 10/1'
  } }).jpeg().toFile(source(samples[2]))
  await encode(['-f', 'lavfi', '-i', 'testsrc2=size=1280x960:rate=24', '-f', 'lavfi', '-i',
    'sine=frequency=440:sample_rate=48000', '-t', '1.5', '-threads', '3', '-c:v', 'libx264',
    '-preset', 'ultrafast', '-crf', '16', '-c:a', 'aac', source(samples[3])])
  for (const [i, fileName] of samples.slice(0, 4).entries()) {
    const id = i + 1
    media.set(id, {
      id, filePath: source(fileName), fileName, fileExt: extname(fileName), fileType: id === 4 ? 'video' : 'image',
      favorite: id === 1, mediaSource: id === 3 ? 'local_screenshot' : 'game', albumKey: 'custom:测试',
      createdAt: '2025-11-03T12:00:00', tags: ['纪念'], accountUid: 'secret-user-id',
      notes: 'private-note', editorMetadata: 'private-edit-data', deleted: false, isMissing: false, isCorrupted: false
    })
  }
  media.set(5, { ...media.get(1), id: 5, deleted: true })
  media.set(6, { ...media.get(1), id: 6, isMissing: true })
  media.set(7, { ...media.get(1), id: 7, filePath: 'untrusted-relative-path' })
  staged.set('temp/stale/cache.png', Buffer.from([0]))
  await activate(ctx)
})

after(async () => {
  await deactivate()
  if (folder) {
    for (const name of samples) {
      await unlink(join(folder, name)).catch(error => { if (error.code !== 'ENOENT') throw error })
    }
    await rmdir(folder)
  }
  assert.equal((await ctx.files.list('temp')).length, 0)
})

test('built backend reports offline API and rejects invalid media and task types', async () => {
  const info = await call('info')
  assert.equal(info.release,manifest.version)
  assert.equal(info.version, 1)
  assert.equal(info.offline, true)
  assert.equal(info.arch, 'x64')
  await assert.rejects(start('unsupported', {}))
  for (const id of [-1, 4, 5, 6, 7, 999]) {
    assert.ok(await run('preview', { id, path: media.get(1).filePath }, 'error'))
  }
  assert.ok(!staged.has('temp/stale/cache.png'))
})

test('preview payload has a private URL, correct pixel sample, palette and analysis', async () => {
  const preview = await run('preview', { id: 1, format: 'png' })
  const prefix = 'plugin://meow.editor/__files__/'
  assert.ok(preview.url.startsWith(prefix))
  const path = preview.url.slice(prefix.length)
  assert.equal(staged.get(path).length, preview.bytes)
  assert.equal(await run('sample', { token: preview.token, x: 0.5, y: 0.5 }), '#2367B9')
  const colors = await run('palette', { id: 1, count: 1 })
  assert.match(colors[0], /^#[0-9a-f]{6}$/i)
  const metrics = await run('analyze', { id: 1 })
  assert.equal(metrics.histogram.reduce((s, n) => s + n, 0), 320 * 240)
  await call('release', preview)
  assert.ok(!staged.has(path))
  await run('sample', { token: preview.token, x: 0, y: 0 }, 'error')
})

test('等待预览状态会在任务完成时立即返回，仍支持非等待查询和取消',async t=>{
  const first=await start('preview',{id:1,format:'png'})
  const finished=await call('status',{...first,waitMs:1000})
  assert.equal(finished.state,'done')
  t.after(()=>call('release',finished.value))
  const second=await start('preview',{id:2,format:'png'})
  assert.ok(['running','queued'].includes((await call('status',second)).state))
  const status=call('status',{...second,waitMs:1000})
  await call('cancel',second)
  assert.equal((await status).state,'cancelled')
})

test('快速预览限制为 768 像素，保留精确预览的布局，不能淘汰仍用于取色的成图',async t=>{
  const {createApi}=await import('../src/ui/api.js')
  const api=createApi({handlers:{call}},{},{})
  const preview=async payload=>{
    const result=await api.preview(payload)
    t.after(()=>call('release',result))
    return result
  }
  const exact=await preview({id:1,format:'png'})
  const quick=await preview({id:2,format:'jpeg',phase:'fast',params:{exposure:.5}})
  assert.deepEqual([quick.width,quick.height,quick.displayWidth,quick.displayHeight],[768,683,1440,1280])
  assert.equal(quick.sourceWidth,1440)
  for(let i=0;i<7;i++)await preview({id:1,phase:'fast',params:{exposure:i/10}})
  assert.equal(await api.sample({url:exact.url,x:.5,y:.5}),'#2367B9')
  const full=await run('render',{id:2,phase:'fast',format:'jpeg',measure:true})
  assert.deepEqual([full.width,full.height],[1440,1280])
  api.cleanup()
})

test('底图随文件和取景变化，反复调色与透明抠图不会污染下一次预览',async t=>{
  const id=511,fileName='底图.png',filePath=join(folder,fileName)
  samples.push(fileName)
  media.set(id,{...media.get(1),id,fileName,filePath})
  const write=background=>sharp({create:{width:180,height:100,channels:4,background}}).png().toFile(filePath)
  await write('#2367b9')
  const preview=async(params,phase)=>{
    const result=await run('preview',{id,params,phase,format:'png'})
    t.after(()=>call('release',result))
    return result
  }
  const crop={x:0,y:.1,w:.5,h:.8}
  const base=await preview({crop,rotate:90,preset:'noir',exposure:2,frame:'solid',watermark:'test'},'base')
  assert.deepEqual([base.width,base.height],[80,90])
  assert.equal(await run('sample',{token:base.token,x:.5,y:.5}),'#2367B9')
  const first=await preview({})
  const bytes=staged.get(first.url.split('__files__/')[1])
  await preview({cutout:true,subject:[{x:0,y:0},{x:.3,y:.4},{x:.8,y:0}]})
  await preview({temperature:-20,preset:'film'})
  const again=await preview({})
  assert.deepEqual(staged.get(again.url.split('__files__/')[1]),bytes)
  await write('#aa2200')
  await utimes(filePath,1000000000,1000000000)
  const changed=await preview({})
  assert.equal(await run('sample',{token:changed.token,x:.5,y:.5}),'#AA2200')
})

test('预览底图按最近使用顺序保留，张数和总字节分别受限，读取期间变化的文件不入缓存',async()=>{
  const {previewGeometryCache}=await import('../src/engine/image.mjs')
  const small=media.get(1).filePath,large=media.get(2).filePath
  const cache=previewGeometryCache(async()=>1)
  const first=await cache(small,{maxEdge:100})
  const second=await cache(small,{maxEdge:110})
  for(const maxEdge of [120,130,140,150])await cache(small,{maxEdge})
  assert.ok(first===await cache(small,{maxEdge:100,preset:'film',exposure:1}))
  await cache(small,{maxEdge:160})
  assert.ok(first===await cache(small,{maxEdge:100}))
  assert.ok(second!==await cache(small,{maxEdge:110}))

  // Each 1440 × 1280 RGBA frame takes just over 7 MiB. A fourth one
  // must evict the oldest even though we have fewer than six entries.
  const original=await cache(large,{})
  const rotated=await cache(large,{rotate:90})
  for(const rotate of [180,270])await cache(large,{rotate})
  assert.ok(rotated===await cache(large,{rotate:90}))
  assert.ok(original!==await cache(large,{}))

  let revision=0
  const changed=previewGeometryCache(async()=>revision++)
  await assert.rejects(changed(small,{}),/预览期间文件已发生变化/)
})

test('full render uses bounded base64 chunks and releases its token', async () => {
  const result = await run('render', { id: 2, format: 'png', params: { rotate: 90 } })
  assert.ok(result.bytes > 4 * MiB)
  await assert.rejects(call('chunk', { token: result.token, offset: -1 }))
  const output = await readChunks(result)
  const info = await sharp(output).metadata()
  assert.deepEqual([info.width, info.height, info.format], [1280, 1440, 'png'])
})

test('host import uses bounded writes, keeps the original and cleans up failed staging', async () => {
  const before = await readFile(media.get(2).filePath)
  const result = await run('render', { id: 2, format: 'png', params: { rotate: 180 }, toLibrary: true })
  const saved = imports.at(-1)
  assert.equal(result.status, 'imported')
  assert.equal(result.bytes, saved.data.length)
  assert.ok(result.bytes > 4 * MiB)
  assert.equal(saved.albumKey, 'custom:测试')
  assert.equal(saved.fileName, '大图-编辑.png')
  assert.equal((await sharp(saved.data).metadata()).width, 1440)
  assert.deepEqual(await readFile(media.get(2).filePath), before)
  rejectImport = true
  try {
    const error = await run('render', { id: 1, toLibrary: true }, 'error')
    assert.match(error, /空间不足/)
  } finally {
    rejectImport = false
  }
  assert.equal((await ctx.files.list('temp')).length, 0)
})

test('batch aggregation separates game coordinates and rounded EXIF GPS, validates cache', async () => {
  const key = 'test-photos-v1'
  const session = await call('begin', { key })
  await run('gather', { session, items: Array.from({ length: 51 }, () => ({ id: 1 })) }, 'error')
  const items = [
    { id: 1, outfit: '星光', decoded: { worldId: '42', place: '花园', location: { x: 56, y: 98 }, camera: { focalLength: 35 } } },
    { id: 3, metadata: { exif: { takenAt: '2024:03:12 10:20:02', model: 'Camera A' } } },
    { id: 4 }, { id: 5 }
  ]
  assert.equal((await run('gather', { session, items })).count, 3)
  const raw = await readChunks(await run('summary', { session }))
  const stats = JSON.parse(raw)
  assert.deepEqual([stats.images, stats.videos, stats.gpsShots, stats.gameShots, stats.favorites], [2, 1, 1, 1, 1])
  assert.deepEqual(stats.earth[0].slice(0, 2), [31.2, 121.5])
  assert.equal(stats.worlds[0].key, '42')
  assert.equal(stats.days[0][0], '2024-03-12')
  assert.doesNotMatch(raw.toString(), /secret-user-id|private-note|private-edit-data|蓝色 取样|31\.22916/)
  assert.equal(await call('cached', { key: 'stale' }), null)
  assert.deepEqual(await readChunks(await call('cached', { key })), raw)
  assert.equal(await call('clear'), true)
  assert.equal(await call('cached', { key }), null)
})

test('final size measurement uses the export recipe without saving a file', async()=>{
  const request={id:1,format:'webp',quality:85,params:{preset:'film',rotate:90}}
  const count=imports.length
  const info=await run('render',{...request,measure:true})
  assert.equal(imports.length,count)
  assert.equal(info.token,undefined)
  assert.deepEqual([info.width,info.height],[240,320])
  const actual=await run('render',request)
  assert.equal(info.bytes,actual.bytes)
  await readChunks(actual)
})

test('cancel during an atomic host import reports the saved copy and stops the rest', async()=>{
  const original=ctx.library.import
  ctx.library.import=async data=>{hostCancel();return original(data)}
  try{
    const r=await run('render',{id:1,toLibrary:true})
    assert.equal(r.status,'imported')
    assert.equal(r.stopBatch,true)
  }finally{ctx.library.import=original}
})

test('reject UNC, mixed separators and URL inputs before decoding',async()=>{
  for(const filePath of ['//server/file.jpg','/\\server/file.jpg','https://invalid.example/a.png','\\test.jpg']){
    media.set(8,{...media.get(1),id:8,filePath})
    assert.match(await run('analyze',{id:8},'error'),/本地盘符/)
  }
})

test('host cancellation stops running jobs, handler cancellation stops queued jobs and the next job recovers', async () => {
  const count = imports.length
  const active = await start('render', { id: 2, format: 'png', toLibrary: true })
  const queued = await start('render', { id: 1, toLibrary: true })
  assert.equal(await call('cancel', queued), true)
  assert.equal((await call('status', active)).state, 'running')
  hostCancel()
  await finish(active, 'cancelled')
  await finish(queued, 'cancelled')
  assert.equal(imports.length, count)
  assert.ok(reports.some(item => item.state === 'cancelled'))
  assert.equal((await run('render', { id: 1, toLibrary: true })).status, 'imported')
})

test('packaged FFmpeg imports a decodable 720p MP4 with an AAC track', async () => {
  const before = await readFile(media.get(4).filePath)
  const result = await run('video', { id: 4, video: { height: 720, audio: true, crf: 25 } })
  assert.equal(result.status, 'imported')
  const saved = imports.at(-1)
  assert.equal(saved.fileName, '录屏 01-压缩.mp4')
  assert.equal(result.bytes, saved.data.length)
  assert.equal(saved.data.toString('ascii', 4, 8), 'ftyp')
  const target = join(folder, samples[4])
  await writeFile(target, saved.data)
  const decode = path => encode(['-v', 'info', '-xerror', '-i', path, '-map', '0:v:0', '-map', '0:a:0', '-vsync', '0', '-f', 'null', '-'])
  const frames = text => Number([...text.matchAll(/frame=\s*(\d+)\b/g)].at(-1)?.[1])
  const source = await decode(media.get(4).filePath)
  const { stderr } = await decode(target)
  assert.match(stderr, /Video: h264[^\r\n]*960x720/)
  assert.match(stderr, /Audio: aac/)
  assert.ok(frames(source.stderr) >= 36)
  assert.equal(frames(stderr), frames(source.stderr))
  assert.deepEqual(await readFile(media.get(4).filePath), before)
  assert.equal((await ctx.files.list('temp')).length, 0)
  assert.equal(reports.at(-1).state, 'done')
})

test('5 minute silent clip and damaged input do not leave partial files',async()=>{
  const fileName='长录屏.mp4',filePath=join(folder,fileName)
  samples.push(fileName)
  await encode(['-f','lavfi','-i','testsrc2=size=192x108:rate=2','-t','300','-an','-c:v','libx264','-preset','ultrafast',filePath])
  media.set(9,{...media.get(4),id:9,fileName,filePath})
  const saved=await run('video',{id:9,video:{height:720,audio:true}})
  assert.equal(saved.status,'imported')
  const target=join(folder,samples[4])
  await writeFile(target,imports.at(-1).data)
  const {stderr}=await encode(['-v','info','-xerror','-i',target,'-vsync','0','-f','null','-'])
  assert.match(stderr,/frame=\s*600\b/)
  assert.doesNotMatch(stderr,/Audio:/)
  await writeFile(filePath,'broken')
  const count=imports.length
  await run('video',{id:9},'error')
  assert.equal(imports.length,count)
  assert.equal((await ctx.files.list('temp')).length,0)
})

const libraryReplies=(files,metadata=null)=>async name=>{
  if(name==='media:list')return {files,nextCursor:null,hasMore:false}
  assert.equal(name,'media:get-metadata')
  return metadata
}
test('洞察从真实 RPC 采集开始统计跳过项、续取游戏信息、空对象回退 GPS',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  const inputs=[1,2,3,5,6,7].map(id=>({...media.get(id),isDeleted:id===5,mediaSource:'game'}))
  inputs.push({id:8,fileType:'image',isCorrupted:true})
  const progress=[]
  const api=createApi({handlers:{call,async callOther(plugin,name,{ids}){
    assert.equal(name,'decode-many')
    if(ids.includes(1))return {results:[{id:1,photo:{worldId:1}},{id:3,photo:{camera:null,worldId:null}}],pendingIds:[2,7]}
    return {results:ids.map(id=>({id,photo:{worldId:0,weather:0}}))}
  }},invoke:libraryReplies(inputs)},{},{files:()=>inputs,progress(){},toast(){}})
  const data=await api.insights(n=>progress.push(n))
  assert.equal(data.images,3)
  assert.deepEqual(data.skipped,{missing:1,corrupted:1,readFailed:1})
  assert.deepEqual([data.gameShots,data.gpsShots,data.decodeFailed],[2,1,0])
  assert.equal(progress.at(-1),100)
  const stalled=createApi({handlers:{call,callOther:async()=>({results:[],pendingIds:[1]})},invoke:libraryReplies(inputs.slice(0,1))},{},{files:()=>inputs.slice(0,1),progress(){}})
  const fallback=await stalled.insights()
  assert.deepEqual([fallback.images,fallback.gameShots,fallback.decodeFailed],[1,0,1])
})

test('洞察实际解码首帧，排除只有文件头、内容截断、空文件和无法解码的游戏照片',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  const jpeg=await sharp({create:{width:360,height:240,channels:3,noise:{type:'gaussian',mean:100,sigma:24}}}).jpeg().toBuffer()
  const cut=jpeg.subarray(0,Math.floor(jpeg.length/2))
  assert.equal((await sharp(cut).metadata()).height,240)
  const files=[]
  for(const bytes of [jpeg.subarray(0,12),cut,Buffer.alloc(0),Buffer.from('not an image'),jpeg]){
    const id=80+files.length,fileName='首帧校验'+id+'.jpg',filePath=join(folder,fileName)
    samples.push(fileName)
    await writeFile(filePath,bytes)
    const valid=bytes===jpeg
    const f={...media.get(1),id,fileName,filePath,mediaSource:valid?'local_screenshot':'game',
      favorite:!valid,createdAt:valid?'2025-01-02':'2010-02-03',tags:valid?['有效']:['坏图'],outfit:valid?'冬':'夏'}
    media.set(id,f)
    files.push(f)
  }
  const api=createApi({handlers:{call,callOther:async(_plugin,_method,{ids})=>({
    results:ids.map(id=>({id,ok:true,photo:{worldId:0,location:{x:1,y:2},place:'不应出现'}}))
  })},invoke:libraryReplies(files)},{},{files:()=>files,progress(){}})
  const data=await api.insights()
  assert.deepEqual(data.skipped,{missing:0,corrupted:4,readFailed:0})
  assert.deepEqual(data.excludedIds,[80,81,82,83])
  assert.deepEqual([data.images,data.favorites,data.gameShots,data.decodeFailed],[1,0,0,0])
  assert.deepEqual(data.days,[['2025-01-02',1,[84]]])
  assert.deepEqual(data.tags,[['有效',1]])
  assert.deepEqual(data.outfits,[['冬',1]])
  assert.deepEqual(data.places,[])
  assert.deepEqual(data.worlds,[])
})

test('洞察保留正常 BMP 和多帧文件，每个文件只计一张，截断 BMP 单独计损坏',async()=>{
  const bmp=Buffer.alloc(70)
  bmp.write('BM')
  for(const [offset,value] of [[2,70],[10,54],[14,40],[18,2],[22,2],[34,16]])bmp.writeUInt32LE(value,offset)
  bmp.writeUInt16LE(1,26)
  bmp.writeUInt16LE(24,28)
  const entries=[['正确 100%.bmp',bmp],['缺失像素.bmp',bmp.subarray(0,54)]]
  const pixels=Buffer.alloc(32*32*3)
  pixels.fill(255,32*16*3)
  for(const format of ['gif','webp','tiff']){
    const image=sharp(pixels,{raw:{width:32,height:32,channels:3,pageHeight:16}})
    entries.push(['动图.'+format,await image[format](format==='tiff'?{compression:'none'}:{delay:[100,100]}).toBuffer()])
  }
  const items=[]
  for(const [fileName,bytes] of entries){
    const id=90+items.length,filePath=join(folder,fileName)
    samples.push(fileName)
    await writeFile(filePath,bytes)
    media.set(id,{...media.get(1),id,fileName,filePath,createdAt:'2026-06-01'})
    items.push({id})
  }
  const session=await call('begin',{key:'first-page'})
  const {count}=await run('gather',{session,items})
  const summary=JSON.parse(await readChunks(await run('summary',{session})))
  assert.equal(count,4)
  assert.deepEqual(summary.days,[['2026-06-01',4,[90,92,93,94]]])
  assert.deepEqual(summary.skipped,{missing:0,corrupted:1,readFailed:0})
})

test('洞察跨批次按编号去重，图库全部不可用时仍能生成和缓存分类统计',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  const files=[{id:98,isMissing:true,isCorrupted:true},{id:99,isCorrupted:true},{id:5,isDeleted:true}]
  const api=createApi({handlers:{call},invoke:libraryReplies([...files,...files])},{},{files:()=>[...files,...files],progress(){}})
  const data=await api.insights()
  assert.deepEqual(data.skipped,{missing:1,corrupted:1,readFailed:0})
  assert.deepEqual([data.images,data.videos,data.missing],[0,0,2])
  assert.deepEqual(await api.insights(null,{cachedOnly:true}),data)
  const session=await call('begin',{key:'dedupe'})
  for(let i=0;i<2;i++)await run('gather',{session,items:[1,6,5,7,1].map(id=>({id}))})
  const summary=JSON.parse(await readChunks(await run('summary',{session})))
  assert.equal(summary.images,1)
  assert.deepEqual(summary.skipped,{missing:1,corrupted:0,readFailed:1})
  assert.deepEqual(summary.excludedIds,[6,5,7])
})

test('停止挂起的官方批量解码或元数据查询后可重试，迟到的成功和失败均不覆盖完整洞察',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  const file={...media.get(1),mediaSource:'game'}
  const decoded=worldId=>({results:[{id:1,ok:true,status:'ok',photo:{worldId,location:{x:1,y:2}}}]})
  let pending,world=1,progress
  const api=createApi({handlers:{call,callOther:async(plugin,method)=>{
    assert.equal(plugin,'nikki.decoder')
    assert.equal(method,'decode-many')
    if(pending?.kind!=='decoder')return decoded(world)
    pending.started.resolve()
    return pending.gate.promise
  }},invoke:async(name,{id})=>{
    if(name==='media:list')return {files:[file],nextCursor:null,hasMore:false}
    assert.equal(name,'media:get-metadata')
    assert.equal(id,file.id)
    if(pending?.kind!=='metadata')return null
    pending.started.resolve()
    return pending.gate.promise
  }},{},{files:()=>[file],progress:value=>{progress=value}})
  let latest=await api.insights()
  for(const kind of ['decoder','metadata'])for(const fail of [false,true]){
    const started=Promise.withResolvers(),gate=Promise.withResolvers()
    pending={kind,started,gate}
    const stopped=api.insights().then(()=> 'completed',e=>e.name)
    await started.promise
    api.cancel()
    try{
      assert.equal(await Promise.race([stopped,sleep(500,'waiting')]),'AbortError')
      assert.equal(progress,null)
      assert.deepEqual(await api.insights(null,{cachedOnly:true}),latest)
      pending=null
      world++
      latest=await api.insights()
      assert.equal(latest.worlds[0].key,String(world))
    }finally{
      if(fail)gate.reject(Error('旧请求超时'))
      else gate.resolve(kind==='decoder'?decoded(99):{exif:{Model:'旧查询'}})
      await stopped
    }
    await sleep(0)
    assert.deepEqual(await api.insights(null,{cachedOnly:true}),latest)
  }
})

test('取消首帧检查保留上一份完整洞察，之后可重试',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  let interrupt=false
  const api=createApi({handlers:{call:async(name,args)=>{
    const value=await call(name,args)
    if(interrupt&&name==='start'&&args.type==='gather')api.cancel()
    return value
  }},invoke:libraryReplies([media.get(3)])},{},{files:()=>[media.get(3)],progress(){}})
  const prior=await api.insights()
  interrupt=true
  await assert.rejects(api.insights(),{name:'AbortError'})
  assert.deepEqual(await api.insights(null,{cachedOnly:true}),prior)
  interrupt=false
  assert.equal((await api.insights()).images,1)
})

test('按需读取媒体信息时跳过视频、缺失和越界路径，扫描结果不回传路径',async()=>{
  const meta=await run('scan',{kind:'inspect',ids:[1,4,6,7]})
  assert.equal(meta[0].format,'png')
  assert.deepEqual(meta.slice(1).map(x=>x.failed),[true,true,true])
  assert.equal(meta[0].pages,1)
  assert.doesNotMatch(JSON.stringify(meta),/filePath|secret-user|蓝色/)
  await run('scan',{kind:'inspect',ids:Array(41).fill(1)},'error')
  const preview=await run('preview',{id:1})
  assert.equal(preview.pages,1)
})

test('智能扫描使用本地文件，返回指纹或检测框，不返回照片',async()=>{
  const result=await run('scan',{kind:'duplicate',ids:[1,2,4]})
  assert.match(result[0].digest,/^[0-9a-f]{64}$/)
  assert.notEqual(result[0].digest,result[1].digest)
  assert.equal(result[2].failed,true)
  assert.equal((await run('scan',{kind:'similar',ids:[1]}))[0].hash.length,16)
  assert.deepEqual((await run('scan',{kind:'faces',ids:[1]}))[0],{id:1,faces:[]})
  assert.deepEqual(await run('faces',{id:1}),{faces:[]})
})
test('重复和相似组逐张回收期间停止，不再发出下一次回收，正在提交的成功项可准确撤销',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  const {scanReview,trashReview,restoreReview}=await import('../src/ui/review.js')
  const files=[101,102,103,104].map(id=>({...media.get(1),id,fileSize:123}))
  for(const file of files)media.set(file.id,file)
  for(const kind of ['duplicate','similar']){
    const requested=[],restored=[],changes=[]
    const submitted=Promise.withResolvers(),answer=Promise.withResolvers()
    let progress
    const api=createApi({handlers:{call},invoke:async(name,{id,ids})=>{
      if(name==='media:get')return {...media.get(id)}
      if(name==='media:restore'){
        restored.push(...ids)
        media.get(ids[0]).isDeleted=false
        return {affected:1}
      }
      assert.equal(name,'media:trash')
      requested.push(...ids)
      if(requested.length===1)return {affected:0}
      submitted.resolve(progress)
      await answer.promise
      media.get(ids[0]).isDeleted=true
      return {affected:1}
    }},{},{progress:p=>{progress=p},confirm:async()=>true})
    const result=await scanReview(kind,files,api)
    const running=trashReview({result,files,api,selected:new Set([102,103,104]),patch:f=>changes.push(f.id)})
    const visible=await submitted.promise
    api.cancel()
    answer.resolve()
    const receipt=await running
    assert.deepEqual(requested,[102,103])
    assert.ok(visible?.label.includes('回收'))
    assert.equal(progress,null)
    assert.deepEqual(changes,[103])
    assert.deepEqual(receipt.ids,[103])
    assert.deepEqual([receipt.stopped,receipt.failed,receipt.remaining],[true,1,1])
    await restoreReview(api,receipt.ids,()=>{})
    assert.deepEqual(restored,[103])
  }
})

test('相似照片回收前核对原文件，保留图变色或候选图仅元数据变化均跳过整组',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  const {scanReview,trashReview}=await import('../src/ui/review.js')
  const picture=(background,comment)=>sharp({create:{width:32,height:32,channels:3,background}})
    .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><!--'+comment+'--></x:xmpmeta>')
    .png({compressionLevel:0}).toBuffer()
  const original=await picture('#400000','A')
  const files=[71,72].map(id=>{
    const fileName='相似复核'+id+'.png'
    samples.push(fileName)
    const file={...media.get(1),id,fileName,filePath:join(folder,fileName),fileSize:original.length,modifiedAt:'2026-04-01T00:00:00Z'}
    media.set(id,file)
    return file
  })
  const put=async(f,bytes)=>{
    assert.equal(bytes.length,original.length)
    await writeFile(f.filePath,bytes)
    await utimes(f.filePath,new Date(f.modifiedAt),new Date(f.modifiedAt))
  }
  const trashed=[]
  const api=createApi({handlers:{call},invoke:async(name,{id,ids})=>{
    if(name==='media:get')return {...media.get(id)}
    assert.equal(name,'media:trash')
    trashed.push(...ids)
    return {affected:1}
  }},{},{progress(){},confirm:async()=>true})
  for(const [i,changed] of [[0,await picture('#800000','A')],[1,await picture('#400000','B')],[0,'time'],[0,original]]){
    for(const f of files)await put(f,original)
    const result=await scanReview('similar',files,api)
    assert.equal(result.groups.length,1)
    if(changed==='time')await utimes(files[i].filePath,1000000000,1000000000)
    else await put(files[i],changed)
    const receipt=await trashReview({result,files,api,selected:new Set([72]),patch(){}})
    assert.deepEqual(trashed,changed===original?[72]:[])
    assert.deepEqual(receipt.ids,trashed)
    if(changed!==original)assert.match(receipt.errors.join(''),/跳过整组/)
  }
})
test('独立执行抠图与前景细化，成图保留透明度，调整轮廓后局部透明度变化',async()=>{
  const fileName='图形.png',filePath=join(folder,fileName)
  samples.push(fileName)
  await sharp(Buffer.from('<svg width="256" height="256"><rect width="256" height="256" fill="#abc"/><circle cx="130" cy="128" r="75" fill="#e34"/></svg>')).png().toFile(filePath)
  media.set(21,{...media.get(1),id:21,fileName,filePath})
  const auto=await run('segment',{id:21})
  assert.ok(auto.subject.length>=3)
  const refined=await run('refine',{id:21,params:{subject:auto.subject}})
  assert.ok(refined.subject.length>=3)
  const rect=(x,y,w,h)=>[{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}]
  const render=async params=>{
    const png=await readChunks(await run('render',{id:21,params:{...params,cutout:true},format:'png'}))
    return sharp(png).extractChannel('alpha').raw().toBuffer()
  }
  const alpha=await render(auto)
  assert.ok(alpha[0]<30&&alpha[128*256+128]>220)
  assert.ok(alpha.some(a=>a>30&&a<220))
  const edited=await render({...auto,subject:rect(.1,.1,.8,.25)})
  assert.equal(edited[128*256+128],0)
  assert.equal(edited[40*256+40],255)
  const hand=await render({subject:rect(.2,.2,.6,.6)})
  assert.ok(hand[0]===0&&hand[128*256+128]===255)
  await run('render',{id:21,params:{...auto,matte:{...auto.matte,data:'bad'},cutout:true}},'error')
})

test('在宿主尺寸未知时用真实 BMP 预览、取色、检测、抠图、试算和混合批量导出',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  const id=111,fileName='原片 100% 测试.bmp',filePath=join(folder,fileName)
  const source=join(folder,'BMP 参考.png')
  samples.push(fileName,'BMP 参考.png')
  await sharp(Buffer.from('<svg width="320" height="120"><rect width="320" height="120" fill="#abc"/><circle cx="160" cy="60" r="42" fill="#e34"/></svg>')).png().toFile(source)
  const {stdout}=await promisify(execFile)(ffmpeg,['-nostdin','-loglevel','error','-i',source,'-frames:v','1','-c:v','bmp','-f','image2pipe','pipe:1'],{encoding:'buffer',windowsHide:true})
  await writeFile(filePath,stdout)
  const file={...media.get(1),id,fileName,filePath,fileExt:'.bmp',width:null,height:null,fileSize:stdout.length}
  media.set(id,file)
  const saves=[]
  const api=createApi({handlers:{call},invoke:async(name,body)=>{
    if(name==='import:pick-directory')return {path:folder}
    assert.equal(name,'media:save-image')
    saves.push(body)
    return {cancelled:false}
  }},{},{progress(){},confirm:async()=> 'primary',toast(){}})
  const [meta]=await api.scanFiles('inspect',[file],'格式')
  assert.deepEqual([meta.format,meta.width,meta.height,meta.panorama],['bmp',320,120,'wide'])
  const preview=await api.preview({id,format:'png'})
  assert.equal(await api.sample({url:preview.url,x:.5,y:.5}),'#EE3344')
  const cropped=await api.preview({id,format:'jpeg',params:{crop:{x:0,y:0,w:.5,h:1},rotate:90}})
  assert.deepEqual([cropped.sourceWidth,cropped.sourceHeight,cropped.width,cropped.height],[320,120,120,160])
  assert.ok((await api.analyze(id)).histogram.length)
  assert.ok((await api.palette(id,5)).length)
  assert.ok((await api.scanFiles('similar',[file],'相似'))[0].hash)
  assert.deepEqual((await api.subjectAction('faces',id,{})).faces,[])
  const mask=await api.subjectAction('segment',id,{})
  const fine=await api.subjectAction('refine',id,mask)
  assert.ok(fine.subject.length>=3)
  const recipe={format:'png',params:{...mask,...fine,cutout:true,rotate:90,outline:3}}
  const estimate=await api.measure({id,...recipe})
  await api.exportFiles({files:[file,media.get(1)],individual:f=>f.id===id?recipe:
    {format:'webp',referenceId:id,params:{match:80,frame:'card',caption:'照片',watermark:'签名'}}})
  assert.deepEqual(saves.map(s=>s.mimeType),['image/png','image/webp'])
  const png=Buffer.from(saves[0].dataBase64,'base64')
  assert.equal(png.length,estimate.bytes)
  const metaOut=await sharp(png).metadata()
  assert.deepEqual([metaOut.width,metaOut.height,metaOut.hasAlpha],[120,320,true])
  const alpha=await sharp(png).extractChannel('alpha').raw().toBuffer()
  assert.ok(alpha.includes(0)&&alpha.includes(255))
  assert.deepEqual(await readFile(filePath),stdout)
})

test('独立草稿和套装支持分块、原子提交，保留历史并校验文件变化，清理缓存互不影响',async()=>{
  const {createStateStore,recordEdit,stepHistory}=await import('../src/ui/state.js')
  const store=createStateStore(call)
  const source=await store.readDraft(1)
  assert.equal(source.value,null)
  const {randomBytes}=await import('node:crypto')
  const data=randomBytes(1100000).toString('base64')
  let h={past:[],future:[],now:{params:{page:0,matte:{data}}}}
  for(let i=1;i<=70;i++)h=recordEdit(h,null,{params:{page:i,matte:{data}}})
  h=stepHistory(h,false)
  await store.saveDraft(1,source.signature,h)
  const outfits={rules:[],names:{1:'夏天'}}
  await store.saveOutfits(outfits)
  await call('clear')
  const {value,changed}=await createStateStore(call).readDraft(1)
  assert.equal(changed,false)
  assert.equal(value.now.params.page,69)
  assert.equal(value.now.params.matte.data,data)
  assert.equal(value.past.length,59)
  assert.equal(stepHistory(value,true).now.params.page,70)
  assert.equal((await store.readDraft(2)).value,null)
  const original=media.get(1)
  media.set(1,{...original,filePath:media.get(2).filePath})
  assert.equal((await store.readDraft(1)).changed,true)
  media.set(1,original)
  await assert.rejects(store.readDraft('../temp'))
  await store.discardDraft(1)
  assert.equal((await store.readDraft(1)).value,null)
  await store.saveDraft(2,(await store.readDraft(2)).signature,h)
  await store.clearDrafts()
  assert.equal((await store.readDraft(2)).value,null)
  assert.deepEqual(await store.loadOutfits(),outfits)
  assert.ok([...staged.keys()].every(k=>!k.startsWith('drafts/')))
})

test('视频选择文件夹分块导出，校验回读字节且不导入图库，释放后不留临时文件',async()=>{
  const count=imports.length
  const result=await run('video',{id:4,video:{crf:18},toLibrary:false})
  assert.equal(result.name,'录屏 01-压缩.mp4')
  assert.ok(result.bytes>384*1024)
  await assert.rejects(call('chunk',{token:result.token,offset:1}))
  const data=await readChunks(result)
  assert.equal(data.toString('ascii',4,8),'ftyp')
  await writeFile(join(folder,samples[4]),data)
  await encode(['-xerror','-i',join(folder,samples[4]),'-map','0:v:0','-map','0:a:0','-f','null','-'])
  assert.equal(imports.length,count)
  assert.equal((await ctx.files.list('temp')).length,0)
})
test('按每项配方导出不同格式，多帧顺序保存不同像素并补零命名',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  const outputs=[]
  const api=createApi({handlers:{call},invoke:async(name,payload)=>{
    if(name==='import:pick-directory')return {path:folder}
    assert.equal(name,'media:save-image')
    outputs.push(payload);return {cancelled:false}
  }},{},{files:()=>[...media.values()],progress(){},confirm:async config=>{assert.ok(!config.info,config.text);return 'primary'},toast(){}})
  await api.exportFiles({files:[media.get(1),media.get(2)],recipe:{format:'jpeg'},individual:async f=>({
    params:{maxEdge:f.id*40},format:f.id===1?'webp':'png'
  })})
  assert.deepEqual(outputs.map(x=>x.mimeType),['image/webp','image/png'])
  assert.deepEqual(await Promise.all(outputs.map(async x=>(await sharp(Buffer.from(x.dataBase64,'base64')).metadata()).width)),[40,80])
  const fileName='红蓝.gif',filePath=join(folder,fileName)
  samples.push(fileName)
  const pixels=Buffer.alloc(2*32*16*3)
  for(let n=0;n<32*16;n++){pixels[n*3]=255;pixels[(32*16+n)*3+2]=255}
  await sharp(pixels,{raw:{width:32,height:32,channels:3,pageHeight:16}}).gif({delay:[80,120]}).toFile(filePath)
  media.set(32,{...media.get(1),id:32,fileName,filePath})
  await api.exportFiles({files:[media.get(32)],recipe:{format:'png',params:{page:1}},allPages:2})
  assert.deepEqual(outputs.slice(2).map(x=>x.suggestedName),['红蓝-编辑-第001帧.png','红蓝-编辑-第002帧.png'])
  const pixel=async x=>[...(await sharp(Buffer.from(x.dataBase64,'base64')).raw().toBuffer()).slice(0,3)]
  assert.deepEqual(await pixel(outputs[2]),[255,0,0])
  assert.deepEqual(await pixel(outputs[3]),[0,0,255])
})

test('洞察只传统计所需信息，处理失效路径、游戏解码明确失败与空 EXIF 回退',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  media.set(52,{...media.get(1),id:52,filePath:join(folder,'已移走.jpg')})
  const files=[1,3,52].map(id=>({...media.get(id),mediaSource:'game',outfit:'郁金香'}))
  const api=createApi({handlers:{
    call:(name,payload)=>{
      if(name==='start'&&payload.type==='gather')assert.doesNotMatch(JSON.stringify(payload),/private-field|roleId|rawPayload/)
      return call(name,payload)
    },
    callOther:async()=>({results:[
      {id:1,status:'partial',photo:{place:'小镇',weather:0,roleId:'private-field',rawPayload:'x'.repeat(600000)}},
      {id:3,status:'invalid-input',code:'UID_NOT_FOUND',exif:{}},
      {id:52,status:'ok',photo:{worldId:1}}
    ]})
  },invoke:libraryReplies(files,{exif:{model:'实拍相机',makerNote:'private-field'}})}, {},
    {files:()=>files,progress(){}})
  const report=await api.insights()
  assert.deepEqual([report.images,report.gpsShots,report.gameShots,report.decodeFailed,report.missing],[2,1,1,1,1])
  assert.equal(report.skipped.missing,1)
  assert.deepEqual(report.outfits,[['郁金香',2]])
  assert.ok(report.devices.some(([name])=>name==='实拍相机'))
  assert.deepEqual(report.weather,[['天气 0',1]])
  assert.equal((await api.details(files[1])).exif.model,'实拍相机')
})
test('混合批量导出中，当前设置的页码不应让单帧照片失败',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  const outputs=[]
  const api=createApi({handlers:{call},invoke:async(name,payload)=>{
    if(name==='import:pick-directory')return {path:folder}
    outputs.push(payload);return {cancelled:false}
  }},{},{progress(){},confirm:async cfg=>{if(cfg.info)throw Error(cfg.text);return 'primary'},toast(){}})
  await api.exportFiles({files:[media.get(1),media.get(2)],recipe:{format:'png',params:{page:1,maxEdge:128}}})
  assert.equal(outputs.length,2)
})

test('草稿传输异常不会覆盖有效版本，重试与主动丢弃不受未完成的分块干扰',async()=>{
  const {createStateStore}=await import('../src/ui/state.js')
  const store=createStateStore(call)
  const {signature}=await store.readDraft(1)
  const history={past:[],future:[],now:{params:{page:0}}}
  await store.saveDraft(1,signature,history)
  const path='drafts/1.gz',original=Buffer.from(staged.get(path))
  const key={kind:'draft',id:1},bad=Buffer.from('broken data')
  await assert.rejects(call('stateWrite',{...key,bytes:bad.length,offset:0,data:bad.toString('base64')}))
  for(let i=0;i<6;i++)await assert.rejects(call('stateWrite',{...key,bytes:1000,offset:0,data:'AA=='}))
  assert.deepEqual(staged.get(path),original)
  const big=Buffer.alloc(384*1024)
  const token=await call('stateWrite',{...key,bytes:big.length+4,offset:0,data:big.toString('base64')})
  assert.deepEqual(staged.get(path),original)
  await store.discardDraft(1)
  await assert.rejects(call('stateWrite',{...key,token,bytes:big.length+4,offset:big.length,data:'YWJjZA=='}))
  assert.ok(!staged.has(path))
  store.schedule(1,signature,history,()=>{})
  await store.discardDraft(1)
  await store.flush(1)
  assert.ok(!staged.has(path))
  await store.saveDraft(1,signature,history)
  assert.equal((await store.readDraft(1)).value.now.params.page,0)
  await store.clearDrafts()
})
test('视频文件夹导出在完成第一个分块后停止，移除全部暂存片段',async()=>{
  const count=imports.length
  const writeBase64=ctx.files.writeBase64
  let interrupted=false
  ctx.files.writeBase64=async(path,data)=>{
    await writeBase64(path,data)
    if(path.endsWith('/0.part')){interrupted=true;hostCancel()}
  }
  try{
    await run('video',{id:4,toLibrary:false,video:{crf:18}},'cancelled')
    assert.equal(interrupted,true)
    assert.equal(imports.length,count)
    assert.deepEqual(await ctx.files.list('temp'),[])
  }finally{ctx.files.writeBase64=writeBase64}
})

test('模拟游戏载荷经公开接口贯通信息卡、世界足迹、地点回顾和真实 PNG 导出',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  const {photoCaption}=await import('../src/game.js')
  const photo={worldId:0,location:{x:0,y:28},place:'测试花园',weather:0,taken:{hour:0,minute:7},camera:{focalLength:35,aperture:'f/2.8'}}
  const f={...media.get(1),outfit:'夏装'}
  const api=createApi({handlers:{call,async callOther(plugin,method){
    assert.equal(plugin,'nikki.decoder')
    const record={id:1,photo,ok:true,status:'ok'}
    return method==='decode'?record:{results:[record]}
  }},invoke:libraryReplies([f])},{},{progress(){},files:()=>[f]})
  const data=await api.insights()
  assert.equal(data.gameShots,1)
  assert.equal(data.worlds[0].key,'0')
  assert.deepEqual(data.worlds[0].bins[0].slice(4),[1,0,28])
  assert.deepEqual(data.places[0].ids,[1])
  assert.equal(data.places[0].name,photo.place)
  assert.deepEqual(data.outfits,[['夏装',1]])
  const caption=photoCaption(await api.details(f))
  assert.match(caption,/测试花园.*00:07.*35 mm.*天气 0/)
  const render=async caption=>readChunks(await run('render',{id:1,format:'png',params:{frame:'card',caption}}))
  const copy=await render(caption)
  const meta=await sharp(copy).metadata()
  assert.equal(meta.format,'png')
  assert.equal(meta.exif,undefined)
  assert.ok(meta.height>240)
  assert.notDeepEqual(copy,await render(''))
})
test('当前设置与各自设置也适用于视频，用户取消选目录时不发起编码任务',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  const calls=[]
  let choice='primary'
  const api=createApi({handlers:{call:async(name,data)=>{
    if(name==='start'){calls.push(data.payload.video.crf);return {id:'x'}}
    if(name==='status')return {state:'done',value:{bytes:32,status:'imported'}}
  }}},{},{confirm:async()=>choice,progress(){},toast(){},refresh(){}})
  const options={video:true,files:[{id:4},{id:9}],recipe:{video:{crf:25}}}
  await api.exportFiles(options)
  await api.exportFiles({...options,individual:async f=>({video:{crf:f.id===4?18:32}})})
  choice='alternate'
  globalThis.showDirectoryPicker=async()=>{throw new DOMException('cancelled','AbortError')}
  try{await assert.rejects(api.exportFiles(options),{name:'AbortError'})}finally{delete globalThis.showDirectoryPicker}
  assert.deepEqual(calls,[25,25,18,32])
})

async function draftSource(id,format,pages) {
  const fileName='草稿-'+id+'.'+format,filePath=join(folder,fileName)
  if(!samples.includes(fileName))samples.push(fileName)
  const pixels=Buffer.alloc(pages*32*16*3)
  for(let n=0;n<pages*32*16;n++)pixels[3*n+Math.floor(n/(32*16))]=255
  const input=sharp(pixels,{raw:{width:32,height:16*pages,channels:3,pageHeight:16}})
  await writeFile(filePath,await input[format](format==='tiff'?{compression:'none'}:
    {lossless:true,delay:Array(pages).fill(100)}).toBuffer())
  const file={...media.get(1),id,fileName,filePath,fileExt:'.'+format}
  media.set(id,file)
  return file
}
const frameRecipe=page=>({format:'png',quality:91,params:{page,exposure:0.4,caption:'保留文字'}})
for(const [index,format] of ['gif','webp','tiff'].entries()){
  test(format+' 恢复时只修正越界帧，撤销、重做和再次打开均可预览',async()=>{
    const {createApi}=await import('../src/ui/api.js')
    const {restoreDraft}=await import('../src/ui/useDraftHistory.js')
    const {stepHistory}=await import('../src/ui/state.js')
    const api=createApi({handlers:{call}},{},{confirm:async()=> 'primary'})
    const id=110+index
    const file=await draftSource(id,format,3)
    const {signature}=await api.state.readDraft(id)
    await api.state.saveDraft(id,signature,{now:frameRecipe(2),past:[frameRecipe(2),frameRecipe(1)],future:[frameRecipe(2),frameRecipe(1)]})
    await draftSource(id,format,2)
    const restored=await restoreDraft(file,api)
    const expected={now:frameRecipe(0),past:[frameRecipe(0),frameRecipe(1)],future:[frameRecipe(0),frameRecipe(1)]}
    assert.deepEqual(restored.value,expected)
    assert.equal(restored.adjusted,true)
    for(const state of [restored.value,stepHistory(restored.value,false),stepHistory(restored.value,true)]){
      assert.equal((await api.preview({id,...state.now})).pages,2)
    }
    const saved=await api.state.readDraft(id)
    assert.equal(saved.changed,false)
    assert.deepEqual(saved.value,expected)
    const reopened=await restoreDraft(file,api)
    assert.ok(!reopened.adjusted)
    assert.deepEqual(reopened.value,expected)
  })
}

test('原文件变成单帧，已保存错误页码的旧草稿在各自设置批量导出时仍可修复',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  const {restoreDraft}=await import('../src/ui/useDraftHistory.js')
  const file=await draftSource(114,'gif',1)
  const outputs=[],notices=[]
  const api=createApi({handlers:{call},async invoke(name,payload){
    if(name==='import:pick-directory')return {path:folder}
    assert.equal(name,'media:save-image')
    outputs.push(payload)
    return {cancelled:false}
  }},{},{progress(){},confirm:async config=>{assert.ok(!config.info,config.text);return 'primary'},toast:message=>notices.push(message)})
  const {signature}=await api.state.readDraft(file.id)
  await api.state.saveDraft(file.id,signature,{now:frameRecipe(1),past:[frameRecipe(2)],future:[]})
  await api.exportFiles({files:[file,media.get(1)],individual:async (f,signal,adjusted)=>{
    if(f!==file)return frameRecipe(0)
    const draft=await restoreDraft(f,api,signal)
    if(draft.adjusted)adjusted()
    return draft.value.now
  }})
  assert.equal(outputs.length,2)
  assert.match(notices.join(''),/1.*首帧/)
  assert.deepEqual((await api.state.readDraft(file.id)).value,{now:frameRecipe(0),past:[frameRecipe(0)],future:[]})
  const meta=await sharp(Buffer.from(outputs[0].dataBase64,'base64')).metadata()
  assert.deepEqual([meta.format,meta.width,meta.height],['png',32,16])
})

test('拒绝恢复、检查失败或停止都保留旧草稿，明确丢弃才删除',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  const {restoreDraft}=await import('../src/ui/useDraftHistory.js')
  const file=await draftSource(115,'gif',3)
  const ac=new AbortController()
  let choice=false,stop=false
  const api=createApi({handlers:{call:async(name,payload)=>{
    if(stop&&name==='status')ac.abort()
    return call(name,payload)
  }}},{},{confirm:async()=>choice})
  const {signature}=await api.state.readDraft(file.id)
  const old={now:frameRecipe(2),past:[],future:[]}
  await api.state.saveDraft(file.id,signature,old)
  await writeFile(file.filePath,'damaged')
  const original=await api.state.readDraft(file.id)
  await assert.rejects(restoreDraft(file,api),{name:'AbortError'})
  assert.deepEqual(await api.state.readDraft(file.id),original)
  choice='primary'
  await assert.rejects(restoreDraft(file,api),/帧|图片/)
  assert.deepEqual(await api.state.readDraft(file.id),original)
  await draftSource(115,'gif',2)
  stop=true
  await assert.rejects(restoreDraft(file,api,ac.signal),{name:'AbortError'})
  assert.deepEqual((await api.state.readDraft(file.id)).value,old)
  assert.equal((await api.state.readDraft(file.id)).changed,true)
  choice='alternate'
  await restoreDraft(file,api)
  assert.equal((await api.state.readDraft(file.id)).value,null)
})

test('更新洞察直接分页重读图库，按最新状态去重并把恢复照片和本地套装交给回顾',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  const {effectiveFiles}=await import('../src/ui/review.js')
  const decorate=rows=>effectiveFiles(rows,{names:{1:'本地标注'}})
  let view=[{...media.get(1),isCorrupted:true},{...media.get(3),isMissing:true}]
  const cursor={id:1,sortValue:'2025-11-03T12:00:00'}
  const calls=[]
  const api=createApi({handlers:{call,callOther:async()=>({results:[]})},async invoke(name,args){
    if(name==='media:get-metadata')return null
    assert.equal(name,'media:list')
    assert.equal(args.mediaSource,'all')
    assert.equal(args.hideDuplicates,false)
    calls.push(args.cursor)
    if(!args.cursor)return {files:[media.get(1),media.get(5)],nextCursor:cursor,hasMore:true}
    assert.deepEqual(args.cursor,cursor)
    return {files:[media.get(1),media.get(3),media.get(6),{id:201,isCorrupted:true}],nextCursor:null,hasMore:false}
  }},{},{files:()=>decorate(view),decorate,publish:raw=>{view=raw},progress(){}})
  const data=await api.insights()
  assert.deepEqual([data.images,data.gpsShots,data.favorites],[2,1,1])
  assert.deepEqual(data.skipped,{missing:1,corrupted:1,readFailed:0})
  assert.deepEqual(data.outfits,[['本地标注',1]])
  assert.deepEqual(data.places[0].ids,[3])
  assert.deepEqual(view.map(f=>f.id),[1,3,6,201])
  assert.equal(view[0].outfit,undefined)
  assert.deepEqual(await api.insights(null,{cachedOnly:true}),data)
  assert.deepEqual(calls,[null,cursor])
})

test('图库翻页失败、重复游标、取消及迟到回复均不能覆盖完整洞察或图库',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  let view=[media.get(3)],mode='ok',hold,started
  const cursor={sortValue:'2026-01-01',id:1}
  const api=createApi({handlers:{call},async invoke(name,{cursor:after}){
    if(name==='media:get-metadata')return null
    assert.equal(name,'media:list')
    if(mode==='ok')return {files:[media.get(3)],nextCursor:null}
    if(!after||mode==='repeat')return {files:[media.get(2)],nextCursor:cursor}
    if(mode==='fail')throw Error('下一页读取失败')
    started.resolve()
    return hold.promise
  }},{},{files:()=>view,publish:raw=>{view=raw},progress(){}})
  let prior=await api.insights()
  mode='fail'
  await assert.rejects(api.insights(),/下一页读取失败/)
  mode='repeat'
  await assert.rejects(api.insights(),/分页/)
  assert.deepEqual(await api.insights(null,{cachedOnly:true}),prior)
  for(const lateError of [true,false]){
    mode='hold'
    hold=Promise.withResolvers()
    started=Promise.withResolvers()
    const stopped=api.insights().then(()=>'done',e=>e.name)
    await started.promise
    api.cancel()
    assert.equal(await Promise.race([stopped,sleep(500,'waiting')]),'AbortError')
    assert.deepEqual(await api.insights(null,{cachedOnly:true}),prior)
    mode='ok'
    prior=await api.insights()
    if(lateError)hold.reject(Error('过期分页请求'))
    else hold.resolve({files:[media.get(2)],nextCursor:null})
    await sleep(10)
    assert.deepEqual(view.map(f=>f.id),[3])
    assert.deepEqual(await api.insights(null,{cachedOnly:true}),prior)
  }
})

test('读取新报告的最后一块失败时，重新打开仍可读取上次完整洞察',async()=>{
  const {createApi}=await import('../src/ui/api.js')
  let files=[media.get(3)],broken=false
  const api=createApi({handlers:{call:async(name,payload)=>{
    if(broken&&name==='chunk')throw Error('结果读取失败')
    return call(name,payload)
  }},invoke:async name=>name==='media:list'?{files,nextCursor:null}:null},{},{files:()=>[media.get(3)],progress(){}})
  const prior=await api.insights()
  files=[{...media.get(2),mediaSource:'local_screenshot'},media.get(3)]
  broken=true
  await assert.rejects(api.insights(),/结果读取失败/)
  broken=false
  assert.deepEqual(await api.insights(null,{cachedOnly:true}),prior)
})

for(const phase of ['begin','gather','summary','chunk']){
  test('洞察等待 '+phase+' 时停止，可立即重试，迟到回复不会改写图库、进度或报告',async()=>{
    const {createApi}=await import('../src/ui/api.js')
    const started=Promise.withResolvers(),held=Promise.withResolvers()
    let pause=false,current=3,view=[media.get(3)],progress=null
    const api=createApi({handlers:{call:async(name,args)=>{
      const value=await call(name,args)
      if(pause&&(name===phase||(name==='start'&&args.type===phase))){
        pause=false
        started.resolve()
        await held.promise
      }
      return value
    }},invoke:async name=>name==='media:list'?{files:[{...media.get(current),mediaSource:'local_screenshot'}],nextCursor:null}:null},{},{
      files:()=>view,publish:rows=>{view=rows},progress:value=>{progress=value}
    })
    const prior=await api.insights()
    current=1
    pause=true
    const stopped=api.insights().then(()=>'done',e=>e.name)
    await started.promise
    api.cancel()
    let latest
    try{
      assert.equal(await Promise.race([stopped,sleep(500,'waiting')]),'AbortError')
      assert.equal(progress,null)
      assert.equal(view[0].id,3)
      assert.deepEqual(await api.insights(null,{cachedOnly:true}),prior)
      current=2
      latest=await api.insights()
    }finally{
      held.resolve()
      await stopped
    }
    await sleep(30)
    assert.equal(view[0].id,2)
    assert.equal(progress,null)
    assert.deepEqual(await api.insights(null,{cachedOnly:true}),latest)
    assert.equal((await ctx.files.list('insights')).length,2)
  })
}

test('多次中断大草稿分块保存后，旧版本完好，下一次正常保存无需等候过期',async()=>{
  const {createStateStore}=await import('../src/ui/state.js')
  const {randomBytes}=await import('node:crypto')
  let controller
  const store=createStateStore(async(name,args)=>{
    const result=await call(name,args)
    if(name==='stateWrite'&&typeof result==='string')controller.abort()
    return result
  })
  const {signature}=await store.readDraft(3)
  const original={now:{params:{page:0,exposure:1}},past:[],future:[]}
  await store.saveDraft(3,signature,original)
  const large={...original,now:{params:{page:0,matte:{data:randomBytes(410000).toString('base64')}}}}
  try{
    for(let i=0;i<4;i++){
      controller=new AbortController()
      await assert.rejects(store.saveDraft(3,signature,large,controller.signal),{name:'AbortError'})
    }
    assert.deepEqual((await store.readDraft(3)).value,original)
    const next={...original,now:{params:{page:0,exposure:2}}}
    await store.saveDraft(3,signature,next)
    assert.deepEqual((await store.readDraft(3)).value,next)
  }finally{await store.discardDraft(3)}
})

test('工作区与画廊同时统计，较早开始的结果迟到时保留较新报告',async()=>{
  const older=await call('begin',{key:'prior-view'})
  const newer=await call('begin',{key:'current-view'})
  const first=await run('summary',{session:newer,deferCache:true})
  const last=await run('summary',{session:older,deferCache:true})
  assert.ok(await call('commitSummary',{token:first.token}))
  await call('release',{token:first.token})
  await call('commitSummary',{token:last.token})
  await call('release',{token:last.token})
  const current=await call('cached',{key:'current-view'})
  assert.ok(current,'较早发起的任务不应替换另一窗口已经提交的结果')
  assert.equal(JSON.parse(await readChunks(current)).images,0)
  assert.equal(await call('cached',{key:'prior-view'}),null)
  assert.equal((await ctx.files.list('insights')).length,2)
})

test('工坊与报告走真实分块 RPC，拒绝错误文件类型，保留媒体来源，动图可另存和入库',async()=>{
  const upload=async(kind,buffer)=>call('transfer',{kind,bytes:buffer.length,data:buffer.toString('base64'),offset:0})
  const png=await sharp({create:{width:73,height:60,channels:4,background:'#87b0ff'}}).png().toBuffer()
  const token=await upload('art',png)
  assert.match(await run('art',{id:1,format:'jpeg',token,toLibrary:true},'error'),/格式/)
  const result=await run('art',{id:3,format:'png',token,toLibrary:true,label:'报告'})
  assert.equal(result.width,73)
  assert.equal(imports.at(-1).source,'local_screenshot')
  assert.match(imports.at(-1).fileName,/报告.*\.png$/)
  assert.deepEqual(imports.at(-1).data,png)
  assert.equal(await call('releaseTransfer',{token}),true)
  const info=await run('frames',{id:1})
  assert.deepEqual([info.pages,info.width,info.height],[1,320,240])
  const settings={sources:[{id:1},{id:3,params:{exposure:1}}],frames:[{source:0,page:0,delay:100},{source:1,page:0,delay:240}],options:{format:'webp',loop:2,width:160,height:120}}
  const sequence=await upload('sequence',Buffer.from(JSON.stringify(settings)))
  const reportCount=reports.length
  const preview=await run('animation',{token:sequence,toLibrary:false,previewOnly:true})
  await readChunks(preview)
  assert.equal(reports.length,reportCount,'动图预览不应触发已保存通知')
  const anim=await run('animation',{token:sequence,toLibrary:false})
  assert.match(anim.name,/\.webp$/)
  const meta=await sharp(await readChunks(anim)).metadata()
  assert.deepEqual([meta.pages,meta.delay,meta.loop],[2,[100,240],2])
  await run('animation',{token:sequence,toLibrary:true})
  assert.equal((await sharp(imports.at(-1).data).metadata()).pages,2)
  await call('releaseTransfer',{token:sequence})
  assert.ok(await run('animation',{token:sequence},'error'))
  assert.ok(![...staged.keys()].some(k=>k.startsWith('temp/')&&/\.(webp|png)$/.test(k)&&k.includes('工坊')))
})

test('备份等待已经开始的草稿落盘，读取同一份完整快照',async()=>{
  const {createStateStore}=await import('../src/ui/state.js')
  const {startingRecipe}=await import('../src/recipe.js')
  const {unzipSync}=await import('fflate')
  const {gunzipSync}=await import('node:zlib')
  const state=createStateStore(call)
  const {signature}=await state.readDraft(2)
  const before=ctx.files.writeBase64
  const writing=Promise.withResolvers(),continueWrite=Promise.withResolvers()
  ctx.files.writeBase64=async(path,data)=>{
    if(path==='drafts/2.gz'){writing.resolve();await continueWrite.promise}
    return before(path,data)
  }
  ctx.storage={get:async()=>null}
  try{
    const recipe=startingRecipe(media.get(2))
    const saving=state.saveDraft(2,signature,{past:[],future:[],now:recipe})
    await writing.promise
    const job=await start('backup',{})
    await sleep(65)
    const status=(await call('status',job)).state
    continueWrite.resolve()
    await saving
    const parts=unzipSync(await readChunks(await finish(job)))
    assert.equal(status,'running')
    assert.deepEqual(JSON.parse(gunzipSync(parts['drafts/2.gz'])).value.now,recipe)
  }finally{
    continueWrite.resolve()
    ctx.files.writeBase64=before
    delete ctx.storage
    await state.discardDraft(2)
  }
})
