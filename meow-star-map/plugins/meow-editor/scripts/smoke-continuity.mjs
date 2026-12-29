// No real files or media operations. Exercise the bundled Workbench with a
// slow, deterministic host at its normal plugin boundary.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { build } from 'esbuild'
import { browserPath } from './browser-path.mjs'

const fixture = `
import {App} from './src/ui/App.jsx'
import {createRoot} from 'react-dom/client'
import {createFallbackMotionApi} from './src/ui/motion/settings.js'
import {activity,budgetGate} from './src/ui/motion/pressure.js'
const motion=createFallbackMotionApi(matchMedia('(prefers-reduced-motion: reduce)'))
motion.setPreferences({mode:'full'})
const files=Array.from({length:5000},(_,i)=>({id:i+1,fileName:'img'+(i+1)+'.jpg',filePath:String(i+1),fileType:'image',width:640,height:480,format:'jpeg',fileExt:'.jpg',fileSize:12345,createdAt:new Date(Date.UTC(2026,11,1)-i*3600000).toISOString(),modifiedAt:'2026-12-01T00:00:00Z',albumKey:'custom:o',isFavorite:false, isDeleted:false,isCorrupted:false,isMissing:false,tags:[]}))
const url=n=>'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="hsl('+Number(n)*52+' 70% 45%)"/></svg>')
const jobs=[null], delay=ms=>new Promise(r=>setTimeout(r,ms))
const stats=btoa(JSON.stringify({
  days:[],places:[],months:[],tags:[],focal:[],apertures:[],devices:[],weather:[],outfits:[],
  images:files.length,videos:0,favorites:0,gameShots:0,exifShots:0
}))
const api=window.testApi={motion,activity,budgetGate,lists:0,reads:0,thumbs:0,previewLag:160,draftLag:70}
api.reviseFirst=()=>{files[0]={...files[0],modifiedAt:'2026-12-02T00:00:00Z',fileSize:23456}}
const ctx={manifest:{name:'meow.editor',version:'1.1.4'},ui:{motion},
  invoke:async(name,args)=>name==='media:list'?(api.lists++,{files,hasMore:false}):name==='media:get'?files[args.id-1]:null,
  handlers:{call:async(name,args)=>{
    if(name==='info')return {version:1,release:'1.1.4'}
    if(name==='stateRead'){if(args.kind==='draft')await delay(api.draftLag); return {signature:'s',token:null,bytes:0}}
    if(name==='cached'){api.reads++; await delay(45);return null}
    if(name==='chunk'&&args.token==='stats')return stats
    if(name==='commitSummary')return true
    if(name==='start'){jobs.push(args);return {id:jobs.length-1}}
    if(name==='status'){
      const job=jobs[args.id]
      if(job.type==='summary')return {state:'done',value:{bytes:stats.length,token:'stats'}}
      if(job.type==='preview'){await delay(api.previewLag);return {state:'done',value:{width:640,height:480,url:url(job.payload.id),token:'t'+args.id,format:'jpeg',pages:1}}}
      return {state:'done',value:{flags:[],histogram:Array(256).fill(1)}}
    }
    return null
  },callOther:async()=>null},storage:{get:async()=>8,set:async()=>{}}}
const root=createRoot(document.querySelector('#app'))
api.unmount=()=>root.unmount()
root.render(<App ctx={ctx} sdk={{thumbnailUrl:n=>{api.thumbs++;return url(n)},photoUrl:url}}/>)
`
const { outputFiles } = await build({
  stdin: {contents:fixture,resolveDir:fileURLToPath(new URL('../',import.meta.url)),loader:'jsx'},
  bundle:true,write:false,format:'iife',jsx:'automatic',minify:true,
  outfile:'continuity.js',define:{'process.env.NODE_ENV':'"production"'}
})
const browser=await chromium.launch({headless:true,executablePath:browserPath()})
try {
  const page=await browser.newPage({viewport:{width:1100,height:694},offline:true,serviceWorkers:'block'})
  const errors=[]
  page.setDefaultTimeout(6000)
  page.on('pageerror',error=>errors.push(error.message))
  page.on('request',request=>{if(/^https?:/.test(request.url()))errors.push(request.url())})
  await page.setContent('<style>html,body,#app{height:100%;margin:0}</style><div id="app"></div>')
  await page.addStyleTag({content:outputFiles.find(f=>f.path.endsWith('.css')).text})
  await page.addScriptTag({content:outputFiles.find(f=>f.path.endsWith('.js')).text})
  const settle=()=>page.waitForFunction(()=>!window.testApi.activity.count&&!window.testApi.budgetGate.active&&
    !document.getAnimations().some(a=>a.playState==='running'))
  await page.waitForSelector('.me-tile-photo img')
  await settle()

  const enteringScale=await page.evaluate(async()=>{
    document.querySelector('[aria-label="编辑器设置"]').click()
    await new Promise(requestAnimationFrame)
    const trigger=document.querySelector('.me-dialog-settings [role=combobox]')
    const scale=Number(document.querySelector('.me-dialog-settings').style.scale)
    trigger.click()
    return scale
  })
  assert.ok(enteringScale>0&&enteringScale<1,'在弹窗放大到原尺寸前展开菜单')
  await page.locator('[role=listbox]').waitFor()
  await settle()
  const overlayGap=await page.evaluate(()=>{
    const trigger=document.querySelector('.me-dialog-settings [role=combobox]')
    const box=document.querySelector('[role=listbox]').getBoundingClientRect()
    const button=trigger.getBoundingClientRect()
    return {dx:box.left-button.left,gap:box.top>button.top?box.top-button.bottom:button.top-box.bottom}
  })
  assert.ok(Math.abs(overlayGap.dx)<1&&Math.abs(overlayGap.gap-6)<1,JSON.stringify(overlayGap))
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>document.activeElement?.matches('.me-dialog-settings [role=combobox]'))
  await page.keyboard.press('Escape')
  await settle()
  assert.equal(await page.locator('.me-select-positioner,.me-dialog-settings').count(),0)
  console.log('弹窗入场期间展开下拉菜单，跟随触发器并逐层归还焦点',overlayGap)
  await page.getByRole('button',{name:'编辑器设置',exact:true}).click()
  await page.getByRole('button',{name:'备份与恢复',exact:true}).click()
  await page.locator('.me-archive').waitFor()
  await settle()
  const usableButtons=await page.locator('.me-archive .me-btn').evaluateAll(buttons=>buttons.map(b=>{
    const css=getComputedStyle(b)
    return css.display==='flex'&&b.offsetHeight>=33&&parseFloat(css.borderRadius)>0
  }))
  assert.deepEqual(usableButtons,[true,true,true])
  assert.ok(await page.locator('.me-archive').evaluate(el=>el.offsetWidth>=500&&el.scrollWidth<=el.clientWidth))
  await page.setViewportSize({width:360,height:590})
  await settle()
  assert.ok(await page.locator('.me-archive').evaluate(el=>el.offsetWidth<=360&&el.scrollWidth<=el.clientWidth))
  await page.keyboard.press('Escape')
  await page.setViewportSize({width:1100,height:694})
  await settle()
  assert.equal(await page.locator('.me-archive').count(),0)
  console.log('备份窗口操作按钮继承工作区样式，窄屏内容可换行，退出后释放弹窗')
  const turn=await page.evaluate(async()=>{
    const frame=()=>new Promise(requestAnimationFrame)
    const pageLeft=()=>document.querySelector('.me-main > .me-page:not([hidden])').getBoundingClientRect().left
    const start=pageLeft()
    document.querySelector('[data-nav-key="insights"]').click()
    await frame()
    const outward=pageLeft()-start
    document.querySelector('[data-nav-key="organize"]').click()
    await frame()
    return {outward,back:pageLeft()-start}
  })
  assert.ok(turn.outward>0 && turn.back>=-0.1 && turn.back<=turn.outward+.1,JSON.stringify(turn))
  await settle()
  console.log('快速反向切页从在途位置接续',turn)


  const nav=key=>page.locator('.me-bar [data-nav-key="'+key+'"]').click()
  const reads=()=>page.evaluate(()=>window.testApi.reads)
  assert.equal(await reads(),1)
  await nav('memories')
  assert.equal(await page.getByText('正在读取本地回顾缓存…').count(),0,'同一图库立即复用缓存读取结果')
  await page.locator('.mi-story').waitFor()
  await nav('insights')
  await page.locator('.mi-start').waitFor()
  await page.waitForFunction(()=>[...document.querySelectorAll('.mi-prints img')].every(img=>img.naturalWidth>0))
  const covers=await page.locator('.mi-prints img').evaluateAll(nodes=>nodes.map(el=>{
    const rect=el.getBoundingClientRect()
    return {x:rect.left,right:rect.right,y:rect.top,flat:getComputedStyle(el).transform==='none'}
  }))
  assert.equal(covers.length,3)
  assert.ok(covers.every(el=>el.flat)&&covers[0].x<covers[2].x&&covers[2].right<covers[1].right,
    '三张封面按前后顺序错位排布，避免旋转合成')
  assert.equal(await reads(),1,'反复切页只查一次本地缓存')
  await page.getByRole('button',{name:'编辑器设置'}).click()
  await page.getByRole('button',{name:'清理缓存',exact:true}).click()
  await page.waitForFunction(()=>window.testApi.reads===2)
  await page.locator('.mi-start').waitFor()
  await nav('organize')
  await page.getByRole('button',{name:'刷新图库'}).click()
  await page.waitForFunction(()=>window.testApi.lists===2)
  await nav('insights')
  await page.locator('.mi-start').waitFor()
  assert.equal(await reads(),3,'显式刷新重新验证本地缓存')
  await page.getByRole('button',{name:'生成洞察'}).click()
  await page.getByRole('button',{name:'更新洞察'}).waitFor()
  await nav('memories')
  await page.locator('.mi-story').waitFor()
  assert.equal(await reads(),3,'生成后直接使用刚发布的本地洞察')
  await nav('insights')
  await page.locator('.mi-summary').waitFor()
  await nav('organize')
  await settle()
  console.log('洞察与回顾复用查询，清理和刷新即时失效')
  const action=name=>page.getByRole('button',{name,exact:true}).click()
  await action('套装标注')
  for (const tag of ['第一','第二','第三']) {
    await page.getByRole('textbox',{name:'匹配内容'}).fill(tag)
    await page.getByRole('textbox',{name:'建议套装'}).fill(tag+'组')
    await action('添加规则')
  }
  await page.waitForFunction(()=>document.querySelectorAll('.mr-rule').length===3)
  await settle()
  const rules=await page.evaluate(async()=>{
    const frame=()=>new Promise(requestAnimationFrame)
    const survivor=document.querySelectorAll('.mr-rule')[2]
    const y=()=>survivor.getBoundingClientRect().top
    const remove=async count=>{
      document.querySelector('.mr-rule button').click()
      for(let i=0;i<90;i++) {
        await frame()
        if(document.querySelectorAll('.mr-rule').length===count)return
      }
      throw Error('未移除规则')
    }
    await remove(2)
    await frame()
    await frame()
    const before=y()
    await remove(1)
    return {before,after:y()}
  })
  assert.ok(Math.abs(rules.after-rules.before)<5,'连续移除规则应从实际位置接续 '+JSON.stringify(rules))
  await settle()
  assert.equal(await page.locator('.mr-rule-leaving').innerText(),'')
  await action('返回图库')
  await page.locator('.me-toast-close').click()
  await settle()
  console.log('快速移除标注规则平滑补位',rules)
  const checked=page.locator('.me-tile .me-select').first()
  await checked.click()
  await page.locator('.me-selection .me-clear').waitFor()
  await settle()
  const leaving=await page.evaluate(async()=>{
    const clear=document.querySelector('.me-selection .me-clear')
    clear.focus()
    clear.click()
    await new Promise(requestAnimationFrame)
    return {inert:clear.inert,focus:document.activeElement===document.querySelector('.me-selection button'),
      enabled:!document.querySelector('.me-selection .me-primary').disabled}
  })
  assert.deepEqual(leaving,{inert:true,focus:true,enabled:false})
  await checked.click()
  await settle()
  assert.equal(await page.locator('.me-selection .me-clear:not([inert])').count(),1)
  await action('清空选择')
  await settle()
  console.log('批量操作条立即切换状态，退场禁用且归还键盘焦点')
  const beginRound=page.locator('.me-tools .me-primary')
  await beginRound.click()
  const card=page.locator('.me-card')
  const title=page.locator('.me-caption b')
  const first=await title.innerText()
  const box=await card.boundingBox()
  const x=Math.round(box.x+box.width/2), y=Math.round(box.y+box.height/2)
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x+92,y,{steps:4})
  assert.equal(await card.locator('strong').textContent(),'收藏')
  await page.mouse.move(x+62,y,{steps:3})
  assert.doesNotMatch(await card.innerText(),/收藏/)
  await page.mouse.up()
  assert.equal(await title.innerText(),first)
  // Grab the spring before it settles, then turn through a diagonal.
  await page.mouse.down()
  await page.mouse.move(x+156,y,{steps:3})
  await page.mouse.move(x+134,y-100,{steps:4})
  assert.equal(await card.locator('strong').textContent(),'保留')
  await page.mouse.up()
  assert.notEqual(await title.innerText(),first)
  await page.keyboard.press('Backspace')
  assert.equal(await title.innerText(),first)
  await page.getByRole('button',{name:'返回图库',exact:true}).click()
  await settle()
  console.log('滑卡退回阈值、回弹接管、斜向确认和撤回通过')

  const grid=page.locator('.me-grid')
  await grid.evaluate(el=>{el.scrollTop=el.scrollHeight*.45+69})
  await page.waitForFunction(()=>{
    const grid=document.querySelector('.me-grid')
    return [...grid.querySelectorAll('article')].some(t=>t.dataset.mediaId>2000)
  })
  await settle()
  const locate=id=>grid.evaluate((el,id)=>{
    const box=el.getBoundingClientRect()
    const tiles=Array.from(el.querySelectorAll('article')).map(t=>{
      const r=t.getBoundingClientRect()
      return {id:t.dataset.mediaId,y:r.top-box.top,bottom:r.bottom-box.top}
    })
    return id?tiles.find(t=>t.id===id):tiles.find(t=>t.y>=0&&t.bottom<=box.height)
  },id)
  const anchor=await locate()
  const anchored=grid.locator('[data-media-id="'+anchor.id+'"]')
  await anchored.locator('.me-tile-photo').focus()
  await page.evaluate(()=>{
    window.reflowIds=new Set()
    const measure=()=>{
      for(const a of document.querySelector('.me-grid').getAnimations({subtree:true})){
        const node=a.effect?.target
        if(node?.matches('.me-tile')&&a.playState==='running')window.reflowIds.add(node.dataset.mediaId)
      }
      window.observedFrame=requestAnimationFrame(measure)
    }
    measure()
  })
  for(const width of [884,1100,1390,1100,1060,1100]){
    await page.setViewportSize({width,height:694})
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
    await settle()
    const target=await locate(anchor.id)
    assert.ok(target&&Math.abs(target.y-anchor.y)<=2,JSON.stringify({anchor,width,target}))
    assert.ok(await anchored.locator('.me-tile-photo').evaluate(el=>el===document.activeElement),
      '改变列数或行高应保留同一张照片上的键盘焦点，宽度 '+width)
    assert.ok(await grid.locator('article').count()<100,'仅挂载可见行及邻近行')
  }
  const ids=await page.evaluate(()=>{
    cancelAnimationFrame(window.observedFrame)
    return [...window.reflowIds]
  })
  assert.ok(ids.length>0,'跨列重排衔接同一张已显示照片')
  await anchored.locator('.me-select').focus()
  await page.evaluate(async()=>{
    const el=document.getElementById('app')
    for(const width of [793,675,552,708,970,1100]){
      el.style.width=width+'px'
      await new Promise(requestAnimationFrame)
    }
    el.style.width=''
  })
  await settle()
  assert.ok(await anchored.locator('.me-select').evaluate(el=>el===document.activeElement),'快调窗口保留勾选按钮焦点')
  const search=page.getByRole('textbox',{name:'搜索照片'})
  await search.focus()
  await page.setViewportSize({width:865,height:694})
  await settle()
  assert.ok(await search.evaluate(el=>el===document.activeElement),'重排不能从搜索框夺走焦点')
  await action('编辑器设置')
  await page.locator('.me-dialog-settings').waitFor()
  await page.setViewportSize({width:1100,height:694})
  await settle()
  assert.ok(await page.evaluate(()=>!!document.activeElement.closest('.me-dialog-settings')),'重排不能从弹窗夺走焦点')
  await page.keyboard.press('Escape')
  await settle()
  console.log('5000 张图库在多次跨列重排后保持阅读位置',anchor)
  await grid.evaluate(el=>{el.scrollTop=0})
  await page.waitForSelector('.me-tile[data-media-id="1"]')
  await settle()

  const oldThumb=await page.locator('.me-tile[data-media-id="1"] img').elementHandle()
  await page.evaluate(()=>window.testApi.reviseFirst())
  await page.getByRole('button',{name:'刷新图库'}).click()
  await page.waitForFunction(()=>window.testApi.lists===4)
  await settle()
  assert.equal(await oldThumb.evaluate(el=>el.isConnected),false,'同一素材换版本不能借用旧的已解码节点')
  await page.evaluate(()=>{window.testApi.draftLag=540})
  await page.locator('.me-tile-photo').first().click()
  await page.waitForFunction(()=>document.querySelector('.mep-initial')?.getBoundingClientRect().height>0)
  assert.equal(await page.locator('.mep-handoff-slot .me-photo-handoff').count(),1,'入场结束后让出前景状态提示')
  await page.getByRole('button',{name:'返回整理'}).click()
  await page.waitForFunction(()=>document.activeElement?.matches('.me-tile[data-media-id="1"] .me-tile-photo'))
  await page.evaluate(()=>{window.testApi.draftLag=70})
  await settle()
  // Sample each paint during a deliberately slow draft read and preview. A
  // thumbnail may bridge the wait, but cannot count as an editable image.
  const openPhoto=async selector=>page.evaluate(async selector=>{
    const frame=()=>new Promise(requestAnimationFrame)
    const old=document.querySelector('.me-page:not([hidden]) .mep-layout')?.dataset.fileId
    document.querySelector(selector).click()
    const sample={observed:0,empty:0,wrong:0,overlap:0,travel:false}
    const start=performance.now()
    while(performance.now()-start<3500){
      await frame()
      const editor=document.querySelector('.me-page:not([hidden]) .mep-layout')
      if(!editor||editor.dataset.fileId===old)continue
      const photo=editor.querySelector('.mep-pixels img')
      const cover=document.querySelector('.me-photo-handoff')
      if(cover&&photo)sample.overlap++
      if(photo?.naturalWidth&&editor.querySelector('.mep-stage').dataset.preview==='final')return sample
      if(cover&&cover.dataset.mediaId!==editor.dataset.fileId)sample.wrong++
      if(cover?.getAnimations().length)sample.travel=true
      if(editor.querySelector('.mep-thumb[aria-pressed="true"] img')?.naturalWidth){
        sample.observed++
        if(!cover?.getBoundingClientRect().width&&!photo?.naturalWidth)sample.empty++
      }
    }
    throw Error('当前素材未进入精确预览')
  },selector)
  await page.waitForFunction(()=>document.querySelector('.me-tile-photo img')?.naturalWidth>0)
  const single=await openPhoto('.me-tile-photo')
  assert.ok(single.observed>0&&single.travel&&!single.empty&&!single.wrong&&!single.overlap,JSON.stringify(single))
  const back=page.getByRole('button',{name:'返回整理'})
  await back.click()
  await page.waitForFunction(()=>document.activeElement?.matches('.me-tile[data-media-id="1"] .me-tile-photo'))
  await page.locator('.me-selection button').first().click()
  const batch=await openPhoto('.me-selection .me-primary')
  const switched=await openPhoto('.mep-thumb[data-index="1"]')
  for(const result of [batch,switched]){
    assert.ok(result.observed>0&&!result.empty&&!result.wrong&&!result.overlap,JSON.stringify(result))
  }
  const focusTravel=await page.evaluate(async()=>{
    const rect=el=>el.getBoundingClientRect().left
    const click=i=>document.querySelector('.mep-thumb[data-index="'+i+'"]').click()
    const selected=()=>document.querySelector('.mep-thumb[aria-pressed="true"]')
    const frame=()=>new Promise(requestAnimationFrame)
    const marker=document.querySelector('.mep-strip-marker')
    if(!marker)return null
    const from=rect(selected())
    click(2)
    await frame()
    const first=rect(marker)
    await frame()
    const mid=rect(marker)
    click(1)
    await frame()
    return {from,first,mid,back:rect(marker),moving:!!marker.getAnimations().length}
  })
  assert.ok(focusTravel?.moving&&Math.abs(focusTravel.from-focusTravel.first)<3&&
    Math.abs(focusTravel.mid-focusTravel.back)<3,JSON.stringify(focusTravel))
  await settle()
  const aligned=()=>page.evaluate(()=>{
    const marker=document.querySelector('.mep-strip-marker')
    const active=document.querySelector('.mep-thumb[aria-pressed="true"]')
    return Math.abs(marker.getBoundingClientRect().left-active.getBoundingClientRect().left)<1&&!marker.getAnimations().length
  })
  assert.ok(await aligned())
  await page.locator('.mep-thumb[aria-pressed=true]').focus()
  for(const key of ['ArrowRight','ArrowLeft','Home','End'])await page.keyboard.press(key)
  await page.waitForFunction(()=>document.activeElement?.matches('.mep-thumb[data-index="4999"]')&&
    document.querySelector('.mep-stage[data-preview="final"]'))
  assert.ok(await aligned(),'跨越虚拟范围直接对齐选中框')
  assert.equal(await page.locator('.mep-name strong').innerText(),'img5000.jpg')
  assert.equal(await page.locator('.me-photo-handoff').count(),0)
  const tool=title=>page.locator('.mep-tools').getByText(title,{exact:true}).click()
  await tool('滤镜')
  const preset=page.locator('.mep-filters button').filter({hasText:'胶片'})
  await settle()
  const lookups=()=>page.evaluate(()=>window.testApi.thumbs)
  const initialLookups=await lookups()
  await preset.click()
  assert.equal(await preset.getAttribute('aria-pressed'),'true')
  assert.equal(await lookups()-initialLookups,0,'调色无需重新计算胶片条中未更换的缩略图地址')
  assert.equal(await page.locator('.mep-filters .mep-tick').count(),9,'固定勾选标记避免按钮文字跳动')
  await tool('导出')
  await action('PNG')
  await page.waitForFunction(()=>!!document.querySelector('.mep-format-note')?.getAnimations().length)
  assert.equal(await page.getByRole('slider',{name:'画质'}).count(),0)
  await action('WebP')
  await page.getByRole('slider',{name:'画质'}).waitFor()
  await settle()
  console.log('滤镜标记、导出说明和参数切换通过')
  console.log('首图、多选与胶片条换图', {single,batch,switched})
  await back.click()
  await settle()
  await action('清空选择')
  await settle()
  const prefs=async(mode,disable,level=mode)=>{
    await page.evaluate(({mode,disable})=>{
      const names=['navigation','gallery','controls','feedback','overlays']
      const groups=Object.fromEntries(names.map(group=>[group,group!==disable]))
      window.testApi.motion.setPreferences({mode,groups})
    },{mode,disable})
    await page.waitForFunction(({level,disable})=>{
      const root=document.querySelector('.me-root')
      return root.dataset.meMotion===level&&['navigation','gallery','controls','feedback','overlays'].every(group=>
        root.getAttribute('data-me-motion-'+group)===(group===disable?'off':level))
    },{level,disable})
  }
  await page.emulateMedia({reducedMotion:'reduce'})
  for(const [mode,disable,level] of [['auto',null,'reduced'],['reduced'],['off'],['full','gallery']]){
    await prefs(mode,disable,level)
    const check=await openPhoto('.me-tile-photo')
    assert.ok(check.observed>0&&!check.travel&&!check.empty&&!check.wrong&&!check.overlap,JSON.stringify({check,mode,disable}))
    assert.equal(await page.locator('.mep-strip-marker').count(),0)
    await back.click()
    await settle()
  }
  await prefs('full')
  await page.evaluate(()=>{document.documentElement.dataset.theme='night'})
  await page.locator('.me-root[data-mode="night"]').waitFor()
  await page.locator('.me-tile-photo').first().click()
  await page.waitForFunction(()=>!!document.querySelector('.me-photo-handoff')?.getAnimations().length)
  await prefs('full','gallery')
  assert.equal(await page.locator('.me-photo-handoff').evaluate(el=>el.getAnimations().length),0)
  await page.locator('.mep-stage[data-preview="final"]').waitFor()
  await prefs('full','navigation')
  await tool('导出')
  assert.equal(await page.locator('.mep-tools .me-nav-indicator').count(),0)
  await prefs('full','controls')
  await action('PNG')
  assert.equal(await page.locator('.mep-format-note').evaluate(el=>el.getAnimations().length),0)
  await prefs('full','feedback')
  await action('编辑器设置')
  assert.equal(await page.locator('.me-dialog-settings').evaluate(el=>el.closest('[data-mode]').dataset.mode),'night')
  await prefs('full','overlays')
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>!document.querySelector('.me-dialog-settings'))
  await prefs('full')
  await back.click()
  await settle()
  console.log('自动与系统精简、手动覆盖、关闭、日夜主题和五个动效分组切换通过')

  const stress=await page.evaluate(async()=>{
    const frame=()=>new Promise(requestAnimationFrame)
    const gate=window.testApi.budgetGate
    const release=Array.from({length:16},()=>gate.tryAcquire(0))
    document.querySelector('.me-tile-photo').click()
    await frame()
    const cover=document.querySelector('.me-photo-handoff')
    const result={leases:gate.active,isolated:!!cover&&!cover.getAnimations().length}
    for(const done of release)done()
    Object.defineProperty(document,'hidden',{configurable:true,value:true})
    document.dispatchEvent(new Event('visibilitychange'))
    await frame()
    await frame()
    result.hidden=!document.querySelector('.me-photo-handoff')&&window.testApi.activity.count===0
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
    return result
  })
  assert.deepEqual(stress,{leases:16,isolated:true,hidden:true})
  await page.locator('.mep-stage[data-preview="final"]').waitFor()
  await back.click()
  await settle()
  await page.locator('.me-tile-photo').first().click()
  await page.waitForSelector('.me-photo-handoff')
  console.log('装饰额度耗尽仍呈现静态画面，隐藏后停止并能恢复')
  await page.evaluate(()=>window.testApi.unmount())
  await settle()
  assert.equal(await page.locator('.me-photo-handoff,.me-motion-scope,.me-root').count(),0)
  assert.deepEqual(errors,[])
  console.log('在途卸载后没有残留节点、动画、活动计数、脚本异常或外网请求')
} finally {
  await browser.close()
}
