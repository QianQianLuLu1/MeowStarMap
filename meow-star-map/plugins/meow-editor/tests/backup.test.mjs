import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
import {zipSync,unzipSync} from 'fflate'
import {createArchive,inspectArchive,restoreArchive,recoverRestore} from '../src/engine/archive.mjs'
import {newProject,addMark} from '../src/studio.js'
import {fileURLToPath} from 'node:url'
const src=fileURLToPath(new URL('./backup.test.mjs',import.meta.url))
const reference=fileURLToPath(new URL('./collections.test.mjs',import.meta.url))
const encode=value=>gzipSync(JSON.stringify({v:1,value})).toString('base64')
const decode=b=>JSON.parse(gunzipSync(Buffer.from(b,'base64'))).value
function context(ids=[1,2]){
  const files=new Map(),prefs=new Map(),images=ids.map((id,i)=>({id,fileName:'改名'+id+'.jpg',filePath:i%2?reference:src,fileType:'image'}))
  const ctx={
    files:{
      list:async path=>[...files.keys()].filter(k=>k.startsWith(path+'/')).map(k=>({name:k.slice(path.length+1),path:k})),
      readBase64:async k=>files.get(k),stat:async k=>files.has(k),writeBase64:async(k,v)=>files.set(k,v),
      remove:async k=>{for(const p of files.keys())if(p===k||p.startsWith(k+'/'))files.delete(p)}
    },
    storage:{get:async k=>prefs.get(k)??null,set:async(k,v)=>prefs.set(k,v),remove:async k=>prefs.delete(k)},
    library:{list:async()=>({items:images,nextCursor:null}),get:async id=>images.find(x=>x.id===id)}
  }
  return {ctx,prefs,files}
}
async function fixture(){
  const {ctx,prefs,files}=context()
  prefs.set('roundSize',50)
  prefs.set('secret-key','不可导出')
  files.set('state/outfits.gz',encode({rules:[],names:{1:'花园'}}))
  files.set('drafts/1.gz',encode({now:{params:{exposure:1},referenceId:2},masks:[],past:[],future:[]}))
  files.set('state/studio.gz',encode([{...addMark(newProject('photo',[1,2]),'image',2),id:'p1',name:'作品'}]))
  return createArchive(ctx)
}
test('跨机备份排除原图、路径与其他存储，重新关联编号、参考图片、套装及工坊水印',async()=>{
  const data=await fixture()
  const map=unzipSync(data)
  assert.ok(!data.includes('不可导出')&&!data.includes(src))
  assert.deepEqual(Object.keys(map).sort(),['drafts/1.gz','manifest.json','manifest.sha256','state/outfits.gz','state/studio.gz'])
  const {ctx,prefs,files}=context([45,23])
  prefs.set('roundSize',8)
  const preview=await inspectArchive(ctx,data)
  assert.equal(preview.refs[0].target,45)
  assert.equal(files.size,0)
  await restoreArchive(ctx,data,{links:preview.refs.map(r=>[r.id,r.target])})
  assert.equal(prefs.get('roundSize'),8)
  assert.equal(decode(files.get('drafts/45.gz')).now.referenceId,23)
  assert.deepEqual(decode(files.get('state/outfits.gz')).names,{45:'花园'})
  const [project]=decode(files.get('state/studio.gz'))
  assert.deepEqual(project.ids,[45,23])
  assert.equal(project.marks[0].imageId,23)
  assert.equal(files.has('drafts/1.gz'),false)
})
test('重复项不自动绑定，篡改或非法路径归档在写入前拒绝',async()=>{
  const bytes=await fixture(),{ctx,files}=context([9,8,7])
  const view=await inspectArchive(ctx,bytes)
  assert.equal(view.refs.find(x=>x.id===1).target,null)
  const parts=unzipSync(bytes)
  parts['drafts/1.gz'][10]^=1
  await assert.rejects(inspectArchive(ctx,zipSync(parts,{level:0})))
  await assert.rejects(inspectArchive(ctx,zipSync({...parts,'../state/outfits.gz':new Uint8Array(3)},{level:0})))
  await assert.rejects(restoreArchive(ctx,bytes,{links:[[1,8]]}))
  assert.equal(files.size,0)
})
test('遇到写入失败回滚，保留原草稿和个人设置，之后仍可重试',async()=>{
  const bytes=await fixture(),{ctx,files,prefs}=context([9,8])
  const old=encode({now:{params:{exposure:-1}},past:[],future:[],masks:[]})
  files.set('drafts/9.gz',old);prefs.set('roundSize',16)
  const set=ctx.storage.set
  ctx.storage.set=async(k,v)=>{if(v===50)throw Error('模拟写入失败');await set(k,v)}
  const options={links:[[1,9],[2,8]],overwrite:true}
  await assert.rejects(restoreArchive(ctx,bytes,options),/模拟写入失败/)
  assert.deepEqual([...files],[['drafts/9.gz',old]])
  assert.equal(prefs.get('roundSize'),16)
  await recoverRestore(ctx)
  ctx.storage.set=set
  await restoreArchive(ctx,bytes,options)
  assert.equal(prefs.get('roundSize'),50)
  assert.equal(decode(files.get('drafts/9.gz')).now.params.exposure,1)
})

