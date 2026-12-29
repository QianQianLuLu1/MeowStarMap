import fs from 'node:fs'
import {scratch} from './smoke-profile.mjs'
import {newProject,asTemplate} from '../src/studio.js'
import {createTimeline} from '../src/timeline.js'
import {createHash} from 'node:crypto'
import path from 'node:path'
import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {build} from 'esbuild'
import {_electron as electron} from 'playwright-core'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {createStateStore} from '../src/ui/state.js'
import {displayed,assertChannel} from './smoke-preview.mjs'
import {pickOption, makeAction} from './smoke-select.mjs'
import {testHost} from './test-host.mjs'

// Do not retain open libvips source handles when removing the isolated Windows profile.
sharp.cache(false)
const require=createRequire(import.meta.url)
const client=testHost()
for(const file of ['out/main/index.js','node_modules/electron/dist/electron.exe']){
  if(!fs.existsSync(path.join(client,file)))throw Error('喵星图 3.0.1 测试宿主缺少 '+file)
}
fs.mkdirSync('.lab',{recursive:true})
const reportDir=process.env.MEOW_EDITOR_REPORT_DIR||'reports'
fs.mkdirSync(reportDir,{recursive:true})
fs.mkdirSync(scratch,{recursive:true})
const profile=fs.mkdtempSync(path.join(scratch,'profile-'))
const transferMode=process.argv.find(s=>/^--migration-(source|target|duplicate)$/.test(s))?.slice(2)
const duplicateClient=transferMode==='migration-duplicate'
const targetClient=transferMode==='migration-target'||duplicateClient
const staging=path.join(profile,targetClient?'换机后图库':'样片')
const chosen=path.join(profile,'另存')
fs.mkdirSync(chosen)
fs.mkdirSync(staging)
const assets=path.join(client,'out/renderer/assets')
for(const file of fs.readdirSync(assets).filter(name=>name.endsWith('.jpg'))){
  const target=path.join(staging,'测试图 '+file)
  if(file.startsWith('hero-01-')){
    await sharp(path.join(assets,file)).withExif({
      IFD0:{Model:'MSM Fixture'},IFD3:{GPSLatitudeRef:'N',GPSLatitude:'31/1 13/1 45/1',GPSLongitudeRef:'E',GPSLongitude:'121/1 28/1 10/1'}
    }).jpeg({quality:95}).toFile(target)
  }else fs.copyFileSync(path.join(assets,file),target)
}
if(duplicateClient){
  const files=fs.readdirSync(staging)
  assert.equal(files.length,6)
  fs.copyFileSync(path.join(staging,files[0]),path.join(staging,files[5]))
}
// Set a single test-only preference before startup so the client never auto-discovers real folders.
fs.mkdirSync(path.join(profile,'database'))
const db=new DatabaseSync(path.join(profile,'database/meow_star_map.db'))
const entry=path.join(profile,'installer.cjs')
await build({bundle:true,platform:'node',format:'cjs',outfile:entry,stdin:{contents:`export {runMigrations} from '../database/migrations';export {installFromZip} from './installer';export {ExternalPluginStore} from './external-store';export {PluginAuthorKeyStore} from './signature'`,resolveDir:path.join(client,'src/main/plugins')}})
require(entry).runMigrations(db)
db.exec("INSERT INTO app_settings VALUES('startup.autoScan','false')")
for(const [index,original] of fs.readdirSync(staging).entries()){
  const file=targetClient?'换机照片-'+(802-index)+'.jpg':original
  const p=path.join(staging,file)
  if(targetClient)fs.renameSync(path.join(staging,original),p)
  const {width,height}=await sharp(p).metadata()
  const stamp=new Date(2026,7-Number(original.match(/hero-0(\d)/)[1]),3).toISOString()
  db.prepare("INSERT INTO media_files(file_path,file_name,file_type,file_ext,file_size,width,height,created_at,modified_at,source_path,indexed_at,album_key) VALUES(?,?,'image','.jpg',?,?,?,?,?,?,?,'custom:本地测试')").run(p,file,fs.statSync(p).size,width,height,stamp,stamp,staging,stamp)
}
const clip=path.join(staging,'测试录屏.mp4')
const ffmpeg=path.resolve('dist/vendor/ffmpeg.exe')
execFileSync(ffmpeg,['-nostdin','-loglevel','error','-f','lavfi','-i','testsrc2=size=640x360:rate=25','-t','2','-c:v','libx264','-preset','ultrafast',clip],{windowsHide:true})
const stamp='2025-01-01T12:00:00.000Z'
db.prepare("INSERT INTO media_files(file_path,file_name,file_type,file_ext,file_size,width,height,created_at,modified_at,source_path,indexed_at,album_key) VALUES(?,?,'video','.mp4',?,640,360,?,?,?,?, 'custom:本地测试')").run(clip,path.basename(clip),fs.statSync(clip).size,stamp,stamp,staging,stamp)
if(targetClient)db.exec("UPDATE media_files SET id = id + 7300")
db.close()
const {ExternalPluginStore,installFromZip,PluginAuthorKeyStore}=require(entry)
const store=new ExternalPluginStore(path.join(profile,'plugins'))
const opts={reservedNames:new Set(['nikki.decoder','meow-star-map.core-ui']),signature:{authorKeys:new PluginAuthorKeyStore(path.join(profile,'plugins/author-keys.json')),marketplaceKeys:new Map()}}
const manifest=JSON.parse(fs.readFileSync('manifest.json','utf8'))
const name=manifest.name
const baseline=process.argv.includes('--preview-113')
const previewTest=baseline||process.argv.includes('--preview')
const openOnly=previewTest&&process.argv.includes('--open-only')
const version=baseline?'1.1.3':manifest.version
const patchUpgrade=['1.3.0','1.2.0','1.1.5','1.1.4','1.1.3','1.1.2','1.1.1','1.1.0'].find(v=>process.argv.includes('--upgrade-'+v.replaceAll('.','')))
const hotUpgrade=patchUpgrade&&process.argv.includes('--hot')
const upgrade=patchUpgrade||process.argv.includes('--upgrade')
const nativePicker=process.argv.includes('--native-picker')
const motion=process.argv.includes('--motion')
const fixes=process.argv.includes('--fixes')
const fixes112=process.argv.includes('--fixes-112')
const fixes113=process.argv.includes('--fixes-113')
const patchMode=patchUpgrade&&'upgrade-'+patchUpgrade.replaceAll('.','')+(hotUpgrade?'-hot':'')
const workshop=process.argv.includes('--studio-120')
const data130=process.argv.includes('--data-130')
const studio130=process.argv.includes('--studio-130')
const studio140=process.argv.includes('--studio-140')
const mode=studio140?'studio-140':data130?'data-130':transferMode?transferMode:studio130?'studio-130':workshop?'studio-120':motion?'motion':previewTest?(baseline?'preview-113':'preview'):nativePicker?'native-picker':fixes113?'fixes-113':fixes112?'fixes-112':fixes?'fixes':patchMode||(upgrade?'upgrade':'clean')
let zip=process.env.MEOW_EDITOR_SMOKE_ZIP?path.resolve(process.env.MEOW_EDITOR_SMOKE_ZIP):null
if(!zip){
  if(!baseline&&!upgrade){
    // Always verify the CURRENT source build in an isolated smoke zip signed
    // with a throwaway key; repository manifest and release/ stay untouched.
    execFileSync(process.execPath,['scripts/build.mjs'],{stdio:'inherit'})
    execFileSync(process.execPath,['scripts/smoke-zip.mjs'],{stdio:'inherit',env:{...process.env,MEOW_HOST_REPO:client}})
    zip=path.resolve('.lab/meow.editor-smoke.zip')
  }else{
    zip=path.resolve('release',name+'-'+version+'.zip')
  }
}
const pkgs=[name]
if(patchUpgrade){
  installFromZip(path.resolve('release',name+'-'+patchUpgrade+'.zip'),store,opts)
}else if(upgrade){
  const legacy=path.resolve(process.env.MEOW_EDITOR_LEGACY||'.lab/baseline-100/release')
  for(const id of ['meow.editor.engine',name])installFromZip(path.join(legacy,id+'-1.0.0.zip'),store,opts)
}else{
  installFromZip(zip,store,opts)
  assert.throws(()=>installFromZip(zip,store,{...opts,allowReplace:true}),/已安装/)
}
console.log('profile',profile,'client',client)
const extraArgs=motion?['--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']:['--window-position=-12000,-12000']
const app=await electron.launch({executablePath:path.join(client,'node_modules/electron/dist/electron.exe'),args:[client,'--disable-background-networking','--disable-component-update','--no-first-run',...extraArgs],env:{...process.env,ELECTRON_RENDERER_URL:'',MSM_USER_DATA_DIR:profile,MSM_TELEMETRY_DISABLED:'1',MSM_LEGACY_IMPORT:'0',MSM_ALLOW_MULTI_INSTANCE:'1',MSM_SMOKE:'0'},timeout:16000})
const info={version,mode,sha256:createHash('sha256').update(fs.readFileSync(zip)).digest('hex'),
  errors:[],externalRequests:[],checks:upgrade?[]:['ZIP installation','same-version rejection']}
