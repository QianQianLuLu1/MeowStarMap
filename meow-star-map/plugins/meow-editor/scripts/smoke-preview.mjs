import assert from 'node:assert/strict'
import sharp from 'sharp'
import fs from 'node:fs'
import path from 'node:path'
import {checkProfile} from './smoke-profile.mjs'
import {DatabaseSync} from 'node:sqlite'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {makeAction} from './smoke-select.mjs'

export async function displayed(root,page=0,alt='编辑预览'){
  const stage=root.locator('.mep-stage[aria-busy="false"][data-preview="final"][data-page="'+page+'"]:visible:not(:has([role="alert"]))')
  // A refining JPEG is the last layer. The previous decoded frame is removed
  // only after the incoming layer finishes, or when a newer frame interrupts.
  const img=stage.locator('img[alt="'+alt+'"]').last()
  await img.waitFor()
  await img.evaluate(async el=>{
    await Promise.allSettled(el.getAnimations().map(a=>a.finished))
    if(!el.complete||!el.naturalWidth)throw Error('未完成图片解码')
  })
  assert.equal(await stage.locator('.mep-pixels img').count(),1,'精确预览结束后只保留一层图片')
  return img
}

async function pixels(node){
  const bytes=await node.screenshot({animations:'disabled'})
  return sharp(bytes).removeAlpha().resize(80,45,{fit:'fill'}).raw().toBuffer()
}
function difference(a,b){
  return Math.round(a.reduce((sum,x,i)=>sum+Math.abs(x-b[i]),0)/a.length*100)/100
}
export async function assertChannel(img,channel){
  const image=await pixels(img)
  const center=3*(22*80+40)
  const rgb=Array.from(image.subarray(center,center+3))
  assert.ok(rgb.every((value,i)=>i===channel?value>210:value<35),'画面中心像素不正确 '+rgb)
}

// Hold a single decode after Chromium has read the private file. The next
// image can complete independently, including an edit returning to the same key.
async function holdDecode(page){
  await page.evaluate(()=>{
    const proto=HTMLImageElement.prototype
    const original=proto.decode
    const {promise,resolve}=Promise.withResolvers()
    window.previewGate={release:resolve}
    proto.decode=async function(){
      if(!this.src.startsWith('plugin:'))return original.call(this)
      proto.decode=original
      await original.call(this)
      window.previewGate.waiting=true
      const fail=await promise
      if(fail)throw Error('模拟图片解码失败')
    }
  })
}
async function releaseDecode(page,fail=false){
  await page.evaluate(async fail=>{
    window.previewGate.release(fail)
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    delete window.previewGate
  },fail)
}
async function setRange(page,name,value){
  await page.locator('input[aria-label="'+name+'"]').evaluate((el,value)=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,String(value))
    el.dispatchEvent(new Event('input',{bubbles:true}))
  },value)
}

async function verifySwitches(page,info){
  const stage=page.locator('.mep-stage')
  const picture=stage.locator('.mep-picture')
  const current=()=>picture.locator('img[alt="编辑预览"]').getAttribute('src')
  const wait=()=>page.waitForFunction(()=>window.previewGate?.waiting)
  const input=value=>setRange(page,'曝光',value)
  await displayed(page)
  const before=await pixels(picture)
  await holdDecode(page)
  await input(1.5)
  await wait()
  const local=await pixels(picture)
  assert.equal(await stage.getAttribute('aria-busy'),'true')
  await releaseDecode(page)
  await displayed(page)
  const after=await pixels(picture)
  info.pixelDifferences={originalToLocal:difference(before,local),localToFinal:difference(local,after)}
  assert.ok(info.pixelDifferences.originalToLocal>16)
  assert.ok(info.pixelDifferences.localToFinal<6)
  info.checks.push('actual exposure pixels change before final decode and match the final result')

  const detailPixels=async()=>sharp(await picture.screenshot({animations:'disabled'})).removeAlpha().raw().toBuffer()
  const unsharpened=await detailPixels()
  await holdDecode(page)
  await setRange(page,'锐化',85)
  await wait()
  const sharpened=await detailPixels()
  await releaseDecode(page)
  await displayed(page)
  const exact=await detailPixels()
  info.detailDifferences={originalToLocal:difference(unsharpened,sharpened),localToFinal:difference(sharpened,exact)}
  assert.ok(info.detailDifferences.originalToLocal>0,'锐化操作应在精确解码完成前提供可见反馈')
  await setRange(page,'锐化',0)
  await displayed(page)
  info.checks.push('actual sharpening pixels change while the exact frame is still decoding')

  for(const fail of [false,true]){
    await holdDecode(page)
    await input(-1.5)
    await wait()
    await input(.65)
    await displayed(page)
    const src=await current()
    await releaseDecode(page,fail)
    assert.equal(await current(),src)
    assert.equal(await stage.locator('[role=alert]').count(),0)
    await input(0)
    await displayed(page)
  }
  info.checks.push('late decoded pixels and late failures cannot replace a newer result')

  await holdDecode(page)
  await input(.9)
  await wait()
  const last=await current()
  await releaseDecode(page,true)
  await stage.getByText('无法显示画面').waitFor()
  assert.equal(await current(),last)
  await stage.getByText('重新加载').click()
  await displayed(page)
  assert.notEqual(await current(),last)
  assert.equal(await stage.locator('[role=alert]').count(),0)
  info.checks.push('failed decode preserves a visible image and same-key retry succeeds')
}

