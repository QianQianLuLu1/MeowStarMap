import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import sharp from 'sharp'
import {DatabaseSync} from 'node:sqlite'
import {checkProfile} from './smoke-profile.mjs'
import {createStateStore} from '../src/ui/state.js'
import {enhanced} from '../src/auto.js'
import {startingRecipe} from '../src/recipe.js'
import {analyzeImage} from '../src/engine/vision.mjs'
import {displayed} from './smoke-preview.mjs'
import {pickOption,makeAction} from './smoke-select.mjs'

export async function checkData({page,app,info,all,nav,reportDir,ipc,chosen,ffmpeg,eventually,profile,staging}){
  const root=page.locator('.me-root')
  const state=createStateStore(async(name,payload)=>(await ipc('plugins:handler-call',{plugin:'meow.editor',name,payload})).value)
  const action=makeAction(page,root)
  const visible=(name,scope=root)=>scope.getByText(name,{exact:true}).filter({visible:true}).first()
  const click=(name,scope)=>visible(name,scope).click()
  const check=label=>{info.checks.push(label);console.log('pass',label)}
  const shot=async name=>{
    await page.getByText('插件任务',{exact:true}).first().waitFor({state:'hidden',timeout:6500}).catch(()=>{})
    await page.waitForTimeout(320)
    await root.screenshot({path:path.join(reportDir,name+'-130.png'),animations:'disabled'})
    console.log('shot',name)
  }
  const count=async n=>eventually(async()=>await root.locator('.me-tile:visible').count()===n)
  const stage=async(value,n)=>{
    await pickOption(root.getByLabel('编辑进度',{exact:true}),value)
    await count(n)
  }
  const tool=name=>click(name,root.locator('.mep-tools'))
  const move=async idx=>{
    const thumb=root.locator('.mep-thumb[data-index="'+idx+'"]')
    await thumb.click()
    await eventually(async()=>await thumb.getAttribute('aria-pressed')==='true')
    await displayed(page)
    return Number(await root.locator('.mep-layout').getAttribute('data-file-id'))
  }
  const edit=async(id,stop)=>{
    await tool('调整')
    const slider=root.locator('input[type=range][aria-label="曝光"]:visible').first()
    await slider.evaluate((el,v)=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,v)
      el.dispatchEvent(new Event('input',{bubbles:true}))
    },stop)
    await eventually(async()=>(await state.readDraft(id)).value?.now.params.exposure===stop)
    await displayed(page)
  }
  const media=(await all()).files
  const photos=media.filter(f=>f.fileType==='image').sort((a,b)=>a.id-b.id).slice(0,4)
  assert.equal(media.length,7)
  await count(7)
  await stage('edited',0)
  await stage('original',7)
  await pickOption(root.getByLabel('媒体类型',{exact:true}),'video')
  await count(1)
  await click('重置',root.locator('.me-filters'))
  await count(7)
  check('编辑进度与媒体类型可组合筛选，重置后恢复全部 7 项')
  for(const photo of photos)await root.getByRole('button',{name:'选择 '+photo.fileName,exact:true}).click()
  await click('批量编辑')
  await displayed(page)
  const second=await move(1)
  await edit(second,.2)
  const saved=(await state.readDraft(second)).value
  const first=await move(0)
  await edit(first,.6)
  await tool('导出')
  await click('同组图片 4 项')
  await root.locator('.me-sync-preview img').first().waitFor()
  await click('批量导出 4 项')
  await action('选择文件夹')
  await root.locator('.me-progress').waitFor({state:'hidden',timeout:60000})
  await eventually(async()=>(await state.progress(photos)).size===4&&fs.readdirSync(chosen).length===4)
  for(const f of fs.readdirSync(chosen))assert.ok((await sharp(path.join(chosen,f)).metadata()).width>100)
  const before=await state.progress(photos)
  assert.ok([...before.values()].every(r=>r.exported&&!r.modified))
  assert.equal([...before.values()].filter(r=>r.draft).length,2)
  check('实际导出 4 个新副本，临时同步不新增草稿，四张照片均显示已导出')
  await click('另行写入其他草稿')
  await action('写入草稿')
  await eventually(async()=>(await state.draftBatch())?.ids.length===3)
  const undo=visible('撤销整批 · 3')
  await undo.scrollIntoViewIfNeeded()
  await root.locator('.me-sync-preview img').first().waitFor()
  await undo.scrollIntoViewIfNeeded()
  await shot('batch-undo')
  const batch=await state.draftBatch()
  assert.ok(!batch.ids.includes(first))
  for(const id of batch.ids)assert.equal((await state.readDraft(id)).value.now.params.exposure,.6)
  check('批量写入 3 份目标草稿，来源未加入撤销列表，编辑页出现整批撤销入口')
  const fourth=await move(3)
  await edit(fourth,.75)
  const third=batch.ids.find(id=>id!==second&&id!==fourth)
  const changed=(await state.readDraft(fourth)).value
  await nav('整理')
  await click('清空选择')
  await stage('draft',4)
  await stage('edited',4)
  await stage('exported',4)
  await stage('modified',3)
  const search=root.getByLabel('搜索照片')
  await search.fill(photos.find(f=>f.id===fourth).fileName)
  await count(1)
  assert.equal(+await root.locator('.me-tile:visible').getAttribute('data-media-id'),fourth)
  await search.fill('')
  await count(3)
  await shot('progress-filter')
  check('有草稿、已修图、已导出、导出后有修改与文件名搜索显示正确素材')
  await stage('',7)
  await click('撤销整批 · 3',root.locator('.me-filters'))
  await action('撤销整批')
  const result=page.locator('.me-dialog-confirm:visible').filter({hasText:'已撤销 2 份草稿'})
  await result.waitFor()
  assert.match(await result.innerText(),/草稿已更改或已移除/)
  await action('完成')
  assert.equal(await state.draftBatch(),null)
  assert.deepEqual((await state.readDraft(second)).value,saved)
  assert.equal((await state.readDraft(third)).value,null)
  assert.deepEqual((await state.readDraft(fourth)).value,changed)
  assert.equal((await state.readDraft(first)).value.now.params.exposure,.6)
  assert.equal(fs.readdirSync(chosen).length,4)
  check('整理页一次撤销恢复旧稿、移除新稿，跳过后来单独修改的照片，保留四个副本')
  await stage('modified',1)
  await stage('draft',3)
  await stage('original',4)
  await stage('exported',4)
  await stage('',7)
  const labels=await root.locator('.me-tile:visible .me-photo-labels').allTextContents()
  assert.deepEqual(labels.sort(),['已修图 · 已导出','已修图 · 已导出','已导出','导出后有修改'].sort())
  await shot('progress')
  check('撤销后进度与缩略图角标更新，未修图 4 项、草稿 3 项、导出后有修改 1 项')

  const expected=new Map()
  for(const photo of photos){
    const original=(await state.readDraft(photo.id)).value?.now??startingRecipe(photo)
    const sample=await analyzeImage({path:photo.filePath,page:0})
    expected.set(photo.id,enhanced(sample.auto,original.params,'all',80))
    await root.getByRole('button',{name:'选择 '+photo.fileName,exact:true}).click()
  }
  assert.ok(new Set([...expected.values()].map(v=>JSON.stringify(v))).size>1)
  await click('批量编辑')
  await displayed(page)
  await tool('调整')
  const current=Number(await root.locator('.mep-layout').getAttribute('data-file-id'))
  const matches=(id,recipe)=>!!recipe&&Object.entries(expected.get(id)).every(([k,v])=>recipe.params[k]===v)
  await click('一键增强')
  await eventually(async()=>matches(current,(await state.readDraft(current)).value?.now))
  const beforeAuto=new Map()
  for(const {id} of photos)beforeAuto.set(id,(await state.readDraft(id)).value)
  await click('同组逐张调色 · 4')
  await action('逐张调色')
  await visible('撤销整批 · 3').waitFor({timeout:25000})
  const receipt=await state.draftBatch()
  assert.ok(receipt.ids.length===3&&!receipt.ids.includes(current))
  for(const {id} of photos)assert.ok(matches(id,(await state.readDraft(id)).value?.now),'调色结果不符 #'+id)
  await shot('auto-batch')
  await click('撤销整批 · 3')
  await action('撤销整批')
  await eventually(async()=>await state.draftBatch()===null)
  for(const {id} of photos)assert.deepEqual((await state.readDraft(id)).value,beforeAuto.get(id))
  assert.equal(fs.readdirSync(chosen).length,4)
  check('四张照片按各自测光结果调色，当前预览只应用一次，整批撤销恢复原历史、保留副本')

  // The two memory entry points use different capacity rules. Vary luminance
  // and resolution so only order, never the image content, determines the 36 IDs.
  await nav('整理')
  await click('清空选择')
  checkProfile(profile,staging)
  const names=[]
  const db=new DatabaseSync(path.join(profile,'database/meow_star_map.db'))
  try{
    const add=db.prepare("INSERT INTO media_files(file_path,file_name,file_type,file_ext,file_size,width,height,created_at,modified_at,source_path,indexed_at,album_key,is_favorite) VALUES(?,?,'image','.png',?,?,?,?,?,?,?,'custom:顺序验证',1)")
    for(let i=0;i<40;i++){
      const name='顺序验证-'+String(i+1).padStart(2,'0')+'.png',file=path.join(staging,name)
      const stamp=new Date(Date.UTC(2026,9,2,0,i)).toISOString()
      const width=96+i%3*32,height=72,gray=i%2?255-i:i
      const p=await sharp({create:{width,height,channels:3,background:{r:gray,g:gray,b:gray}}}).png().toFile(file)
      add.run(file,name,p.size,width,height,stamp,stamp,staging,stamp)
      names.push(name)
    }
  }finally{db.close()}
  await root.getByRole('button',{name:'刷新图库',exact:true}).click()
  await search.fill('顺序验证-')
  await root.locator('.me-headline').getByText('40 项',{exact:true}).waitFor()
  await pickOption(root.getByLabel('排序',{exact:true}),'old')
  await click('全选当前结果')
  await click('回忆视频')
  const sources=root.locator('.mes:visible .mes-items button')
  async function checkOrder(expected){
    await eventually(async()=>await sources.count()===36&&await sources.first().getAttribute('aria-label')==='素材 1 '+expected[0])
    assert.deepEqual(await sources.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),expected.map((n,i)=>'素材 '+(i+1)+' '+n))
    await root.locator('.mes:visible .met-rail').waitFor({timeout:30000})
  }
  await checkOrder(names.slice(0,36))
  await nav('回顾')
  await click('我的收藏')
  await click('生成回忆视频 · 选取 36 张')
  await checkOrder(Array.from({length:36},(_,i)=>names[39-Math.round(i*39/35)]))
  assert.equal((await all()).files.length,47)
  check('40 张不同明暗及尺寸的照片，整理页严格取用户排序的前 36 张，收藏回顾等距取 36 张，保留全部原件')
}