let page
try{
  await app.evaluate(({BrowserWindow})=>{for(const w of BrowserWindow.getAllWindows())w.hide()})
  page=await app.firstWindow({timeout:12000})
  assert.equal(await app.evaluate(({app})=>app.getVersion()),'3.0.1')
  assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile)
  page.setDefaultTimeout(8000)
  page.on('pageerror',e=>info.errors.push(String(e)))
  page.on('console',m=>{if(['error','warning'].includes(m.type()))console.log('console',m.text().slice(0,340))})
  page.on('request',r=>{if(/^https?:/.test(r.url()))info.externalRequests.push(new URL(r.url()).hostname)})
  page.on('response',r=>{if(r.status()>=400)info.errors.push('HTTP '+r.status()+' '+r.url().split('?')[0])})
  await page.context().setOffline(true)
  await page.waitForFunction(()=>!!window.msm)
  const ipc=(name,payload)=>page.evaluate(([name,arg])=>window.msm.call(name,arg),[name,payload])
  const all=()=>ipc('media:list',{mediaSource:'all',hideDuplicates:false})
  async function eventually(check){
    for(let n=0;n<100;n++){
      if(await check())return
      await page.waitForTimeout(100)
    }
    throw Error('等待宿主状态更新超时')
  }
  if(upgrade){
    const values={roundSize:8,'memories.stamps.v1':['gps:31.2,121.5'],'editor.palettes.v1':[['#accdee']]}
    for(const [key,value] of Object.entries(values))await ipc('plugins:storage-set',{plugin:name,key,value})
    const handler=async(method,payload)=>(await ipc('plugins:handler-call',{plugin:name,name:method,payload})).value
    const waitForVersion=version=>eventually(async()=>(await handler('info').catch(()=>null))?.release===version)
    const state=createStateStore(handler)
    let saved
    if(patchUpgrade){
      await waitForVersion(patchUpgrade)
      const {id}=(await all()).files.find(f=>f.fileName.includes('hero-06'))
      const {signature}=await state.readDraft(id)
      const now={params:{page:0,exposure:1},format:'png',quality:92}
      const history={now,past:[{...now,params:{page:0,exposure:0}}],future:[]}
      const outfits={names:{[id]:'旧版标注'},rules:[]}
      await state.saveDraft(id,signature,history)
      await state.saveOutfits(outfits)
      const session=await handler('begin',{key:'upgrade-cache'})
      const job=await handler('start',{type:'summary',payload:{session}})
      await eventually(async()=>{
        const status=await handler('status',job)
        assert.notEqual(status.state,'error',status.error)
        return status.state==='done'
      })
      assert.ok(await handler('cached',{key:'upgrade-cache'}))
      saved={id,signature,history,outfits}
      if(patchUpgrade==='1.3.0'){
        const project=newProject('video',[id])
        project.name='升级前的回忆'
        delete project.effects
        const {clips,track,originalVolume,musicVolume,fps,theme,title,date,credit,loop}=createTimeline([id],true)
        project.timeline={clips,track,originalVolume,musicVolume,fps,theme,title,date,credit,loop}
        const template=asTemplate(newProject('photo'),'升级前的拼图')
        delete template.effects
        saved.projects=[project,template]
        await state.saveCollection('studio',saved.projects)
        saved.styles=[{id:'legacy-style',type:'meow.style',v:1,name:'旧版白边',kind:'frame',params:{frame:'solid'},favorite:true}]
        await state.saveCollection('styles',saved.styles)
      }
      if(!hotUpgrade){
        await ipc('plugins:set-enabled',{name,enabled:false})
        await page.waitForTimeout(600)
      }
    }
    await app.evaluate(({dialog},p)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[p]})
      dialog.showMessageBox=async()=>({response:0})
    },zip)
    const result=await ipc('plugins:install')
    assert.equal(result.status,'installed')
    assert.equal(result.plugin.type,'hybrid')
    assert.equal(result.plugin.version,manifest.version)
    if(patchUpgrade&&!hotUpgrade)await ipc('plugins:set-enabled',{name,enabled:true})
    await page.reload()
    await page.waitForFunction(()=>!!window.msm)
    for(const [key,value] of Object.entries(values)){
      assert.deepEqual((await ipc('plugins:storage-get',{plugin:name,key})).value,value)
    }
    if(patchUpgrade){
      if(hotUpgrade&&!(await waitForVersion(manifest.version).then(()=>true,()=>false))){
        await ipc('plugins:set-enabled',{name,enabled:false})
        await page.waitForTimeout(600)
        await ipc('plugins:set-enabled',{name,enabled:true})
        info.checks.push('host needed a disable/enable after hot upgrade')
      }
      await waitForVersion(manifest.version)
      const {id,signature,history,outfits}=saved
      const draft=await state.readDraft(id)
      assert.deepEqual({value:draft.value,signature:draft.signature,changed:draft.changed},{value:history,signature,changed:false})
      assert.deepEqual(await state.loadOutfits(),outfits)
      if(saved.projects){
        assert.deepEqual(await state.collection('studio'),saved.projects)
        assert.deepEqual(await state.collection('styles'),saved.styles)
        assert.deepEqual(await state.collection('recovery'),[])
        info.checks.push('1.3.0 projects, timeline, photo template and favorite frame preserved independently of recovery')
      }
      const cache=await handler('cached',{key:'upgrade-cache'})
      if(['1.1.2','1.1.3','1.1.4','1.1.5','1.2.0','1.3.0'].includes(patchUpgrade)){
        assert.ok(cache?.token)
        const summary=JSON.parse(Buffer.from(await handler('chunk',{token:cache.token,offset:0}),'base64'))
        assert.equal(summary.images,0)
        await handler('release',{token:cache.token})
        info.checks.push('compatible v4 insights cache still readable after upgrade')
      }else{
        assert.equal(cache,null)
        info.checks.push('old insights cache ignored after upgrade')
      }
      info.checks.push('upgrade from '+patchUpgrade+' preserves settings, stamps, palettes, draft history and outfits')
    }else{
      await ipc('plugins:set-enabled',{name:'meow.editor.engine',enabled:false})
      await ipc('plugins:uninstall',{name:'meow.editor.engine'})
      info.checks.push('upgrade from renderer + engine 1.0.0, settings / stamps / palettes preserved, old engine removed')
    }
    await ipc('plugins:storage-remove',{plugin:name,key:'editor.palettes.v1'})
  }
  const data=await all()
  console.log('图库样片',data.files.length)
  assert.equal(data.files.length,7)
  // The general suite automates the destination. The dedicated picker suite uses the Windows dialog.
  const chooseDir=dir=>app.evaluate(({dialog},target)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[target]})},dir)
  const nav=async title=>page.locator('.me-bar nav').getByText(title,{exact:true}).click()
  const open=async()=>{
    const btn=page.locator('[title="编辑器"]:visible').first()
    if(await btn.isVisible())await btn.click()
    else if(await page.getByText('编辑器',{exact:true}).first().isVisible())await page.getByText('编辑器',{exact:true}).first().click()
    else {await page.locator('[title="展开侧边栏"]').first().click();await page.getByText('编辑器',{exact:true}).first().click()}
  }
  await page.waitForTimeout(830)
  if(transferMode){
    const {checkMigration}=await import('./smoke-migration.mjs')
    await app.evaluate(({BrowserWindow})=>{
      for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false)
    })
    await open()
    await checkMigration({page,info,all,ipc,reportDir,targetClient,duplicateClient})
  }else if(workshop||studio130||data130||studio140){
    const checkStudio=data130?(await import('./smoke-data-130.mjs')).checkData:(await import(studio140?'./smoke-140.mjs':studio130?'./smoke-130.mjs':'./smoke-120.mjs')).checkStudio
    await app.evaluate(({BrowserWindow})=>{
      for(const w of BrowserWindow.getAllWindows()){
        w.webContents.setBackgroundThrottling(false)
        w.setSize(1440,920)
      }
    })
    await open()
    await chooseDir(chosen)
    await checkStudio({app,page,profile,staging,chosen,ffmpeg,info,all,nav,eventually,reportDir,ipc,open})
  }else if(previewTest){
    const {checkPreview}=await import('./smoke-preview.mjs')
    await app.evaluate(({BrowserWindow})=>{
      for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false)
    })
    await open()
    await checkPreview({app,page,profile,staging,info,nav,baseline,openOnly})
  }else if(motion){
    const {checkMotion}=await import('./smoke-motion.mjs')
    // Motion verification needs real compositor frames on a visible monitor:
    // move the window onto the desktop and disable background throttling.
    await app.evaluate(({app:electronApp,BrowserWindow})=>{
      electronApp.focus?.({steal:true})
      for(const w of BrowserWindow.getAllWindows()){
        w.webContents.setBackgroundThrottling(false)
        w.setMinimumSize(960,640)
        w.setSize(1440,920)
        w.setPosition(30,24)
        w.show()
        w.focus()
      }
    })
    await page.bringToFront()
    await open()
    await checkMotion({app,page,profile,info,nav,eventually,ipc,open,chooseDir})
  }else if(nativePicker){
    const {checkPicker}=await import('./smoke-picker.mjs')
    await open()
    await checkPicker({app,page,profile,ffmpeg,info,all})
  }else if(fixes113){
    const {check113}=await import('./smoke-113.mjs')
    await open()
    await chooseDir(chosen)
    await check113({app,page,profile,staging,chosen,info,all,nav,eventually,reportDir})
  }else if(fixes112){
    const {check112}=await import('./smoke-112.mjs')
    await open()
    await chooseDir(chosen)
    await check112({app,page,profile,staging,chosen,ffmpeg,info,all,nav,eventually})
  }else if(fixes){
    const {checkFixes}=await import('./smoke-fixes.mjs')
    await open()
    await checkFixes({page,profile,staging,info,all,nav,eventually})
  }else{
    // Playwright checks consecutive animation frames before taking a screenshot.
    // Keep the hidden test client rendering as it would in the foreground.
    await app.evaluate(({BrowserWindow})=>{
      for(const w of BrowserWindow.getAllWindows())w.webContents.setBackgroundThrottling(false)
    })
    await chooseDir(chosen)
    await checkEditor({data,open,nav,chooseDir,ipc,all,eventually})
  }
  assert.equal(info.errors.length,0)
  assert.equal(info.externalRequests.length,0)
  info.pass=true
  console.log('PASS',info)
}catch(e){
  console.log('FAILED',e.stack||e.message)
  if(page){
    console.log((await page.locator('body').innerText({timeout:1000}).catch(()=>'' )).slice(-750))
    await page.screenshot({path:path.join(reportDir,'failure.png'),timeout:2000}).catch(()=>{})
  }
  console.log(info)
  info.pass=false;info.reason=e.message
  process.exitCode=1
}finally{
  const report = openOnly?'preview-open':mode==='clean'?'smoke':motion&&process.argv.includes('--measure-only')?'motion-before':mode
  fs.writeFileSync(path.join(reportDir,report+'.json'),JSON.stringify(info,null,2)+'\n')
  await app.close().catch(()=>{})
  if(info.pass&&!process.env.KEEP_EDITOR_SMOKE_PROFILE){
    const lab=fs.realpathSync(scratch)
    const target=fs.realpathSync(profile)
    if(target===profile && path.dirname(target)===lab && lab===scratch &&
      /^profile-[a-zA-Z0-9]{6}$/.test(path.basename(target)) && fs.existsSync(path.join(target,'installer.cjs'))){
      await fs.promises.rm(target,{recursive:true,force:true,maxRetries:6,retryDelay:225})
    }
  }
}

