// Run after both --preview-113 and --preview. Use the exact offline ZIPs tested
// on the desktop so a subsequent build cannot silently change the comparison.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,readFile,writeFile,realpath,mkdir,rm} from 'node:fs/promises'
import {tmpdir,cpus} from 'node:os'
import {join,dirname,basename} from 'node:path'
import {Worker} from 'node:worker_threads'
import {once} from 'node:events'
import {unzipSync} from 'fflate'
import sharp from 'sharp'
import {fixtures,measure} from './bench.mjs'

const json=async file=>JSON.parse(await readFile(file,'utf8'))
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const round=n=>Math.round(n*10)/10
function distribution(values){
  const sorted=values.slice().sort((a,b)=>a-b)
  const percentile=p=>sorted[Math.ceil(p*sorted.length)-1]
  return {n:sorted.length,median:round((percentile(.5)+sorted[Math.floor(sorted.length/2)])/2),p95:percentile(.95)}
}
function desktop(report){
  const {timings:{runs,frames,blank,shift,loading},version,sha256,jobs,overlap,externalRequests}=report
  assert.equal(report.pass,true)
  assert.equal(externalRequests.length,0)
  assert.ok(overlap?.inputs,'请先重新运行两个版本的离线预览测试')
  const times=(action,key)=>distribution(runs.flatMap(run=>run[action].map(item=>item[key])))
  return {version,sha256,open:report.open,frames,unreadySamples:blank,loadingSamples:loading,layoutChanges:shift,jobs,overlap,
    toneFirstMs:times('tone','first'),toneFinalMs:times('tone','settled'),
    sharpenFirstMs:times('detail','first'),sharpenFinalMs:times('detail','settled'),
    dragFeedback:runs.map(r=>r.continuous.feedback),dragFinalMs:distribution(runs.map(r=>r.continuous.tailMs))}
}

async function unpack(dir,{version,sha256}){
  assert.match(version,/^\d+\.\d+\.\d+$/)
  const zip=await readFile('release/meow.editor-'+version+'.zip')
  assert.equal(hash(zip),sha256,'ZIP 与桌面报告不匹配')
  const files=unzipSync(zip,{filter:entry=>/^dist\/(worker\.mjs|vendor\/(opencv\.cjs|ffmpeg\.exe)|node_modules\/.+)$/.test(entry.name)})
  for(const [name,data] of Object.entries(files)){
    assert.ok(!name.includes('\\')&&!name.includes(':')&&name.split('/').every(n=>n&&n!=='.'&&n!=='..'))
    const target=join(dir,version,name)
    await mkdir(dirname(target),{recursive:true})
    await writeFile(target,data)
  }
}

// Include alpha, all 256 channel levels, presets and local edits. Run this
// independently of timing so neither ZIP benefits from a warmed-up worker.
async function compareOutputs(dir,versions){
  const path=join(dir,'rgba.png')
  const data=Buffer.alloc(256*160*4)
  for(let i=0;i<data.length/4;i++)data.set([i&255,(i*31)&255,i>>8,(i*71)&255],4*i)
  await sharp(data,{raw:{width:256,height:160,channels:4}}).png().toFile(path)
  const polygon=[{x:.12,y:.2},{x:.9,y:.2},{x:.7,y:.85},{x:.35,y:.8}]
  const cases=[
    ...['film','fade','noir','sunset','teal','sakura','vivid','mist'].map(preset=>
      ['png',{preset,exposure:.4,contrast:23,temperature:-41,saturation:14}]),
    ['jpeg',{exposure:-1.8,sharpen:37,denoise:22,protect:polygon}],
    ['webp',{preset:'film',rotate:90,flipX:true,crop:{x:.25,y:.1,w:.6,h:.7}}],
    ['png',{cutout:true,subject:polygon,outline:6}],
    ['png',{frame:'glass',frameWidth:8,temperature:57}]
  ]
  const hashes=[]
  for(const version of versions){
    const worker=new Worker(join(dir,version,'dist','worker.mjs'))
    const digests={preview:createHash('sha256'),render:createHash('sha256')}
    try{
      let id=0
      for(const [format,params] of cases)for(const type of Object.keys(digests)){
        worker.postMessage({type,id:++id,data:{path,format,params,quality:87}})
        const [reply]=await once(worker,'message')
        assert.equal(reply.error,undefined)
        assert.equal(reply.value.format,format)
        digests[type].update(reply.value.buffer)
      }
      hashes.push({preview:digests.preview.digest('hex'),render:digests.render.digest('hex')})
    }finally{await worker.terminate()}
  }
  assert.deepEqual(hashes[1],hashes[0],'调色、选区或透明像素的编码结果发生变化')
  return {source:'256x160 RGBA gradient',recipes:cases.length,identicalBytes:true,sha256:hashes[0]}
}

