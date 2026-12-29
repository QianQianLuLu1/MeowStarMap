import {existsSync,readdirSync,statSync,realpathSync,mkdirSync,writeFileSync} from 'node:fs'
import {resolve,relative,join,basename,extname,sep} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {gamePhoto,photoCaption} from '../src/game.js'
import {aggregate} from '../src/engine/insights.mjs'
import {processImage} from '../src/engine/image.mjs'
import {testHost} from './test-host.mjs'

const client=testHost()
const decoder=join(client,'plugins/nikki-decoder-plugin/dist/background.js')
const assets=join(client,'out/renderer/assets')
const fixtures=resolve('tests/fixtures/game')
const project=realpathSync('.')
const files=[]
function collect(dir,bundled){
  if(!existsSync(dir))return
  const allowed=bundled?realpathSync(client):project
  if(!realpathSync(dir).startsWith(allowed+sep))throw Error('样片目录必须位于对应的项目内')
  for(const entry of readdirSync(dir,{withFileTypes:true})){
    const path=join(dir,entry.name)
    if(entry.isSymbolicLink())continue
    if(entry.isDirectory()&&!bundled)collect(path,false)
    if(!entry.isFile()||!(bundled?/^hero-0\d-.*\.jpg$/i:/\.(?:jpe?g|png|webp)$/i).test(entry.name))continue
    if(!realpathSync(path).startsWith(allowed+sep))continue
    const stat=statSync(path)
    files.push({id:files.length+1,filePath:path,fileType:'image',fileName:basename(path),fileExt:extname(path),fileSize:stat.size,
      mediaSource:'game',albumKey:'nikkiphotos_highquality',createdAt:stat.birthtime.toISOString(),modifiedAt:stat.mtime.toISOString()})
  }
}
collect(assets,true)
collect(fixtures,false)
if(!files.length||!existsSync(decoder))throw Error('请先准备本项目的隔离客户端及官方解码器')
const handlers={}
const {activate}=await import(pathToFileURL(decoder))
await activate({handlers:{register(name,fn){handlers[name]=fn}},log(){},library:{async get(id){return files[id-1]}},task:{onCancel(){},report(){}}})
const info=await handlers.info()
assert.equal(info.ok,true)
const rows=[]
for(let i=0;i<files.length;i+=12){
  let ids=files.slice(i,i+12).map(f=>f.id)
  const found=new Map()
  for(let retry=0;ids.length&&retry<3;retry++){
    const data=await handlers['decode-many']({ids})
    for(const r of data.results||[])found.set(r.id,r)
    ids=(data.pendingIds||data.summary?.pendingIds||[]).filter(x=>!found.has(x))
  }
  for(const file of files.slice(i,i+12)){
    const result=found.get(file.id)
    rows.push({file,decoded:gamePhoto(result?.photo),metadata:{exif:result?.exif},status:result?.status||'missing',code:result?.code})
  }
}
const report={decoder:info.decoderVersion,checked:rows.length,decoded:0,complete:0,statuses:{},samples:[]}
const summary=await aggregate(rows)
for(const {file,decoded,status,code} of rows){
  const {id}=file
  const entry={sample:id,source:relative(assets,file.filePath).startsWith('..')?'fixture':'bundled',status,code,decoded:!!decoded}
  report.statuses[status]=(report.statuses[status]||0)+1
  if(decoded){
    report.decoded++
    const single=await handlers.decode({id})
    const caption=photoCaption({photo:gamePhoto(single.photo)})
    entry.card=!!caption
    entry.footprint=summary.worlds.some(w=>w.bins.some(bin=>bin[4]===id))||
      (Number.isFinite(decoded.location?.x)&&Number.isFinite(decoded.location?.y)&&summary.worlds.some(w=>w.key===String(decoded.worldId)))
    entry.memory=summary.places.some(p=>p.key.startsWith('game:')&&p.ids.includes(id))
    if(caption){
      const out=await processImage({path:file.filePath,params:{frame:'card',caption},format:'png'})
      const meta=await sharp(out.buffer).metadata()
      entry.copy=meta.format==='png'&&out.bytes>0&&!meta.exif
    }
    if(entry.card&&entry.footprint&&entry.memory&&entry.copy)report.complete++
  }
  report.samples.push(entry)
}
assert.equal(summary.gameShots,report.decoded)
report.status=report.complete?'passed':report.decoded?'incomplete':'awaiting-valid-sample'
const reports=process.env.MEOW_EDITOR_REPORT_DIR||'reports'
mkdirSync(reports,{recursive:true})
writeFileSync(join(reports,'game-acceptance.json'),JSON.stringify(report,null,2)+'\n')
console.log({decoder:report.decoder,checked:report.checked,decoded:report.decoded,complete:report.complete,statuses:report.statuses,status:report.status})
if(process.argv.includes('--require-sample')&&!report.complete)process.exitCode=1