async function verifyRestore({page,nav,info}){
  await nav('整理')
  await page.locator('.me-tile-photo[title*="hero-01-"]').click()
  await displayed(page)
  assert.equal(await page.locator('input[aria-label="曝光"]').inputValue(),'0.9')
  const changes=await page.evaluate(async()=>{
    const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
    const slider=document.querySelector('input[aria-label="曝光"]')
    const stage=document.querySelector('.mep-stage')
    const tables=new Set()
    for(let i=0;i<30;i++){
      set.call(slider,String(.95+i*.05))
      slider.dispatchEvent(new Event('input',{bubbles:true}))
      await new Promise(resolve=>requestAnimationFrame(resolve))
      const table=stage.querySelector('feFuncR')?.getAttribute('tableValues')
      if(table)tables.add(table)
    }
    return tables.size
  })
  assert.ok(changes>20,'恢复调色草稿后缺少即时预览 '+changes)
  await displayed(page)
  info.checks.push('continuous feedback starts on the first drag after restoring a graded draft')
}

async function holdWorkerResult({app,page,info}){
  // Delay the host's real result without blocking IPC for later operations.
  await app.evaluate(({ipcMain})=>{
    const handlers=ipcMain._invokeHandlers,original=handlers.get('contract:call')
    const {promise,resolve}=Promise.withResolvers()
    const gate=globalThis.holdFrame={waiting:false,release:resolve}
    handlers.set('contract:call',async(event,channel,args)=>{
      const result=await original(event,channel,args)
      if(channel==='plugins:handler-call'&&args.plugin==='meow.editor'&&args.name==='status'&&
        result?.value?.state==='done'&&result.value.value?.url){
        handlers.set('contract:call',original)
        gate.waiting=true
        await promise
      }
      return result
    })
  })
  await setRange(page,'曝光',-.9)
  await page.waitForFunction(()=>document.querySelector('.mep-stage')?.dataset.preview==='local')
  for(let i=0;i<60&&!await app.evaluate(()=>globalThis.holdFrame.waiting);i++)await page.waitForTimeout(50)
  assert.equal(await app.evaluate(()=>globalThis.holdFrame.waiting),true)
  const stage=page.locator('.mep-stage')
  const before=await pixels(stage.locator('.mep-picture'))
  await setRange(page,'曝光',1.2)
  await page.waitForTimeout(200)
  const changed=await pixels(stage.locator('.mep-picture'))
  assert.ok(difference(before,changed)>20,'后台挂起时仍应对输入提供即时反馈')
  assert.equal(await stage.getAttribute('aria-busy'),'true')
  await app.evaluate(()=>{globalThis.holdFrame.release();delete globalThis.holdFrame})
  await displayed(page)
  assert.ok(difference(changed,await pixels(stage.locator('.mep-picture')))<6)
  info.checks.push('a delayed host reply cannot block local edits or publish an outdated frame')
}

