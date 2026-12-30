import {validEffects} from '../effects.js'
import {validPortraits} from '../portrait.js'
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {stat} from 'node:fs/promises'
import {gzipSync,inflateSync} from 'node:zlib'
import {zipSync,unzipSync} from 'fflate'
import {validPrefs,migratePrefs,workKey} from '../preferences.js'
import {validOutput} from '../output.js'
import {parseProject} from '../studio.js'
import {readState} from './state.mjs'
import {exportsPath,progressRevision,sourceSignature} from './progress.mjs'
import {parseLibraryStyle} from '../templates.js'
import {hexColor,validHsl,validStyleField} from '../recipe.js'

const settings=[workKey,'roundSize','editor.palettes.v1','memories.stamps.v1']
const MiB=1024**2
export const maxArchive=256*MiB
const hash=b=>createHash('sha256').update(b).digest('hex')
const isId=n=>Number.isSafeInteger(n)&&n>0
const stateRE=/^(?:drafts\/([1-9]\d*)|state\/(outfits|studio|styles|exports))\.gz$/
const assert=(ok,msg='备份文件格式无效或校验失败')=>{if(!ok)throw Error(msg)}
const bytes=x=>Buffer.from(JSON.stringify(x))
const validSHA=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const read=async(ctx,path)=>Buffer.from(await ctx.files.readBase64(path),'base64')
const get=async(ctx,path)=>await ctx.files.stat(path)?await read(ctx,path):null
const write=(ctx,path,buffer)=>ctx.files.writeBase64(path,buffer.toString('base64'))
const validList=(a,p)=>Array.isArray(a)&&a.every(p)
function checkSettings(data){
  assert(data&&typeof data==='object'&&!Array.isArray(data))
  for(const [k,v] of Object.entries(data)){
    assert(settings.includes(k))
    if(k===workKey)assert(validPrefs(migratePrefs(v)))
    if(k==='roundSize')assert(isId(v)&&v<=100)
    if(k==='editor.palettes.v1')assert(validList(v,a=>validList(a,hexColor)&&a.length>0&&a.length<=10))
    if(k==='memories.stamps.v1')assert(validList(v,x=>typeof x==='string'&&x.length<512))
  }
}
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const keys=(x,allowed)=>object(x)&&Object.keys(x).every(k=>allowed.includes(k))
const range=(x,lo=0,hi=1)=>Number.isFinite(x)&&x>=lo&&x<=hi
const page=x=>Number.isSafeInteger(x)&&range(x,0,100000)
const at=(a,i)=>Number.isSafeInteger(i)&&i>=0&&i<a.length
const coords=a=>Array.isArray(a)&&a.length<=80000&&a.length%2===0&&a.every(x=>range(x))
const contour=a=>validList(a,pt=>range(pt?.x)&&range(pt?.y))&&a.length<=8192
function checkGeometry(p){
  assert(object(p)&&(p.page==null||page(p.page))&&(p.rotate==null||[0,90,180,270].includes(p.rotate)))
  for(const k of ['flipX','flipY'])if(k in p)assert(typeof p[k]==='boolean')
  const c=p.crop
  if(c!=null)assert(range(c.x)&&range(c.y)&&range(c.w)&&range(c.h)&&c.w>0&&c.h>0&&c.x+c.w<=1.000001&&c.y+c.h<=1.000001)
}
function checkAssets({masks,assets=[]}){
  for(const mask of masks){
    assert(typeof mask==='string'&&mask.length<=180000)
    assert(inflateSync(Buffer.from(mask,'base64'),{maxOutputLength:320*320}).length===320*320)
  }
  assert(Array.isArray(assets))
  for(const strokes of assets){
    assert(Array.isArray(strokes)&&strokes.length<=4096)
    for(const s of strokes)assert(keys(s,['points','size','erase'])&&coords(s.points)&&s.points.length>=2&&
      range(s.size,0,100)&&s.size>0&&typeof s.erase==='boolean')
  }
}
function checkLayers(p,{assets=[],masks}){
  if(p.matte!=null)assert(at(masks,p.matte.data)&&contour(p.matte.base))
  for(const k of ['subject','protect'])if(k in p)assert(contour(p[k]))
  const {local=[],erasures=[]}=p
  assert(Array.isArray(local)&&local.length<=32&&Array.isArray(erasures)&&erasures.length<=64)
  for(const op of erasures)assert(keys(op,['page','strokeId'])&&page(op.page)&&at(assets,op.strokeId)&&assets[op.strokeId].length)
  const seen=new Set()
  for(const m of local){
    assert(keys(m,['id','name','type','page','strokeId','feather','opacity','edits','hidden','invert','line','points','basis','matte']))
    assert(typeof m.id==='string'&&m.id.length>0&&!seen.has(m.id)&&typeof m.name==='string'&&m.name.length<=120)
    seen.add(m.id)
    assert(['brush','polygon','linear','radial','subject'].includes(m.type)&&page(m.page)&&at(assets,m.strokeId))
    assert(range(m.feather,0,100)&&range(m.opacity,0,100))
    for(const k of ['hidden','invert'])if(k in m)assert(typeof m[k]==='boolean')
    if(m.type==='subject'){
      assert(at(masks,m.matte?.data))
      checkGeometry(m.basis)
    }else assert(m.matte==null)
    if(m.points!=null)assert(coords(m.points)&&m.type==='polygon')
    if(m.line!=null)assert(coords(m.line)&&m.line.length===4&&['linear','radial'].includes(m.type))
    assert(keys(m.edits,['exposure','contrast','saturation','temperature','hsl']))
    for(const [k,v] of Object.entries(m.edits))assert(k==='hsl'?validHsl(v):k==='exposure'?range(v,-3,3):range(v,-100,100))
  }
}
const draftFields=new Set(['effects','portraits','page','rotate','flipX','flipY','crop','local','erasures','subject','protect','matte',
  'cutout','caption','targetColors','match','matchLight','matchSkin','maxEdge','output'])