test('内容校验通过也拒绝非法蒙版与同名覆盖目录，冲突跳过后保留草稿原值',async()=>{
  const bytes=await fixture(),{ctx,files}=context([9,8])
  const sum=b=>Buffer.from(createHash('sha256').update(b).digest('hex'))
  const change=fn=>{
    const entries=unzipSync(bytes)
    const meta=JSON.parse(Buffer.from(entries['manifest.json']))
    fn(meta,entries)
    entries['manifest.json']=Buffer.from(JSON.stringify(meta));entries['manifest.sha256']=sum(entries['manifest.json'])
    return zipSync(entries,{level:0})
  }
  const altered=change((meta,entries)=>{
    const doc=JSON.parse(gunzipSync(entries['drafts/1.gz']))
    doc.value.now.params.local=[{id:'a',type:'brush',page:0,edits:{},strokeId:0}]
    doc.value.assets=[[{points:[1,99],size:-10}]]
    entries['drafts/1.gz']=gzipSync(JSON.stringify(doc))
    meta.index['drafts/1.gz']=sum(entries['drafts/1.gz']).toString()
  })
  await assert.rejects(inspectArchive(ctx,altered))
  await assert.rejects(inspectArchive(ctx,change(meta=>{meta.files={}})))
  assert.equal(files.size,0)
  const old=encode({now:{params:{exposure:-1}},past:[],future:[],masks:[]})
  files.set('drafts/9.gz',old)
  const result=await restoreArchive(ctx,bytes,{links:[[1,9],[2,8]]})
  assert.equal(old,files.get('drafts/9.gz'))
  assert.ok(result.skipped.some(s=>s.includes('已存在')))
})
test('取消恢复不会改写目标，来源内容变化时拒绝，空图库与重复游标可诊断',async()=>{
  const data=await fixture(),{ctx,files}=context([31,32])
  const view=await inspectArchive(ctx,data)
  const links=view.refs.map(r=>[r.id,r.target])
  const ctrl=new AbortController()
  await assert.rejects(restoreArchive(ctx,data,{links},ctrl.signal,()=>ctrl.abort()),{name:'AbortError'})
  assert.equal(files.size,0)
  ctx.library.list=async()=>({items:[],nextCursor:'broken'})
  await assert.rejects(inspectArchive(ctx,data),/分页/)
  const old=ctx.library.get
  ctx.library.get=async id=>({...await old(id),filePath:reference})
  await assert.rejects(restoreArchive(ctx,data,{links}),/内容不一致/)
  assert.equal(files.size,0)
})