async function observePreviewJobs(app){
  await app.evaluate(({ipcMain})=>{
    const handlers=ipcMain._invokeHandlers,original=handlers.get('contract:call')
    const stats={final:0,fast:0,base:0,cancel:0}
    const previewIds=new Set()
    globalThis.previewCounts=stats
    handlers.set('contract:call',async(event,channel,args)=>{
      const result=await original(event,channel,args)
      if(channel==='plugins:handler-call'&&args.plugin==='meow.editor'){
        if(args.name==='start'&&args.payload?.type==='preview'){
          stats[args.payload.payload.phase||'final']++
          const id=result?.value?.value?.id||result?.value?.id
          if(id)previewIds.add(id)
        }
        if(args.name==='cancel'&&previewIds.has(args.payload.id))stats.cancel++
      }
      return result
    })
  })
}
const requests=app=>app.evaluate(()=>({...globalThis.previewCounts}))

// Separate this probe from the latency measurements. A drag just slower than
// 145 ms starts new work while the previous exact JPEG is still in progress.
// Sample only the temporary client's worker. Short-lived processes can be missed.
async function checkOverlap({app,page,profile,info,baseline}){
  const tag=path.basename(profile)
  assert.match(tag,/^profile-[a-zA-Z0-9]{6}$/)
  const script=`
    $ErrorActionPreference='Stop'
    $watch=[Diagnostics.Stopwatch]::StartNew()
    do {
      Get-CimInstance -Query "SELECT ProcessId FROM Win32_Process WHERE Name='electron.exe' AND CommandLine LIKE '%${tag}%worker.mjs%'" |
        Select-Object -ExpandProperty ProcessId
      Start-Sleep -Milliseconds 60
    } while ($watch.ElapsedMilliseconds -lt 2200)
  `
  const start=await requests(app)
  const [{stdout}]=await Promise.all([
    promisify(execFile)('pwsh.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:10000}),
    page.evaluate(async()=>{
      const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
      const slider=document.querySelector('input[aria-label="曝光"]')
      for(let i=1;i<=12;i++){
        set.call(slider,String(i/10))
        slider.dispatchEvent(new Event('input',{bubbles:true}))
        await new Promise(resolve=>setTimeout(resolve,170))
      }
    })
  ])
  if(baseline)await page.waitForFunction(()=>!document.querySelector('.mep-stage').textContent.includes('生成预览')&&
    document.querySelector('.mep-picture img')?.naturalWidth===1600)
  else await displayed(page)
  const end=await requests(app)
  const observedWorkers=new Set(stdout.match(/\d+/g)).size
  info.overlap={inputs:12,intervalMs:170,final:end.final-start.final,cancel:end.cancel-start.cancel,observedWorkers}
  if(!baseline){
    assert.equal(info.overlap.cancel,0)
    assert.equal(observedWorkers,1,'连续调色时应保持同一计算进程')
    await setRange(page,'曝光',0)
    await displayed(page)
  }
  info.checks.push('overlapping edits spaced 170 ms apart with host job counts and isolated worker sampling')
}

async function checkTools(app,page,info){
  const root=page.locator('.me-root')
  const tool=name=>root.locator('.mep-tools').getByText(name,{exact:true}).click()
  const action=makeAction(page,root)
  const clickTitle=name=>root.locator('[aria-label="'+name+'"]').click()
  const picture=root.locator('.mep-picture')
  const drag=async (from,to)=>{
    await page.mouse.move(...from)
    await page.mouse.down()
    await page.mouse.move(...to,{steps:12})
    await page.mouse.up()
  }
  const position=async(x,y)=>{
    const box=await picture.boundingBox()
    return [box.x+x*box.width,box.y+y*box.height]
  }
  await page.keyboard.press('b')
  assert.match(await (await displayed(root,0,'原图')).getAttribute('src'),/^media:/)
  await page.keyboard.press('b')
  await displayed(root)
  await tool('滤镜')
  await action('胶片')
  await action('青橙')
  await action('银盐')
  await displayed(root)
  const noir=await pixels(picture)
  assert.ok(noir.every((v,i)=>Math.abs(v-noir[i-i%3])<=2))
  await clickTitle('撤销 (Ctrl + Z)')
  await displayed(root)
  assert.ok(difference(noir,await pixels(picture))>5)
  await clickTitle('重做 (Ctrl + Y)')
  await displayed(root)
  assert.ok(difference(noir,await pixels(picture))<1)
  await clickTitle('恢复原始设置')
  await displayed(root)
  info.checks.push('original photo compare, rapid preset changes and undo/redo with actual pixel checks')

  await tool('裁切')
  await action('在原图上框选')
  await displayed(root)
  const cropJobs=await requests(app)
  await drag(await position(.15,.1),await position(.7,.85))
  const crop=root.locator('.mep-selection')
  await crop.waitFor()
  const corner=await root.locator('[data-corner=br]').boundingBox()
  await drag([corner.x+corner.width/2,corner.y+corner.height/2],await position(.65,.9))
  const initial=await crop.boundingBox()
  await drag(await position(.45,.5),await position(.54,.54))
  const moved=await crop.boundingBox()
  assert.ok(moved.x>initial.x&&moved.y>initial.y)
  assert.deepEqual(await requests(app),cropJobs)
  await action('完成取景')
  const cropped=await displayed(root)
  const aspect=await cropped.evaluate(img=>img.naturalWidth/img.naturalHeight)
  assert.ok(aspect>1&&aspect<1.24,'裁切显示比例 '+aspect)
  info.checks.push('crop, corner resize and moving the selection are local, final pixels use the crop')

  await tool('选区')
  for(const label of ['前景轮廓','调色保护区']){
    const section=root.locator('.mep-section').filter({has:page.getByText(label,{exact:true})})
    await section.getByText('开始圈选',{exact:true}).click()
    await displayed(root)
    const jobs=await requests(app)
    const points=picture.locator('[data-point]')
    for(const xy of [[.18,.2],[.8,.2],[.65,.75],[.3,.75]])await page.mouse.click(...await position(...xy))
    assert.equal(await points.count(),4)
    await drag(await position(.8,.2),await position(.72,.3))
    assert.equal(await points.count(),4)
    await points.nth(1).click({button:'right'})
    assert.equal(await points.count(),3)
    await clickTitle('撤销 (Ctrl + Z)')
    assert.equal(await points.count(),4)
    assert.deepEqual(await requests(app),jobs)
    await section.getByText('完成圈选',{exact:true}).click()
    await displayed(root)
  }
  info.checks.push('subject and protection editing keeps the same base while adding, moving, removing and undoing points')
  await tool('调整')
  await action('检测人脸')
  await root.locator('.mep-body').getByText(/检测到 \d+ 张人脸/).waitFor({timeout:18000})
  await displayed(root)
  const faces=Number((await root.locator('.mep-body').getByText(/检测到 \d+ 张人脸/).innerText()).match(/\d+/)[0])
  assert.equal(await picture.locator('.me-face-box').count(),faces)
  await action('结束操作')
  await displayed(root)
  await tool('色彩')
  await action('画面取色')
  await page.mouse.click(...await position(.5,.6))
  await root.locator('.mep-swatches button').first().waitFor()
  info.checks.push('face overlays correspond to the current image and sampling works after temporary frames')
}

async function checkPages({app,page,nav,staging,profile,info}){
  await nav('整理')
  checkProfile(profile,staging)
  const root=page.locator('.me-root')
  const raw=Buffer.alloc(128*80*3*3)
  for(let i=0;i<128*80*3;i++)raw[i*3+Math.floor(i/(128*80))]=255
  const formats=['gif','webp','tiff']
  const db=new DatabaseSync(path.join(profile,'database/meow_star_map.db'))
  try{
    for(const format of formats){
      const name='三色.'+format,file=path.join(staging,name),date='2026-11-02T12:00:00.000Z'
      const options=format==='tiff'?{compression:'none'}:{lossless:true,delay:[80,90,100]}
      await sharp(raw,{raw:{width:128,height:240,pageHeight:80,channels:3}})[format](options).toFile(file)
      db.prepare("INSERT INTO media_files(file_path,file_name,file_type,file_ext,file_size,created_at,modified_at,source_path,indexed_at,album_key) VALUES(?,?,'image',?,?,?,?,?,?,'custom:预览')").run(
        file,name,'.'+format,fs.statSync(file).size,date,date,staging,date)
    }
  }finally{db.close()}
  await root.locator('[aria-label="刷新图库"]').click()
  const compare=()=>root.locator('[aria-label="查看原图 (B)"]').click()
  const next=()=>root.locator('[aria-label="下一帧"]').click()
  for(const format of formats){
    await root.locator('.me-tile-photo[title="三色.'+format+'"]').click()
    await assertChannel(await displayed(root),0)
    await next()
    await next()
    await assertChannel(await displayed(root,2),2)
    await holdDecode(page)
    await compare()
    await page.waitForFunction(()=>window.previewGate.waiting)
    const stage=root.locator('.mep-stage')
    assert.ok(await stage.locator('img[alt="编辑预览"]').isVisible(),'对比解码期间旧画面必须保留')
    await releaseDecode(page)
    const original=await displayed(root,2,'原图')
    assert.match(await original.getAttribute('src'),/^plugin:.*\.png$/)
    await assertChannel(original,2)
    await setRange(page,'当前帧或页',2)
    await assertChannel(await displayed(root,1,'原图'),1)
    await compare()
    await assertChannel(await displayed(root,1),1)
    if(format==='gif'){
      // Start dragging before the ungraded pixels for the new page arrive.
      // Changing exposure must not invalidate that shared decode.
      await setRange(page,'曝光',.25)
      await displayed(root,1)
      const start=await requests(app)
      await holdDecode(page)
      await next()
      await page.waitForFunction(()=>window.previewGate?.waiting)
      const local=await page.evaluate(async()=>{
        const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
        const slider=document.querySelector('input[aria-label="曝光"]')
        const stage=document.querySelector('.mep-stage')
        const updates=new Set()
        for(let i=0;i<32;i++){
          set.call(slider,String(.3+i*.05))
          slider.dispatchEvent(new Event('input',{bubbles:true}))
          if(i===6)window.previewGate.release()
          await new Promise(resolve=>requestAnimationFrame(resolve))
          if(stage.dataset.page==='2'&&stage.dataset.preview==='local'){
            updates.add(stage.querySelector('feFuncR').getAttribute('tableValues'))
          }
        }
        delete window.previewGate
        return updates.size
      })
      await assertChannel(await displayed(root,2),2)
      assert.equal((await requests(app)).base-start.base,1,'拖动期间应复用新一页的同一次底图解码')
      assert.ok(local>=20,'换页后连续调色时更新不足 '+local)
      info.checks.push('a pending neutral frame is decoded once and feeds the latest slider position across a page change')
    }
    await nav('整理')
    info.checks.push(format+' selected frame, held original decode, original page change and return with RGB checks')
  }
  const counts=await requests(app)
  await root.locator('.me-tile-photo[title="测试录屏.mp4"]').click()
  await root.locator('.mep-stage video').waitFor()
  await page.waitForTimeout(400)
  assert.deepEqual(await requests(app),counts)
  info.checks.push('video opens without any image preview jobs')
}

// Observe frames in the isolated Electron client. Navigation and controls are the same
// for the two ZIPs. An input event or a worker reply alone does not count as a frame.
async function measure(page){
  return page.evaluate(async()=>{
    const stage=document.querySelector('.mep-stage')
    const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(performance.now())))
    const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
    const round=n=>Math.round(n*10)/10
    const exposure=document.querySelector('[aria-label="曝光"]')
    const sharpen=document.querySelector('[aria-label="锐化"]')
    const state={blank:0,loading:0,shift:0,frames:0}
    const layout=[stage,stage.querySelector('.mep-picture'),exposure].map(el=>[el,el.getBoundingClientRect()])
    function read(){
      state.frames++
      const img=stage.querySelector('.mep-picture img[alt="编辑预览"]')
      if(!img?.complete||!img.naturalWidth||!img.getClientRects().length){
        state.blank++
        return {}
      }
      if(stage.textContent.includes('生成预览'))state.loading++
      if(layout.some(([el,area])=>{
        const box=el.getBoundingClientRect()
        return ['width','height','x','y'].some(k=>box[k]!==area[k])
      }))state.shift++
      const filter=getComputedStyle(img).filter
      const curve=filter==='none'?'':stage.querySelector('feFuncR')?.getAttribute('tableValues')
      const detail=stage.querySelector('feConvolveMatrix')?.getAttribute('kernelMatrix')||''
      return {image:img.currentSrc,visual:img.currentSrc+filter+curve+detail,
        ready:stage.getAttribute('aria-busy')!=='true'&&!stage.textContent.includes('生成预览')&&!img.getAnimations().length}
    }
    function input(node,value){
      set.call(node,String(value))
      node.dispatchEvent(new Event('input',{bubbles:true}))
    }
    async function change(node,value){
      await frame()
      const initial=read()
      const start=performance.now()
      input(node,value)
      let first=null
      for(;;){
        const elapsed=round((await frame())-start)
        const current=read()
        if(current.visual&&current.visual!==initial.visual&&first===null)first=elapsed
        if(current.ready&&current.image!==initial.image&&first!==null)return {first,settled:elapsed}
        if(elapsed>6000)throw Error('预览未更新 '+node.ariaLabel+' '+value+' '+stage.textContent)
      }
    }
    const runs=[]
    for(let i=0;i<3;i++){
      const tone=[],detail=[]
      for(const value of [.5,1,-.6,.35,-.3,1.2,.25,0])tone.push(await change(exposure,value))
      for(const value of [25,65,40,0])detail.push(await change(sharpen,value))
      const start=await frame()
      let last=read(),feedback=0,lastInput
      for(let j=1;j<=45;j++){
        lastInput=performance.now()
        input(exposure,j*.05)
        await frame()
        const current=read()
        if(current.visual&&current.visual!==last.visual)feedback++
        last=current
      }
      let now=performance.now()
      do{
        now=await frame()
        last=read()
        if(now-start>9000)throw Error('连续操作未完成')
      }while(!last.ready)
      const continuous={inputs:45,feedback,tailMs:round(now-lastInput)}
      await change(exposure,0)
      runs.push({tone,detail,continuous})
    }
    return {runs,...state}
  })
}