async function checkEditor({data,open,nav,chooseDir,ipc,all,eventually}){
  const tiles=page.locator('[data-gallery-scroll] button.msm-media-open:visible')
  const overlay=page.locator('[role="dialog"][aria-label="影像编辑器"]')
  async function checkOverlay(expected) {
    assert.match(await (await displayed(overlay)).getAttribute('src'),/^plugin:/)
    assert.equal(await overlay.locator('.mep-count').textContent(),'1 / '+expected)
    const selected=await overlay.locator('.mep-name strong').innerText()
    assert.ok(data.files.some(f=>f.fileName===selected))
    if(expected===2){
      const batch=path.join(profile,'批量')
      fs.mkdirSync(batch)
      await chooseDir(batch)
      await overlay.locator('.mep-tools').getByText('色彩',{exact:true}).click()
      await overlay.getByText('原图取色',{exact:true}).click()
      await overlay.locator('.mep-swatches button').nth(5).waitFor()
      await overlay.getByText('收藏',{exact:true}).click()
      await overlay.getByText('收藏色卡 · 1',{exact:true}).waitFor()
      info.checks.push('extract and save six-color palette')
      await overlay.locator('.mep-tools').getByText('滤镜',{exact:true}).click()
      await overlay.getByText('银盐',{exact:true}).click()
      await overlay.locator('.mep-confirm button').click()
      await overlay.getByText('WebP',{exact:true}).click()
      await overlay.getByText('同组图片 2 项',{exact:true}).click()
      await overlay.getByText('批量导出 2 项',{exact:true}).click()
      await page.getByText('选择文件夹',{exact:true}).click()
      await overlay.getByText(/已保存 2 个副本/).waitFor({timeout:20000})
      assert.equal(fs.readdirSync(batch).length,2)
      for(const name of fs.readdirSync(batch)){
        const image=sharp(path.join(batch,name))
        assert.equal((await image.metadata()).format,'webp')
        const [r,g,b]=(await image.stats()).channels
        assert.ok(Math.max(Math.abs(r.mean-g.mean),Math.abs(r.mean-b.mean))<1)
      }
      const individual=path.join(profile,'各自设置')
      fs.mkdirSync(individual)
      await chooseDir(individual)
      await overlay.getByText('各自设置',{exact:true}).click()
      await overlay.getByText('批量导出 2 项',{exact:true}).click()
      await page.getByText('选择文件夹',{exact:true}).click()
      await eventually(async()=>fs.readdirSync(individual).length===2)
      await page.locator('.me-progress').waitFor({state:'hidden'})
      assert.deepEqual(fs.readdirSync(individual).map(name=>path.extname(name)).sort(),['.jpg','.webp'])
      await chooseDir(chosen)
      info.checks.push('two monochrome WebP exports from gallery overlay','per-item settings keep untouched JPEG and edited WebP')
    }
    await overlay.locator('button[data-dialog-initial][title="关闭"]').click()
    await overlay.waitFor({state:'hidden'})
  }
  await tiles.first().click()
  const detail=page.locator('[role="dialog"]').filter({has:page.locator('button[title="影像编辑器"]')})
  await detail.locator('button[title="影像编辑器"]').click()
  await checkOverlay(1)
  await detail.locator('button[title="关闭"]').click()
  await detail.waitFor({state:'hidden'})
  info.checks.push('single photo action in host viewer')
  const selectMode=page.locator('[data-gallery-toolbar] [data-msm-select-trigger][title="多选照片"]')
  await selectMode.click()
  await tiles.nth(0).click()
  await tiles.nth(1).click()
  await page.locator('[data-msm-dock-scroll] button[title="影像编辑器"]').click()
  await checkOverlay(2)
  await selectMode.waitFor()
  info.checks.push('multi-select action in host gallery')
  await open()
  await page.locator('.me-tile').first().waitFor()
  await page.waitForFunction(()=>document.querySelector('.me-tile img')?.naturalWidth)
  await page.waitForFunction(()=>document.querySelector('.me-tile video')?.videoWidth===640)
  info.checks.push('offline gallery video frame')
  if(patchUpgrade==='1.3.0'){
    await nav('工坊')
    const stage=page.locator('.mes:visible')
    await stage.getByRole('button',{name:'项目和模板',exact:true}).click()
    const project=page.locator('.mes-shelf-list .me-row').filter({hasText:'升级前的回忆'})
    await project.getByRole('button',{name:'打开',exact:true}).click()
    await stage.locator('.met-rail').waitFor({timeout:25000})
    assert.equal(await stage.locator('.met-action[data-lane=main]').count(),1)
    assert.equal(await stage.locator('.met-action[data-lane=a],.met-action[data-lane=b],.met-action[data-lane=subs]').count(),0)
    assert.equal(await stage.getByRole('slider',{name:'视频进度'}).getAttribute('max'),'3000')
    await stage.getByRole('button',{name:'编辑字幕',exact:true}).click()
    await stage.getByText('字幕轨 · 0',{exact:true}).waitFor()
    await nav('整理')
    info.checks.push('1.3.0 单轨项目可在新版工坊直接打开，时长不变，新增两条叠加轨及字幕轨默认为空')
  }
  const shot=async name=>{
    await page.waitForTimeout(380)
    await page.locator('.me-root').screenshot({path:upgrade?undefined:path.join(reportDir,name+'.png'),animations:'disabled'})
    info.checks.push(name)
  }
  await page.locator('.me-root .me-notice').waitFor({state:'hidden'})
  await page.getByText('插件任务',{exact:true}).first().waitFor({state:'hidden',timeout:5500}).catch(()=>{})
  await shot('gallery')
  await page.getByText(/开始整理 ·/).click()
  await page.keyboard.press('ArrowUp')
  await nav('编辑')
  await page.getByText('继续滑卡',{exact:true}).click()
  await page.getByText('1 / 7',{exact:true}).waitFor()
  await page.getByText('提前结算',{exact:true}).click()
  await page.getByText('确认整理',{exact:true}).click()
  await page.locator('.me-controls').getByText('完成',{exact:true}).click()
  await page.getByText('下一组 · 6',{exact:true}).waitFor()
  await page.getByText('重置',{exact:true}).click()
  info.checks.push('preserve pending review and advance')
  await page.locator('.me-tile-photo').first().click()
  assert.match(await (await displayed(page)).getAttribute('src'),/^plugin:/)
  await page.getByText(/草稿已恢复/).first().waitFor()
  await page.locator('.mep-tools').getByText('滤镜',{exact:true}).click()
  assert.equal(await page.getByText('银盐',{exact:true}).getAttribute('aria-pressed'),'true')
  await page.locator('[aria-label="撤销 (Ctrl + Z)"]').click()
  await page.locator('[aria-label="重做 (Ctrl + Y)"]').click()
  await page.locator('[aria-label="恢复原始设置"]').click()
  info.checks.push('draft recovered from gallery action with history')
  await page.locator('.mep-tools').getByText('调整',{exact:true}).click()
  await page.getByText('检测人脸',{exact:true}).click()
  await page.locator('.mep-body').getByText(/检测到 \d+ 张人脸/).waitFor({timeout:18000})
  await page.locator('.mep-tools').getByText('选区',{exact:true}).click()
  await page.getByText('离线主体抠图',{exact:true}).click()
  await page.getByText('细化前景边缘',{exact:true}).waitFor()
  await page.waitForFunction(()=>document.querySelector('.mep-body [role=switch][aria-label="透明背景"][aria-checked=true],.mep-body [type=checkbox]:checked'),{},{timeout:18000})
  await page.getByText('细化前景边缘',{exact:true}).click()
  await page.locator('.mep-polygon').waitFor({timeout:15000})
  const vertices=page.locator('[data-point]')
  const count=await vertices.count()
  assert.ok(count>=3)
  const point=await vertices.evaluateAll(items=>items.map(item=>{
    const box=item.getBoundingClientRect()
    return [box.x+box.width/2,box.y+box.height/2]
  }).find(([x,y])=>document.elementFromPoint(x,y)?.matches('[data-point]')))
  assert.ok(point)
  await page.mouse.click(...point,{button:'right'})
  await eventually(async()=>await vertices.count()===count-1)
  await page.locator('[aria-label="撤销 (Ctrl + Z)"]').click()
  await eventually(async()=>await vertices.count()===count)
  info.checks.push('manual removal of a refined foreground vertex and undo')
  await shot('subject-outline')
  await page.getByText('完成并预览',{exact:true}).click()
  assert.match(await (await displayed(page)).getAttribute('src'),/\.png$/)
  await shot('cutout')
  await page.locator('[aria-label="恢复原始设置"]').click()
  await page.locator('.mep-tools').getByText('调整',{exact:true}).click()
  info.checks.push('offline YuNet, U2Netp, explicit refinement and preview')
  await displayed(page)
  await page.locator('[aria-label="原图亮度分布"]').waitFor()
  await shot('editor')
  await page.locator('.mep-tools').getByText('边框',{exact:true}).click()
  await page.getByText('信息卡',{exact:true}).click()
  await page.getByText('填入拍摄参数',{exact:true}).click()
  await page.waitForFunction(()=>document.querySelector('textarea[aria-label="信息卡文字"]')?.value.includes('MSM Fixture'))
  info.checks.push('host EXIF into photo card')
  await page.locator('.mep-confirm button').click()
  await page.getByText('试算完整成图大小',{exact:true}).click()
  await page.getByText('完整成图',{exact:true}).waitFor()
  assert.equal((await all()).files.length,7)
  info.checks.push('full resolution estimate without saving')
  for(let n=1;n<=2;n++){
    await page.getByText('导出副本',{exact:true}).click()
    await page.getByText('选择文件夹',{exact:true}).click()
    await page.locator('.me-progress').waitFor({state:'visible'})
    await page.locator('.me-progress').waitFor({state:'hidden'})
    assert.equal(fs.readdirSync(chosen).length,n)
  }
  const [a,b]=fs.readdirSync(chosen).map(f=>fs.readFileSync(path.join(chosen,f)))
  assert.ok(a.equals(b))
  assert.equal((await sharp(a).metadata()).exif,undefined)
  info.checks.push('folder export, collision handling and EXIF removal')
  await page.getByText('导出副本',{exact:true}).click()
  await page.getByRole('button',{name:'保存到图库',exact:true}).click()
  await eventually(async()=> (await all()).files.length===8)
  assert.equal((await all()).files.length,8)
  info.checks.push('export via library.import')
  await nav('整理')
  await page.getByText(/开始整理 ·/).click()
  await page.keyboard.press('ArrowLeft')
  await page.getByText('上一步',{exact:true}).click()
  await page.keyboard.press('ArrowRight')
  await page.getByText('提前结算',{exact:true}).click()
  await page.getByText('确认整理',{exact:true}).click()
  await page.getByText('撤销本组更改',{exact:true}).waitFor()
  assert.equal((await all()).files.filter(f=>f.isFavorite).length,1)
  await page.getByText('撤销本组更改',{exact:true}).click()
  await page.locator('.me-grid').waitFor()
  assert.equal((await all()).files.filter(f=>f.isFavorite).length,0)
  info.checks.push('swipe, undo, commit and restore')
  await page.getByText(/开始整理 ·/).click()
  await page.keyboard.press('ArrowLeft')
  await page.getByText('提前结算',{exact:true}).click()
  await page.getByText('确认整理',{exact:true}).click()
  await page.getByText('撤销本组更改',{exact:true}).waitFor()
  assert.equal((await all()).files.length,7)
  await page.getByText('撤销本组更改',{exact:true}).click()
  await page.locator('.me-grid').waitFor()
  assert.equal((await all()).files.length,8)
  info.checks.push('trash and restore')
  await page.getByText(/开始整理 ·/).click()
  const moveName=await page.locator('.me-caption b').textContent()
  const original=(await all()).files.find(f=>f.fileName===moveName).filePath
  assert.ok(original.startsWith(profile+path.sep))
  await page.keyboard.press('ArrowDown')
  await page.getByText('提前结算',{exact:true}).click()
  await page.getByText('确认整理',{exact:true}).click()
  await page.getByText('撤销本组更改',{exact:true}).waitFor()
  assert.ok(!fs.existsSync(original))
  await page.getByText('撤销本组更改',{exact:true}).click()
  await page.locator('.me-grid').waitFor()
  assert.ok(fs.existsSync(original))
  info.checks.push('real file transfer and history undo')
  await page.getByText('质量检查',{exact:true}).click()
  await page.getByText('开始检查',{exact:true}).click()
  await page.locator('[aria-label="质量结果"]').waitFor({timeout:30000})
  info.checks.push('quality scan')
  await nav('洞察')
  await page.getByText('生成洞察',{exact:true}).first().click()
  await page.getByText('更新洞察',{exact:true}).first().waitFor({timeout:25000})
  await page.waitForTimeout(4450)
  await shot('insights')
  await page.getByText('拍摄足迹',{exact:true}).click()
  await page.getByText('1 张含定位的照片',{exact:true}).waitFor()
  const globe=page.locator('.mi-globe canvas')
  if(await globe.isVisible()){
    await globe.click()
    info.checks.push('front globe marker selected by click')
  }else{
    await page.locator('.mi-card').filter({hasText:'常去地点'}).locator('button').first().click()
    info.checks.push('GPS rank picker fallback without WebGL')
  }
  await page.locator('.mi-story-foot').getByText('编辑',{exact:true}).waitFor()
  await page.locator('[aria-label="关闭回顾"]').click()
  await page.getByText('热力',{exact:true}).click()
  await page.locator('[aria-label="实拍经纬度热力"]').waitFor()
  info.checks.push('EXIF GPS and offline heat map')
  await nav('回顾')
  await shot('memories')
  await nav('整理')
  const night=page.locator('[title^="切换到夜间外观"]').first()
  if(await night.isVisible())await night.click()
  await nav('编辑')
  await shot('editor-night')
  await nav('整理')
  await page.locator('.me-tile-photo[title="测试录屏.mp4"]').click()
  await page.evaluate(async()=>{
    if(typeof window.showDirectoryPicker!=='function')throw Error('缺少文件夹选择器')
    const dir=await (await navigator.storage.getDirectory()).getDirectoryHandle('editor-test',{create:true})
    window.showDirectoryPicker=async()=>{window.chooserActivated=navigator.userActivation.isActive;return dir}
  })
  for(let i=0;i<2;i++){
    await page.getByText('压缩并另存',{exact:true}).click()
    await page.getByText('选择文件夹',{exact:true}).click()
    await page.locator('.me-progress').waitFor()
    await page.locator('.me-progress').waitFor({state:'hidden',timeout:15000})
  }
  assert.equal(await page.evaluate(()=>window.chooserActivated),true)
  const savedVideos=await page.evaluate(async()=>{
    const entries=[]
    for await(const [name,handle] of (await showDirectoryPicker()).entries()){
      const file=await handle.getFile()
      entries.push({name,size:file.size,magic:await file.slice(4,8).text()})
    }
    return entries
  })
  assert.equal(savedVideos.length,2)
  assert.ok(savedVideos.every(v=>v.size>10000&&v.magic==='ftyp'))
  assert.equal((await all()).files.length,8)
  info.checks.push('folder video via real sandbox directory handles with duplicate names and no library writes')
  await page.getByText('压缩并另存',{exact:true}).click()
  await page.getByText('压缩并入库',{exact:true}).click()
  await eventually(async()=> (await all()).files.length===9)
  const result=(await all()).files.find(f=>f.fileName==='测试录屏-压缩.mp4')
  assert.ok(result.filePath.startsWith(profile+path.sep))
  execFileSync(ffmpeg,['-v','error','-xerror','-i',result.filePath,'-f','null','-'],{windowsHide:true})
  assert.ok(fs.existsSync(clip))
  info.checks.push('packaged FFmpeg to playable video via host import')
  await nav('整理')
  const added=new DatabaseSync(path.join(profile,'database/meow_star_map.db'))
  const addFile=async file=>{
    const p=path.join(staging,file)
    const {width,height}=await sharp(p).metadata()
    const stamp='2026-11-01T14:21:43.000Z'
    added.prepare("INSERT INTO media_files(file_path,file_name,file_type,file_ext,file_size,width,height,created_at,modified_at,source_path,indexed_at,album_key) VALUES(?,?,'image',?,?,?,?,?,?,?,?,'custom:复核测试')").run(p,file,path.extname(file),fs.statSync(p).size,width,height,stamp,stamp,staging,stamp)
  }
  const animated=Buffer.alloc(64*32*3*2)
  for(let i=0;i<64*32;i++){animated[3*i]=255;animated[3*(i+64*32)+2]=255}
  await sharp(animated,{raw:{width:64,height:64,channels:3,pageHeight:32}}).gif({delay:[100,100]}).toFile(path.join(staging,'双色.gif'))
  await addFile('双色.gif')
  const copy=data.files.find(f=>f.fileName.includes('hero-02'))
  fs.copyFileSync(copy.filePath,path.join(staging,'相同副本.jpg'))
  await addFile('相同副本.jpg')
  added.close()
  await page.locator('[aria-label="刷新图库"]').click()
  await page.locator('[title="双色.gif"]').first().waitFor()
  await pickOption(page.locator('[aria-label="媒体类型"]'),'animated')
  await eventually(async()=>await page.locator('.me-tile').count()===1)
  await page.locator('.me-tile-photo[title="双色.gif"]').click()
  await page.locator('[aria-label="下一帧"]').click()
  assert.equal(await page.locator('[aria-label="当前帧或页"]').inputValue(),'2')
  await page.locator('.mep-tools').getByText('导出',{exact:true}).click()
  await page.getByText('PNG',{exact:true}).first().click()
  await page.getByText('全部 2 帧或页分别导出',{exact:true}).click()
  const frames=path.join(profile,'逐帧')
  fs.mkdirSync(frames)
  await chooseDir(frames)
  await page.getByText('逐帧导出 2 项',{exact:true}).click()
  await page.getByText('选择文件夹',{exact:true}).click()
  await eventually(async()=>fs.readdirSync(frames).length===2)
  assert.deepEqual(fs.readdirSync(frames),['双色-编辑-第001帧.png','双色-编辑-第002帧.png'])
  await nav('整理')
  await pickOption(page.locator('[aria-label="媒体类型"]'),'')
  info.checks.push('animated GIF filter, select frame, export all numbered PNG frames')
  const action=makeAction(page)
  await action('智能整理')
  await action('开始扫描')
  const cards=page.locator('.mr-card')
  await cards.nth(1).waitFor()
  assert.equal(await page.locator('.mr-card input:checked').count(),0)
  await page.locator('.me-notice').waitFor({state:'hidden'})
  await shot('duplicates')
  await cards.first().locator('input').check()
  assert.ok(await cards.nth(1).locator('input').isDisabled())
  await action('回收已选 1 张')
  await action('取消')
  assert.equal((await all()).files.length,11)
  await action('回收已选 1 张')
  await action('确认回收')
  await page.getByText('撤销本次回收',{exact:true}).waitFor()
  assert.equal((await all()).files.length,10)
  await action('撤销本次回收')
  await eventually(async()=> (await all()).files.length===11)
  info.checks.push('duplicate review enforces one retained, confirmation and exact rollback')
  await action('相似照片')
  await action('开始扫描')
  await cards.nth(1).waitFor()
  await pickOption(page.locator('[aria-label="相似度阈值"]'),'4')
  await cards.nth(1).waitFor()
  await action('人脸检测')
  await action('开始扫描')
  await page.locator('.mr-card').first().waitFor({timeout:25000})
  await page.getByText('只看检测到人脸的照片',{exact:true}).click()
  await page.locator('.mr-card .me-face-box').first().waitFor()
  assert.match(await page.locator('.mr-card .me-face-box b').first().innerText(),/^\d+%$/)
  await page.locator('.me-notice').waitFor({state:'hidden'})
  await shot('faces')
  await action('返回图库')
  info.checks.push('similarity threshold and game image face scan')
  await page.locator('.me-find input').fill('hero-02')
  await action('套装标注')
  await page.locator('[aria-label="匹配内容"]').fill('hero-02')
  await page.locator('[aria-label="建议套装"]').fill('花园漫步')
  await action('添加规则')
  await action('采用建议')
  await action('确认标注')
  await page.locator('.mr-outfit-list').getByText('花园漫步',{exact:true}).first().waitFor()
  await page.locator('.me-notice').waitFor({state:'hidden'})
  await shot('outfits')
  await page.locator('[aria-label="套装名称"]').fill('暂存套装')
  await action('应用标注')
  await action('确认标注')
  await page.locator('.mr-outfit-list small').first().filter({hasText:'暂存套装'}).waitFor()
  await action('恢复原值')
  await action('确认恢复')
  await page.locator('.mr-outfit-list small').first().filter({hasNotText:'暂存套装'}).waitFor()
  await action('采用建议')
  await action('确认标注')
  await page.locator('.mr-outfit-list small').first().filter({hasText:'花园漫步'}).waitFor()
  info.checks.push('manual outfit override and restore original value')
  await action('返回图库')
  await page.locator('.me-find input').fill('花园漫步')
  assert.ok(await page.locator('.me-tile').count()>=1)
  await page.locator('[aria-label="编辑器设置"]').click()
  await action('清理缓存')
  await page.locator('.me-dialog').waitFor({state:'hidden'})
  await page.reload()
  await page.waitForFunction(()=>!!window.msm)
  await open()
  await page.locator('.me-find input').fill('花园漫步')
  await page.locator('.me-tile').first().waitFor()
  await page.locator('.me-find input').fill('双色.gif')
  await page.locator('.me-tile-photo[title="双色.gif"]').click()
  await page.getByText(/草稿已恢复/).first().waitFor()
  await page.locator('[aria-label="当前帧或页"]').waitFor()
  assert.equal(await page.locator('[aria-label="当前帧或页"]').inputValue(),'2')
  info.checks.push('confirmed outfit rule, search, draft and frame selection survive cache clear and reload')
  await page.locator('[aria-label="查看原图 (B)"]').click()
  const originalFrame=await displayed(page,1,'原图')
  assert.match(await originalFrame.getAttribute('src'),/^plugin:/)
  await assertChannel(originalFrame,2)
  await page.locator('[aria-label="查看原图 (B)"]').click()
  await nav('整理')
  const gif=path.join(staging,'双色.gif')
  const ts=Date.now()/1000+60
  fs.utimesSync(gif,ts,ts)
  await page.locator('.me-tile-photo[title="双色.gif"]').click()
  await page.getByText('原文件已变化',{exact:true}).waitFor()
  await action('仍然恢复')
  await page.locator('[aria-label="当前帧或页"]').waitFor()
  assert.equal(await page.locator('[aria-label="当前帧或页"]').inputValue(),'2')
  await page.locator('[aria-label="编辑器设置"]').click()
  await action('清空草稿')
  await page.getByText('清空所有编辑草稿？',{exact:true}).waitFor()
  await action('清空草稿')
  await page.locator('[aria-label="当前帧或页"]').waitFor()
  await eventually(async()=>await page.locator('[aria-label="当前帧或页"]').inputValue()==='1')
  await nav('整理')
  await page.locator('.me-find input').fill('花园漫步')
  await page.locator('.me-tile').first().waitFor()
  info.checks.push('frame-specific compare, source change prompt and clear drafts keeps outfits')
  await ipc('plugins:set-enabled',{name,enabled:false})
  await page.waitForTimeout(550)
  await ipc('plugins:set-enabled',{name,enabled:true})
  await eventually(async()=>{
    try{return (await ipc('plugins:handler-call',{plugin:name,name:'info'})).value.version===1}catch{return false}
  })
  info.checks.push('disable and enable')
  for(const name of [...pkgs].reverse()){
    await ipc('plugins:set-enabled',{name,enabled:false})
    await page.waitForTimeout(500)
    assert.equal((await ipc('plugins:uninstall',{name})).ok,true)
    assert.equal(fs.existsSync(path.join(profile,'plugins',name)),false)
  }
  assert.equal((await all()).files.length,11)
  info.checks.push('uninstall preserves library')
}