const before=desktop(await json('reports/preview-113.json'))
const after=desktop(await json('reports/preview.json'))
const exporting=process.argv.includes('--exports')
const rounds=exporting?4:3
const packages={before,after}
const root=await realpath(tmpdir())
const dir=await mkdtemp(join(root,'meow-preview-comparison-'))
const environment={date:new Date().toISOString(),platform:process.platform+' '+process.arch,node:process.version,logicalProcessors:cpus().length}
const zip=({version,sha256})=>({version,sha256})
const report=exporting?{...environment,
  workerMethod:'Same local 8K JPEG and BMP as bench.mjs. Full resolution JPEG with film, exposure and sharpening. Four rounds in alternating ZIP order. New process per image. CPU and peak MiB sampled as in bench.mjs.',
  packages:{before:zip(before),after:zip(after)},worker:{}
}:{...environment,
  desktopMethod:'Isolated offline Electron, hero-01 1920x1080. One initial open per ZIP, then three editing runs per ZIP. First = click or input to first animation frame with a decoded image or a changed live filter. Final = selected exact image ready, including any transition. Unready samples count missing/incomplete image elements, not necessarily white pixels. Each drag sends 45 inputs. Actual screenshot pixels are checked separately in preview.json. The overlap test runs separately at 170 ms per input. Distinct worker PIDs sampled from this profile only are a lower bound.',
  workerMethod:'Same local 4K JPEG and BMP as bench.mjs, packaged worker in a fresh process per case. Alternate ZIP order across three rounds. Each 12-frame case changes exposure. Check SHA-256 of all encoded frames in sequence. CPU and peak MiB use the same sampling as bench.mjs.',
  desktop:packages,worker:{}}
try{
  await fixtures(dir,!exporting)
  await unpack(dir,before)
  await unpack(dir,after)
  for(const name of exporting?['export8k','bmpExport']:['preview4k','continuous','bmpPreview']){
    const samples={before:[],after:[]}
    for(let round=0;round<rounds;round++){
      for(const key of round%2?['after','before']:['before','after']){
        const version=packages[key].version
        const {scenario,...result}=await measure(name,dir,version)
        samples[key].push(result)
        console.log(name,version,round+1,result.elapsedMs+'ms',result.peakMiB+' MiB')
      }
    }
    const digest=samples.before[0].sha256
    assert.ok(digest)
    for(const record of [...samples.before,...samples.after])assert.equal(record.sha256,digest,name+' 最终图像字节不一致')
    const summary=items=>({medianMs:distribution(items.map(r=>r.elapsedMs)).median,
      medianPeakMiB:distribution(items.map(r=>r.peakMiB)).median,measurements:items})
    const old=summary(samples.before),current=summary(samples.after)
    report.worker[name]={before:old,after:current,elapsedChangePercent:round(100*(current.medianMs/old.medianMs-1)),identicalBytes:true}
  }
  if(!exporting){
    console.log('Desktop',report.desktop)
    report.parity=await compareOutputs(dir,[before.version,after.version])
    console.log('Preview and export parity',report.parity)
  }
  await writeFile(exporting?'reports/export-benchmark.json':'reports/preview-benchmark.json',JSON.stringify(report,null,2)+'\n')
}finally{
  const target=await realpath(dir)
  assert.ok(target===dir&&dirname(target)===root&&/^meow-preview-comparison-[A-Za-z0-9]{6}$/.test(basename(target)))
  await rm(target,{recursive:true,maxRetries:4,retryDelay:200})
}