export async function checkPreview(options){
  const {app,page,info,baseline}=options
  const root=page.locator('.me-root')
  const tile=root.locator('.me-tile-photo[title*="hero-01-"]')
  await tile.evaluate(el=>el.addEventListener('click',()=>{
    const start=performance.now()
    const source=el.querySelector('img')
    const id=el.closest('[data-media-id]')?.dataset.mediaId
    const opening=window.meowPreviewOpen={
      sourceReady:!!source?.naturalWidth,posterMs:null,posterFrames:0,emptyFrames:0,wrongFrames:0,overlapFrames:0
    }
    function read(){
      const img=document.querySelector('.mep-picture img[alt="编辑预览"]')
      const poster=document.querySelector('.me-photo-handoff')
      const ms=Math.round((performance.now()-start)*10)/10
      const visible=img?.complete&&img.naturalWidth&&img.getClientRects().length
      if(poster?.getBoundingClientRect().width){
        opening.posterMs??=ms
        opening.posterFrames++
        if(id&&poster.dataset.mediaId!==id)opening.wrongFrames++
        if(visible)opening.overlapFrames++
      }else if(!visible&&document.querySelector('.mep-stage'))opening.emptyFrames++
      if(visible){
        if(!opening.firstWidth){opening.firstWidth=img.naturalWidth;opening.firstMs=ms}
        if(img.naturalWidth===1600&&!img.getAnimations().length){opening.finalMs=ms;return}
      }
      if(ms<8000)requestAnimationFrame(read)
    }
    requestAnimationFrame(read)
  },{once:true,capture:true}))
  await tile.click()
  await page.waitForFunction(()=>window.meowPreviewOpen?.finalMs)
  info.open=await page.evaluate(()=>window.meowPreviewOpen)
  assert.equal(info.open.wrongFrames+info.open.overlapFrames,0,'临时画面始终属于当前文件，真预览首帧到达时移除')
  if(info.open.sourceReady&&info.open.posterFrames)assert.equal(info.open.emptyFrames,0,'已解码封面应连续衔接首图')
  if(options.openOnly){
    assert.ok(info.open.firstWidth>0&&info.open.finalMs>=info.open.firstMs)
    info.checks.push('first visible image and settled 1600 px preview in a fresh host process')
    return
  }
  await root.locator('[aria-label="原图亮度分布"]').waitFor()
  await observePreviewJobs(app)
  info.timings=await measure(page)
  info.jobs=await requests(app)
  console.log(JSON.stringify(info.timings))
  info.checks.push('three real desktop runs with exposure, sharpening and 45 consecutive slider inputs')
  await checkOverlap(options)
  if(baseline)return
  const {runs,blank,shift,loading}=info.timings
  assert.equal(blank,0)
  assert.equal(shift,0)
  assert.equal(loading,0)
  assert.equal(info.jobs.cancel,0)
  assert.equal(info.jobs.final,42)
  for(const run of runs)assert.ok(run.continuous.feedback>=30,'滑动过程中至少应有 30 帧显示参数变化')
  info.checks.push('no blank frames, layout shift or loading indicator during edits')
  await verifySwitches(page,info)
  await verifyRestore(options)
  await holdWorkerResult(options)
  await checkTools(app,page,info)
  await checkPages(options)
}