function checkRecipe(r,v){
  assert(keys(r,['params','format','quality','referenceId','video'])&&(r.referenceId==null||isId(r.referenceId)))
  const p=r.params
  checkGeometry(p)
  checkLayers(p,v)
  if('effects' in p)assert(validEffects(p.effects))
  if('portraits' in p)assert(validPortraits(p.portraits))
  for(const [k,x] of Object.entries(p))if(!draftFields.has(k))assert(validStyleField(k,x))
  if('cutout' in p)assert(typeof p.cutout==='boolean')
  if('caption' in p)assert(typeof p.caption==='string'&&p.caption.length<=160)
  if('targetColors' in p)assert(validList(p.targetColors,hexColor)&&p.targetColors.length<=10)
  for(const k of ['matchLight','matchSkin'])if(k in p)assert(typeof p[k]==='boolean')
  if('match' in p)assert(range(p.match,0,100))
  assert(validOutput(p.output))
  if('maxEdge' in p)assert(range(p.maxEdge,0,16384))
  if('format' in r)assert(['jpeg','png','webp'].includes(r.format))
  if('quality' in r)assert(range(r.quality,1,100))
  if('video' in r){
    const o=r.video
    assert(keys(o,['height','crf','audio'])&&[0,720,1080,2160].includes(o.height)&&range(o.crf,18,35)&&typeof o.audio==='boolean')
  }
}
function checkDoc(path,buffer){
  const [,id,kind]=stateRE.exec(path)||[]
  assert(id?isId(+id):!!kind)
  const doc=readState(buffer,kind||'draft'),v=doc.value
  if(id){
    checkAssets(v)
    for(const r of [v.now,...v.past,...v.future])checkRecipe(r,v)
  }
  if(kind==='styles')for(const row of v)parseLibraryStyle(row)
  if(kind==='outfits'){
    assert(validList(v.rules,r=>typeof r?.match==='string'&&typeof r.name==='string'))
    for(const [id,label] of Object.entries(v.names))assert(isId(+id)&&typeof label==='string')
  }
  if(kind==='studio')for(const row of v)parseProject(row)
  if(kind==='styles'||kind==='studio')assert(new Set(v.map(r=>r.id)).size===v.length)
  return doc
}
function mediaRefs(path,doc,refs){
  const id=stateRE.exec(path)[1]
  const v=doc.value
  if(id){
    refs.add(+id)
    for(const r of [v.now,...v.past,...v.future])if(r.referenceId)refs.add(r.referenceId)
  }else if(path===exportsPath){
    for(const row of v)refs.add(row.id)
  }else if(path==='state/outfits.gz'){
    for(const key of Object.keys(v.names))refs.add(+key)
  }else if(path==='state/studio.gz'){
    for(const row of v){
      for(const key of row.ids)refs.add(key)
      for(const mark of row.marks||[])if(mark.imageId)refs.add(mark.imageId)
    }
  }
}
async function fingerprint(f,signal){
  assert(f&&!f.isDeleted&&!f.deleted&&!f.isMissing&&!f.isCorrupted,'媒体文件不可用')
  const snapshot=async()=>{
    const {size,ino,mtimeMs}=await stat(f.filePath)
    return {size,signature:[size,mtimeMs,ino,f.sha256||''].join('|')}
  }
  const start=await snapshot()
  const digest=createHash('sha256')
  for await(const chunk of createReadStream(f.filePath,{signal}))digest.update(chunk)
  assert(start.signature===(await snapshot()).signature,'文件在读取期间有变化，请重试')
  return {...start,digest:digest.digest('hex')}
}
export async function createArchive(ctx,signal,progress=()=>{}){
  const parts={},prefs={},index={},refs=new Set(),media=[],signatures=new Map()
  let used=0
  const paths=['state/outfits.gz','state/styles.gz','state/studio.gz']
  for(const f of await ctx.files.list('drafts'))if(/^drafts\/[1-9]\d*\.gz$/.test(f.path))paths.push(f.path)
  paths.push(exportsPath)
  for(const path of paths){
    signal?.throwIfAborted()
    let buffer=await get(ctx,path)
    if(!buffer)continue
    const doc=checkDoc(path,buffer)
    if(path===exportsPath){
      const rows=[]
      for(const row of doc.value){
        signal?.throwIfAborted()
        const file=await ctx.library.get(row.id)
        if(!file||file.deleted||file.isDeleted||file.isMissing||file.isCorrupted)continue
        const signature=await sourceSignature(file).catch(()=>null)
        if(signature&&hash(signature)===row.signature)rows.push(row)
      }
      if(!rows.length)continue
      doc.value=rows
      buffer=gzipSync(bytes(doc))
      assert(buffer.length<=8*MiB,'导出记录超过单份 8 MiB 限制')
    }
    mediaRefs(path,doc,refs)
    if(doc.signature&&path.startsWith('drafts/'))signatures.set(+stateRE.exec(path)[1],doc.signature)
    used+=buffer.length
    assert(used<maxArchive,'备份数据超过 256 MiB')
    parts[path]=buffer
    index[path]=hash(buffer)
  }
  for(const k of settings){
    const v=await ctx.storage.get(k)
    if(v!=null)prefs[k]=v
  }
  checkSettings(prefs)
  for(const id of [...refs].sort((a,b)=>a-b)){
    signal?.throwIfAborted()
    const f=await ctx.library.get(id)
    const info={id,name:f?.fileName||'原编号 '+id,type:f?.fileType||'image'}
    try{
      const {size,digest,signature}=await fingerprint(f,signal)
      if(!signatures.has(id)||signatures.get(id)===signature)Object.assign(info,{size,digest})
      else info.missing=true
    }catch{signal?.throwIfAborted();info.missing=true}
    media.push(info)
    progress(media.length,refs.size)
  }
  assert(media.length<=100000,'备份关联的媒体过多')
  const manifest=bytes({format:'meow.editor',v:1,createdAt:Date.now(),media,index,prefs})
  assert(manifest.length<=8*MiB,'备份目录过大')
  const archive=Buffer.from(zipSync({...parts,'manifest.json':manifest,'manifest.sha256':Buffer.from(hash(manifest))},{level:0}))
  assert(archive.length<=maxArchive,'备份数据超过 256 MiB')
  return archive
}
function unpack(data){
  assert(data?.length&&data.length<=maxArchive)
  const names=new Set()
  let total=0
  // State entries already use gzip. Accept only stored ZIP entries and bounded gzip documents.
  const files=unzipSync(data,{filter:({name,size,originalSize,compression})=>{
    assert(stateRE.test(name)||['manifest.json','manifest.sha256'].includes(name))
    total+=originalSize
    assert(compression===0&&size===originalSize&&size<=8*MiB&&total<=maxArchive&&!names.has(name))
    names.add(name)
    return true
  }})
  const manifest=files['manifest.json']
  assert(manifest&&files['manifest.sha256']&&hash(manifest)===Buffer.from(files['manifest.sha256']).toString())
  const meta=JSON.parse(Buffer.from(manifest))
  assert(keys(meta,['format','v','createdAt','media','index','prefs'])&&meta.format==='meow.editor'&&meta.v===1&&isId(meta.createdAt))
  assert(Array.isArray(meta.media)&&meta.media.length<=100000&&object(meta.index)&&names.size===Object.keys(meta.index).length+2)
  checkSettings(meta.prefs)
  const refs=new Set(),seen=new Set()
  for(const [path,digest] of Object.entries(meta.index)){
    assert(stateRE.test(path)&&files[path]&&hash(files[path])===digest)
    mediaRefs(path,checkDoc(path,files[path]),refs)
  }
  for(const m of meta.media){
    assert(keys(m,['id','name','type','missing','size','digest'])&&isId(m.id)&&refs.has(m.id)&&!seen.has(m.id))
    assert(typeof m.name==='string'&&m.name.length>0&&m.name.length<=512&&!/[\\/\p{Cc}]/u.test(m.name)&&['image','video'].includes(m.type))
    assert(m.missing===true?m.size==null&&m.digest==null:validSHA(m.digest)&&Number.isSafeInteger(m.size)&&m.size>=0)
    seen.add(m.id)
  }
  assert(seen.size===refs.size)
  return {...meta,files}
}
export async function inspectArchive(ctx,archive,signal,progress=()=>{}){
  const {media,index,prefs,createdAt,files}=unpack(archive)
  const sizes=new Set(media.filter(m=>!m.missing).map(m=>m.size)),candidates=new Map(),seen=new Set(),byDigest=new Map()
  let cursor
  if(sizes.size)do{
    signal?.throwIfAborted()
    const page=await ctx.library.list({limit:500,cursor})
    for(const f of page.items)if(!f.deleted&&!f.isDeleted&&!f.isMissing&&!f.isCorrupted&&
      (sizes.has(f.fileSize)||!f.fileSize))candidates.set(f.id,f)
    cursor=page.nextCursor
    if(cursor){const key=JSON.stringify(cursor);assert(!seen.has(key),'图库分页异常');seen.add(key)}
  }while(cursor)
  let n=0
  for(const f of candidates.values()){
    signal?.throwIfAborted()
    try{
      const {digest}=await fingerprint(f,signal)
      const key=f.fileType+':'+digest
      if(!byDigest.has(key))byDigest.set(key,[])
      byDigest.get(key).push(f.id)
    }catch{signal?.throwIfAborted()}
    progress(++n,candidates.size)
  }
  const refs=[],duplicates=new Set(),digests=new Set(),conflicts=[],groups=[],groupIds=new Map()
  const matchKey=m=>m.type+':'+m.digest
  for(const m of media){
    const key=matchKey(m)
    if(digests.has(key))duplicates.add(key)
    digests.add(key)
  }
  let existing={}
  const incoming=files['state/outfits.gz']?readState(files['state/outfits.gz'],'outfits').value.names:{}
  const exportedIds=buffer=>new Set(buffer?readState(buffer,'exports').value.map(r=>r.id):[])
  const exported=exportedIds(files[exportsPath])
  const localExports=exported.size?[...exportedIds(await get(ctx,exportsPath))]:[]
  const current=await get(ctx,'state/outfits.gz')
  if(current)existing=readState(current,'outfits').value.names
  // Send one candidate list per content group, even if both libraries contain many copies.
  const drafts=[]
  if(Object.keys(index).some(k=>k.startsWith('drafts/'))){
    for(const f of await ctx.files.list('drafts')){
      const id=stateRE.exec(f.path)?.[1]
      if(id)drafts.push(+id)
    }
  }
  for(const m of media){
    const key=matchKey(m),choices=byDigest.get(key)||[]
    const target=choices.length===1&&!duplicates.has(key)?choices[0]:null
    if(!target&&choices.length&&!groupIds.has(key)){
      groupIds.set(key,groups.length)
      groups.push(choices)
    }
    const hasDraft=!!index['drafts/'+m.id+'.gz']
    refs.push({id:m.id,name:m.name,type:m.type,target,group:groupIds.get(key),
      hasDraft,hasOutfit:!!incoming[m.id],hasExport:exported.has(m.id),missing:m.missing})
  }
  for(const kind of ['studio','styles']){
    const path='state/'+kind+'.gz'
    if(!files[path])continue
    const old=await get(ctx,path)
    if(!old)continue
    const existingIds=new Set(readState(old,kind).value.map(i=>i.id))
    for(const row of readState(files[path],kind).value)if(existingIds.has(row.id))conflicts.push(row.name+' · '+(kind==='studio'?'工坊':'预设'))
  }
  const labels={[workKey]:'工作台与滤镜收藏',roundSize:'每组整理数量','editor.palettes.v1':'收藏色卡','memories.stamps.v1':'地点集邮'}
  for(const k of Object.keys(prefs))if(await ctx.storage.get(k)!=null)conflicts.push(labels[k])
  return {createdAt,refs,groups,conflicts,drafts,localExports,outfits:Object.keys(existing).map(Number),counts:{exports:exported.size,drafts:refs.filter(x=>x.hasDraft).length,settings:Object.keys(prefs).length,
    styles:files['state/styles.gz']?readState(files['state/styles.gz'],'styles').value.length:0,
    studio:files['state/studio.gz']?readState(files['state/studio.gz'],'studio').value.length:0}}
}
const journal='state/restore/pending.json'
export async function recoverRestore(ctx){
  if(!await ctx.files.stat(journal))return
  const {records,prefs}=JSON.parse(await read(ctx,journal))
  for(const [path,snapshot] of records){
    assert(stateRE.test(path))
    if(snapshot)await write(ctx,path,await read(ctx,snapshot))
    else if(await ctx.files.stat(path))await ctx.files.remove(path)
  }
  for(const [k,v] of Object.entries(prefs))if(settings.includes(k)){
    if(v==null)await ctx.storage.remove(k)
    else await ctx.storage.set(k,v)
  }
  await ctx.files.remove('state/restore')
}
const merge=(a,b,id,overwrite)=>{
  const all=new Map(a.map(r=>[id(r),r]))
  for(const x of b)if(overwrite||!all.has(id(x)))all.set(id(x),x)
  return [...all.values()]
}
export async function restoreArchive(ctx,archive,{links,overwrite=false},signal,progress=()=>{},commit=()=>{}){
  const {media,index,prefs,files}=unpack(archive)
  const ids=new Map(links),mapping=new Map(),used=new Set(),changes=[],before={},after={},skipped=[]
  assert(validList(links,p=>Array.isArray(p)&&isId(p[0])&&isId(p[1]))&&ids.size===links.length)
  for(const m of media){
    signal?.throwIfAborted()
    const id=ids.get(m.id)
    if(!id){skipped.push(m.name+' · 未关联');continue}
    assert(!used.has(id),'同一文件不能重复关联')
    const f=await ctx.library.get(id)
    const verified=await fingerprint(f,signal)
    assert(m.type===f.fileType&&(m.missing||m.digest===verified.digest),'目标文件内容不一致，未进行恢复')
    mapping.set(m.id,{id,signature:verified.signature,oldName:m.name,fileName:f.fileName});used.add(id)
    progress(mapping.size,links.length)
  }
  assert(mapping.size===ids.size)
  const revisions=new Map()
  for(const path of Object.keys(index).sort((a,b)=>Number(a===exportsPath)-Number(b===exportsPath))){
    const doc=checkDoc(path,files[path]),value=doc.value
    const [,id,kind]=stateRE.exec(path)
    const target=id?mapping.get(+id):null
    if(id&&!target)continue
    const dest=id?'drafts/'+target.id+'.gz':path
    const old=await get(ctx,dest)
    if(id){
      if(!overwrite&&old){skipped.push('草稿 '+target.id+' · 已存在');continue}
      const previous=files[exportsPath]&&progressRevision(value,{fileName:target.oldName})
      let missing=false
      for(const r of [value.now,...value.past,...value.future]){
        if(!r.referenceId)continue
        if(!mapping.has(r.referenceId)){missing=true;break}
        r.referenceId=mapping.get(r.referenceId).id
      }
      if(missing){skipped.push('草稿 '+id+' · 参考图片未关联');continue}
      doc.signature=target.signature
      if(previous)revisions.set(+id,{previous,next:progressRevision(value,{fileName:target.fileName})})
    }else{
      const local=old?readState(old,kind).value:null
      if(kind==='exports'){
        const rows=[]
        for(const row of value){
          const match=mapping.get(row.id)
          if(!match)continue
          const change=revisions.get(row.id)
          rows.push({id:match.id,signature:hash(match.signature),
            revision:change?.previous===row.revision?change.next:row.revision})
        }
        if(!rows.length)continue
        doc.value=merge(local||[],rows,r=>r.id,overwrite)
      }else if(kind==='outfits'){
        const incoming={}
        for(const [id,label] of Object.entries(value.names))if(mapping.has(+id))incoming[mapping.get(+id).id]=label
        const names=local?.names||{}
        value.names=overwrite?{...names,...incoming}:{...incoming,...names}
        value.rules=merge(local?.rules||[],value.rules,x=>JSON.stringify([x.match,x.field,x.name]),false)
      }else{
        const rows=kind==='styles'?value:value.filter(row=>{
          const refs=[...row.ids,...(row.marks||[]).map(r=>r.imageId).filter(Boolean)]
          if(refs.some(ref=>!mapping.has(ref))){skipped.push(row.name+' · 素材未关联');return false}
          row.ids=row.ids.map(k=>mapping.get(k).id)
          for(const mark of row.marks||[])if(mark.imageId)mark.imageId=mapping.get(mark.imageId).id
          return true
        })
        doc.value=merge(local||[],rows,r=>r.id,overwrite)
      }
    }
    const data=gzipSync(bytes(doc))
    assert(data.length<=8*MiB,'合并后数据超出单份 8 MiB 限制')
    checkDoc(dest,data)
    changes.push({dest,data,old})
  }
  for(const [k,v] of Object.entries(prefs)){
    const old=await ctx.storage.get(k)
    if(old!=null&&!overwrite&&(k==='roundSize'||k===workKey))continue
    before[k]=old??null
    after[k]=!overwrite&&Array.isArray(old)?merge(old,v,x=>JSON.stringify(x),false):v
  }
  const records=[]
  signal?.throwIfAborted()
  await recoverRestore(ctx)
  try{
    for(const [i,{dest,old}] of changes.entries()){
      signal?.throwIfAborted()
      const snapshot=old?'state/restore/'+i+'.bak':null
      if(old)await write(ctx,snapshot,old)
      records.push([dest,snapshot])
    }
    await write(ctx,journal,bytes({records,prefs:before}))
    for(const {dest,data} of changes){
      signal?.throwIfAborted()
      await write(ctx,dest,data)
    }
    for(const [k,v] of Object.entries(after)){
      signal?.throwIfAborted()
      await ctx.storage.set(k,v)
    }
    signal?.throwIfAborted()
    commit()
    await ctx.files.remove(journal)
  }catch(e){
    try{await recoverRestore(ctx)}catch{throw Error('恢复未完成，重启插件后将继续回滚')}
    throw e
  }finally{
    if(!await ctx.files.stat(journal))await ctx.files.remove('state/restore').catch(()=>{})
  }
  return {updated:changes.length,settings:Object.keys(after).length,skipped}
}