test('恢复中途取消立即回滚，进程中断留下的日志在重新启用时自动恢复一次',async()=>{
  const bytes=await fixture(),{ctx,files,prefs}=context([9,8])
  const existing=encode({now:{params:{exposure:-.5}},masks:[],past:[],future:[]})
  files.set('drafts/9.gz',existing)
  prefs.set('roundSize',24)
  const controller=new AbortController()
  const original=ctx.files.writeBase64
  ctx.files.writeBase64=async(k,v)=>{
    await original(k,v)
    if(k==='drafts/9.gz'&&v!==existing)controller.abort()
  }
  await assert.rejects(restoreArchive(ctx,bytes,{links:[[1,9],[2,8]],overwrite:true},controller.signal),{name:'AbortError'})
  assert.deepEqual([...files],[['drafts/9.gz',existing]])
  assert.equal(prefs.get('roundSize'),24)
  ctx.files.writeBase64=original
  files.set('state/restore/0.bak',existing)
  files.set('drafts/9.gz',encode({now:{params:{}},past:[],future:[],masks:[]}))
  files.set('state/styles.gz',encode([]))
  prefs.set('roundSize',50)
  files.set('state/restore/pending.json',Buffer.from(JSON.stringify({
    records:[['drafts/9.gz','state/restore/0.bak'],['state/styles.gz',null]],prefs:{roundSize:24}
  })).toString('base64'))
  await recoverRestore(ctx)
  await recoverRestore(ctx)
  assert.deepEqual([...files],[['drafts/9.gz',existing]])
  assert.equal(prefs.get('roundSize'),24)
})
test('备份只接受编辑器支持的调色、图层和视频参数，空备份也可往返',async()=>{
  const {ctx,files}=context([])
  assert.deepEqual((await inspectArchive(ctx,await createArchive(ctx))).refs,[])
  for(const now of [
    {params:{watermark:{path:'D:/外部文件.jpg'}}},
    {params:{exposure:'bright'}},
    {params:{captionFields:['device','url']}},
    {params:{page:0,local:[{type:'subject',page:0,matte:{data:'0'}}]}},
    {params:{},video:{height:720,crf:-1,audio:'开'}}
  ]){
    files.set('drafts/1.gz',encode({now,masks:[],past:[],future:[]}))
    await assert.rejects(createArchive(ctx))
  }
})

test('手动关联同内容副本时，冲突清单跟随已选编号，取消关联立即移除提示',async()=>{
  const archive=await fixture(),{ctx,files}=context([41,42,43])
  files.set('drafts/43.gz',encode({now:{params:{exposure:-1}},past:[],future:[],masks:[]}))
  files.set('state/outfits.gz',encode({rules:[],names:{41:'本机'}}))
  const view=await inspectArchive(ctx,archive)
  const r=view.refs.find(r=>r.id===1)
  assert.equal(r.target,null)
  assert.deepEqual(view.groups[r.group],[41,43])
  const {backupConflicts}=await import('../src/ui/backupReview.js')
  assert.deepEqual(backupConflicts(view,{1:41,2:42}),['改名1.jpg → #41 · 套装'])
  assert.deepEqual(backupConflicts(view,{1:43,2:42}),['改名1.jpg → #43 · 草稿'])
  assert.deepEqual(backupConflicts(view,{1:null,2:42}),[])
  assert.equal(files.size,2)
})

