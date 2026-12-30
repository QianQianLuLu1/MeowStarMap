// Separate profiles, copies of the same test image bytes. Only
// an editor backup passes from one profile to the other.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {unzipSync} from 'fflate'
import {createStateStore} from '../src/ui/state.js'
import {makeStyle,startingRecipe} from '../src/recipe.js'
import {addMark,newProject} from '../src/studio.js'
import {createTimeline,overlayClip,putKey} from '../src/timeline.js'
import {newEffect} from '../src/effects.js'
import {styleOf} from '../src/templates.js'
import {makeAction,pickOption} from './smoke-select.mjs'
import {displayed} from './smoke-preview.mjs'

export async function checkMigration({page,info,all,ipc,reportDir,targetClient,duplicateClient}){
  const call=async(name,payload)=>(await ipc('plugins:handler-call',{plugin:'meow.editor',name,payload})).value
  const storage=key=>ipc('plugins:storage-get',{plugin:'meow.editor',key})
  const state=createStateStore(call)
  const archive=path.resolve(reportDir,'migration-'+info.version.replaceAll('.','')+'.zip')
  const files=(await all()).files.filter(f=>f.fileType==='image').sort((a,b)=>a.id-b.id)
  const [photo,reference,logo]=files
  const action=makeAction(page)
  await page.locator('.me-tile').first().waitFor()
  const button=name=>page.getByRole('button',{name,exact:true}).filter({visible:true}).first()
  async function settings(){
    await button('编辑器设置').click()
    await action('备份与恢复')
    return page.locator('.me-archive')
  }
  if(!targetClient){
    await page.evaluate(async()=>{
      const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('move-out',{create:true})
      window.showDirectoryPicker=async()=>dir
    })
    const {signature}=await state.readDraft(photo.id)
    const recipe=startingRecipe(photo)
    const now={...recipe,referenceId:reference.id,params:{...recipe.params,exposure:.55,matchLight:true,matchSkin:true,
      portraits:[{id:'face',part:'skin',page:0,x:.1,y:.2,w:.3,h:.5,soften:24}],
      effects:[newEffect('snow')],
      local:[{id:'local-mask',name:'画笔',page:0,type:'brush',edits:{temperature:25},feather:20,opacity:93,
        strokes:[{points:[.37,.48,.4,.6],size:10,erase:false}]}]}}
    await state.saveDraft(photo.id,signature,{now,past:[recipe],future:[]})
    const preset={...makeStyle('tone','旧机调色',now),id:'style-move',favorite:true}
    const movie=newProject('video',[photo.id,reference.id,logo.id])
    movie.name='换机短片'
    const t=movie.timeline=createTimeline(movie.ids)
    t.clips=t.clips.slice(0,1)
    t.overlays=[[overlayClip(1,0,1500)],[overlayClip(2,400,1200)]]
    const front=t.overlays[1][0]
    front.keys=putKey(front,.5,{x:.34,opacity:.6})
    t.tracks={b:{muted:true,locked:true}}
    t.cues=[{start:200,end:1300,text:'换机后\n保留两行'}]
    t.subtitleStyle.y=67
    t.musicFadeIn=350
    t.musicFadeOut=500
    movie.effects=[{...newEffect('snow'),start:200,end:1500}]
    const caption={...styleOf('subtitles','换机字幕',movie),id:'style-caption',favorite:true}
    await state.saveCollection('styles',[preset,caption])
    const project=addMark(newProject('photo',[reference.id,photo.id]),'image',logo.id)
    project.name='换机拼图'
    await state.saveCollection('studio',[project,movie])
    state.recovery.schedule({...movie,name:'仅本机暂存'})
    await state.recovery.flush()
    assert.equal((await state.collection('recovery'))[0].project.name,'仅本机暂存')
    await state.saveOutfits({names:{[photo.id]:'蔷薇'},rules:[]})
    for(const [key,value] of Object.entries({roundSize:8,'editor.palettes.v1':[['#553366']],'memories.stamps.v1':['game:0:公园']}))
      await ipc('plugins:storage-set',{plugin:'meow.editor',key,value})
    const dialog=await settings()
    await action('导出备份')
    await dialog.locator('.me-backup-message').waitFor()
    const base64=await page.evaluate(async()=>{
      const dir=await window.showDirectoryPicker()
      for await(const entry of dir.values()){
        const f=await entry.getFile()
        const a=new Uint8Array(await f.arrayBuffer())
        if(a.length>50000)throw Error('测试备份意外包含大文件')
        return btoa(String.fromCharCode(...a))
      }
    })
    const bytes=Buffer.from(base64,'base64')
    fs.writeFileSync(archive,bytes)
    const zip=unzipSync(bytes)
    assert.ok(Object.keys(zip).every(k=>/\.gz$|^manifest\.(json|sha256)$/.test(k)))
    assert.equal(JSON.parse(Buffer.from(zip['manifest.json'])).media.length,3)
    assert.ok(!Object.keys(zip).some(k=>k.includes('recovery')||k.startsWith('music/')))
    info.checks.push('备份包括正式多轨项目、字幕样式及人像草稿，独立暂存留在原设备')
    info.checks.push('source profile exports metadata only, including references, watermark, preset, mask, history and preferences')
    return
  }
  const bytes=fs.readFileSync(archive),zip=unzipSync(bytes)
  const source=JSON.parse(Buffer.from(zip['manifest.json']))
  for(const item of source.media){
    const match=files.find(f=>createHash('sha256').update(fs.readFileSync(f.filePath)).digest('hex')===item.digest)
    assert.ok(match&&match.id>7300&&item.id!==match.id&&item.name!==match.fileName)
  }
  assert.equal((await state.readDraft(photo.id)).value,null)
  assert.deepEqual(await state.collection('studio'),[])
  const duplicate=files.at(-1)
  if(duplicateClient){
    assert.deepEqual(fs.readFileSync(duplicate.filePath),fs.readFileSync(photo.filePath))
    const {signature}=await state.readDraft(duplicate.id)
    const recipe=startingRecipe(duplicate)
    await state.saveDraft(duplicate.id,signature,{now:{...recipe,params:{...recipe.params,exposure:-1}},past:[],future:[]})
  }
  const dialog=await settings()
  await dialog.getByLabel('选择备份 ZIP').setInputFiles(archive)
  if(duplicateClient){
    await dialog.getByText(/已关联 2 . 3/).waitFor()
    const choices=dialog.getByLabel('关联到图库')
    await dialog.getByLabel('搜索候选文件').fill('#'+duplicate.id)
    await pickOption(choices,duplicate.id)
    const message=dialog.locator('details .me-backup-message')
    await dialog.locator('summary').click()
    await message.filter({hasText:'#'+duplicate.id+' · 草稿'}).waitFor()
    assert.equal(await dialog.getByRole('checkbox').isChecked(),false)
    await page.waitForTimeout(320)
    await page.screenshot({path:path.join(reportDir,'move-duplicate-140.png')})
    await dialog.getByLabel('搜索候选文件').fill('')
    await pickOption(choices,photo.id)
    assert.ok(!(await dialog.innerText()).includes('#'+duplicate.id+' · 草稿'))
    info.checks.push('duplicate originals require a choice, manual target changes update the local draft conflict before confirmation')
  }
  await dialog.getByText(/已关联 3 . 3/).waitFor()
  await page.waitForTimeout(320)
  if(!duplicateClient)await page.screenshot({path:path.join(reportDir,'move-device-140.png')})
  await action('恢复数据');await action('确认恢复')
  await dialog.getByText(/已恢复/).waitFor()
  await action('关闭')
  if(duplicateClient){
    assert.equal((await state.readDraft(duplicate.id)).value.now.params.exposure,-1)
    info.checks.push('the unselected copy retains its original draft')
  }
  const draft=await state.readDraft(photo.id)
  assert.ok(draft.value&&!draft.changed)
  assert.equal(draft.value.now.referenceId,reference.id)
  assert.equal(draft.value.now.params.local[0].strokes[0].size,10)
  assert.equal(draft.value.past.length,1)
  assert.equal((await state.loadOutfits()).names[photo.id],'蔷薇')
  assert.equal(draft.value.now.params.portraits[0].soften,24)
  assert.equal(draft.value.now.params.effects[0].type,'snow')
  assert.ok(draft.value.now.params.matchSkin&&draft.value.now.params.matchLight)
  const [p,movie]=await state.collection('studio')
  assert.deepEqual(p.ids,[reference.id,photo.id])
  assert.equal(p.marks[0].imageId,logo.id)
  assert.deepEqual(movie.ids,[photo.id,reference.id,logo.id])
  const t=movie.timeline
  assert.equal(t.clips.length,1)
  assert.deepEqual(t.overlays.map(lane=>movie.ids[lane[0].source]),[reference.id,logo.id])
  assert.equal(t.overlays[1][0].keys[0].opacity,.6)
  assert.deepEqual(t.tracks.b,{muted:true,locked:true})
  assert.deepEqual(t.cues,[{start:200,end:1300,text:'换机后\n保留两行'}])
  assert.equal(t.musicFadeIn,350)
  assert.equal(t.musicFadeOut,500)
  assert.equal(movie.effects[0].end,1500)
  const [preset,caption]=await state.collection('styles')
  assert.ok(preset.favorite&&caption.favorite)
  assert.equal(caption.params.subtitleStyle.y,67)
  assert.deepEqual(await state.collection('recovery'),[])
  info.checks.push('多轨素材重连，关键帧、轨道状态、字幕正文与收藏样式、淡入淡出、定时特效及人像修饰保留，未带入原机暂存')
  for(const [key,value] of Object.entries({roundSize:8,'editor.palettes.v1':[['#553366']],'memories.stamps.v1':['game:0:公园']})){
    const response=await storage(key)
    assert.deepEqual(response?.value??response,value)
  }
  info.checks.push('new installation remaps renamed and renumbered media by content, including preset, local edits, reference, logo, outfits, palette, stamps and settings')
  await button('选择 '+photo.fileName).click()
  await action('编辑所选')
  await displayed(page)
  await button('撤销 (Ctrl + Z)').click()
  await displayed(page)
  await page.waitForTimeout(580)
  assert.equal((await state.readDraft(photo.id)).value.now.params.exposure,0)
  info.checks.push('restored draft opens without a changed-source warning and undo returns to original settings')
}