test('重复文件共用候选表，自动配对只匹配同一媒体类型',async()=>{
  const {ctx:origin,files}=context([1,2,3])
  files.set('state/outfits.gz',encode({rules:[],names:{1:'一',2:'二',3:'三'}}))
  const data=await createArchive(origin)
  const {ctx}=context([51,52,53,54])
  const items=(await ctx.library.list()).items
  items[3].fileType='video'
  const view=await inspectArchive(ctx,data)
  assert.deepEqual(view.refs.map(r=>r.target),[null,52,null])
  assert.deepEqual(view.groups,[[51,53]])
  assert.equal(view.refs[0].group,view.refs[2].group)
})
test('新版工作台按冲突选项保留或恢复，混剪关联随素材重连且不复制配乐文件',async()=>{
  const {workKey,defaultPrefs}=await import('../src/preferences.js')
  const {createTimeline}=await import('../src/timeline.js')
  const source=context()
  const settings={...defaultPrefs,side:'left',favorites:['dream'],keys:{...defaultPrefs.keys,filters:'Alt+1'}}
  source.prefs.set(workKey,settings)
  const movie=newProject('video',[1,2])
  movie.timeline=createTimeline(movie.ids,true)
  movie.timeline.track={key:'1'.repeat(64),name:'track.wav',extension:'wav',size:120}
  source.files.set('state/studio.gz',encode([movie]))
  const a=await createArchive(source.ctx)
  assert.ok(!Object.keys(unzipSync(a)).some(path=>path.endsWith('.wav')))
  const target=context([41,42])
  target.prefs.set(workKey,defaultPrefs)
  const {refs,conflicts}=await inspectArchive(target.ctx,a)
  assert.ok(conflicts.includes('工作台与滤镜收藏'))
  const links=refs.map(r=>[r.id,r.target])
  await restoreArchive(target.ctx,a,{links})
  assert.deepEqual(target.prefs.get(workKey),defaultPrefs)
  await restoreArchive(target.ctx,a,{links,overwrite:true})
  assert.deepEqual(target.prefs.get(workKey),settings)
  const [copy]=decode(target.files.get('state/studio.gz'))
  assert.deepEqual(copy.ids,[41,42])
  assert.deepEqual(copy.timeline,movie.timeline)
})
test('1.4 换机保留多轨时间线和字幕收藏，缺少叠加素材时跳过整项，不迁移本机暂存与配乐文件',async()=>{
  const {createTimeline,overlayClip,putKey}=await import('../src/timeline.js')
  const {styleOf}=await import('../src/templates.js')
  const {newEffect}=await import('../src/effects.js')
  const source=context(),target=context([90,31])
  const movie=newProject('video',[2,1])
  movie.name='换机短片'
  const t=movie.timeline=createTimeline(movie.ids)
  t.clips=t.clips.slice(0,1)
  const layer=overlayClip(1,200,1250)
  layer.keys=putKey(layer,.5,{rotation:17,opacity:.55})
  t.overlays=[[layer],[overlayClip(0,0,840)]]
  t.tracks={main:{locked:true},a:{hidden:true},b:{muted:true}}
  t.track={key:'c'.repeat(64),name:'本机配乐.wav',size:24,extension:'wav'}
  t.musicFadeIn=250
  t.cues=[{start:25,end:1400,text:'第一行\n第二行'}]
  t.subtitleStyle.y=75
  movie.effects=[{...newEffect('petals'),start:40,end:800}]
  const favorite={...styleOf('subtitles','下沿',movie),id:'sub-style',favorite:true}
  source.files.set('state/studio.gz',encode([movie]))
  source.files.set('state/styles.gz',encode([favorite]))
  source.files.set('state/recovery.gz',encode([{id:'old',name:'原机暂存',stamp:'old',project:movie,time:1}]))
  source.files.set('music/'+t.track.key+'/0.part',Buffer.alloc(24).toString('base64'))
  const backup=await createArchive(source.ctx)
  assert.deepEqual(Object.keys(unzipSync(backup)).sort(),['manifest.json','manifest.sha256','state/studio.gz','state/styles.gz'])
  const local=encode([{id:'target',name:'新机暂存',stamp:'new',project:newProject('photo',[90]),time:2}])
  target.files.set('state/recovery.gz',local)
  const partial=await restoreArchive(target.ctx,backup,{links:[[2,31]]})
  assert.ok(partial.skipped.includes('换机短片 · 素材未关联'))
  assert.deepEqual(decode(target.files.get('state/studio.gz')),[])
  const {refs}=await inspectArchive(target.ctx,backup)
  await restoreArchive(target.ctx,backup,{links:refs.map(r=>[r.id,r.target]),overwrite:true})
  assert.deepEqual(decode(target.files.get('state/studio.gz')),[{...movie,ids:[31,90]}])
  assert.deepEqual(decode(target.files.get('state/styles.gz')),[favorite])
  assert.equal(target.files.get('state/recovery.gz'),local)
  assert.ok([...target.files.keys()].every(p=>!p.startsWith('music/')))
})
