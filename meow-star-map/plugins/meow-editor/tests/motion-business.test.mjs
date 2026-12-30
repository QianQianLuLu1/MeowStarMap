import {test,before,after} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {transformSync} from 'esbuild'
import {JSDOM} from 'jsdom'
import {BASE_DURATIONS} from '../src/ui/motion/tokens.js'
import {createApi} from '../src/ui/api.js'

registerHooks({
  load(url,context,nextLoad){
    if(url.endsWith('.css'))return {format:'module',source:'export default {}',shortCircuit:true}
    if(url.endsWith('.jsx')){
      const source=transformSync(readFileSync(fileURLToPath(url),'utf8'),{loader:'jsx',jsx:'automatic',format:'esm',target:'es2022'}).code
      return {format:'module',source,shortCircuit:true}
    }
    return nextLoad(url,context)
  }
})

const dom=new JSDOM('<!doctype html><html><body></body></html>',{pretendToBeVisual:true,url:'http://localhost/'})
const {window}=dom
Object.defineProperty(globalThis,'window',{value:window,configurable:true})
Object.defineProperty(globalThis,'document',{value:window.document,configurable:true})
Object.defineProperty(globalThis,'navigator',{value:window.navigator,configurable:true})
for(const k of ['localStorage','requestAnimationFrame','cancelAnimationFrame','MouseEvent','KeyboardEvent',
  'Event','CustomEvent','HTMLElement','Element','Node','SVGElement','MutationObserver','HTMLMediaElement'])if(window[k])globalThis[k]=window[k]
globalThis.getComputedStyle=window.getComputedStyle.bind(window)
window.matchMedia=globalThis.matchMedia=()=>({matches:false,media:'(prefers-reduced-motion: reduce)',addEventListener(){},removeEventListener(){}})
globalThis.ResizeObserver=window.ResizeObserver=class{constructor(cb){this.cb=cb}observe(){}unobserve(){}disconnect(){}}
globalThis.IntersectionObserver=window.IntersectionObserver=class{constructor(cb){this.cb=cb}observe(){}unobserve(){}disconnect(){}}
globalThis.WebKitCSSMatrix=window.WebKitCSSMatrix||class{constructor(){this.m11=1}}
globalThis.DOMMatrix=window.DOMMatrix||globalThis.WebKitCSSMatrix
window.HTMLCanvasElement.prototype.getContext=()=>null
window.HTMLMediaElement.prototype.pause=function(){}
window.HTMLMediaElement.prototype.play=function(){return Promise.resolve()}
globalThis.CSS=window.CSS
globalThis.IS_REACT_ACT_ENVIRONMENT=true

let React,h,act,createRoot,App
before(async()=>{
  React=await import('react')
  h=React.createElement
  act=React.act
  ;({createRoot}=await import('react-dom/client'))
  ;({App}=await import('../src/ui/App.jsx'))
})
after(()=>{window.close()})

const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const ALL_ON={controls:true,navigation:true,overlays:true,feedback:true,gallery:true}

function makeHostMotion(initial={mode:'full',effective:'full',reason:'',groups:{...ALL_ON}}){
  let state={...initial,groups:{...ALL_ON,...(initial.groups||{})}}
  const listeners=new Set()
  return {
    api:{
      durations:{...BASE_DURATIONS},
      get(){const s=state;return {mode:s.mode,effective:s.effective,reason:s.reason,groups:{...s.groups},level:g=>(s.groups[g]===false?'off':s.effective)}},
      subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)}
    },
    set(patch){
      state={...state,...patch,groups:{...state.groups,...(patch.groups||{})}}
      for(const fn of [...listeners])fn()
    }
  }
}

// ---------- createApi progress/result decoupling ----------

function makeExportCtx({saveImageImpl,jobStatus}={}){
  const state={jobs:new Map(),nextId:1}
  const handlers={
    call:async(name,payload)=>{
      if(name==='start'){const id=state.nextId++;state.jobs.set(id,payload);return {id}}
      if(name==='status'){
        const spec=state.jobs.get(payload.id)
        if(jobStatus)return jobStatus(payload.id,spec)
        if(spec.type==='render'&&spec.payload.params?.exposure===999)return {state:'error',error:'编码器拒绝该参数'}
        return {state:'done',value:{name:'副本.png',format:'png',bytes:1024}}
      }
      if(name==='chunk')return ''
      if(name==='release'||name==='cancel')return true
      return null
    },
    callOther:async()=>null
  }
  const invoke=async(name,args)=>{
    if(name==='import:pick-directory')return {path:'C:/tmp/export'}
    if(name==='media:save-image')return saveImageImpl?saveImageImpl(args):{cancelled:false,path:args.targetDir+'/'+args.suggestedName}
    throw Error('unexpected invoke '+name)
  }
  return {invoke,handlers}
}

test('导出成功提示在接口返回成功且进度已清理之后才出现，save-image 取消不计成功并中断批次',async()=>{
  const events=[]
  let progressNow=null
  const ctx=makeExportCtx()
  const screen={
    confirm:async config=>{events.push(['confirm',config,progressNow]);return 'primary'},
    progress:p=>{progressNow=p;events.push(['progress',p])},
    toast:(msg,kind)=>events.push(['toast',msg,kind,progressNow]),
    extra:()=>{},
    refresh:()=>events.push(['refresh']),
    files:()=>[],revision:()=>[],decorate:f=>f,publish:()=>{}
  }
  const api=createApi(ctx,{photoUrl:()=>'',thumbnailUrl:()=>''},screen)
  const files=[{id:1,fileName:'a.png'}]
  const report=await api.exportFiles({files,recipe:{params:{exposure:0},format:'png',quality:92}})
  assert.equal(report.errors.length,0)
  assert.equal(report.savedCount,1)
  const lastProgressIndex=events.map((e,i)=>e[0]==='progress'?i:-1).filter(i=>i>=0).at(-1)
  const toastIndex=events.findIndex(e=>e[0]==='toast')
  assert.ok(toastIndex>lastProgressIndex,'toast 在最后一次进度事件之后')
  assert.equal(events[toastIndex][2],'success')
  assert.equal(events[toastIndex][3],null,'toast 触发时全局进度已清空')
  assert.ok(events.filter(e=>e[0]==='progress'&&e[1]).every(e=>e[1].done<=e[1].total),'done 为已完成数量且不超总数')
  assert.equal(events.find(e=>e[0]==='progress')[1].done,0,'第一项开始之前 done 为 0 而非提前 1')

  // save-image returns cancelled:true (host cancel) -> abort batch, no success toast
  const ctx2=makeExportCtx({saveImageImpl:()=>({cancelled:true})})
  const failures=[]
  let p2=null
  const api2=createApi(ctx2,{},{
    confirm:async cfg=>{failures.push(['confirm',cfg,p2]);return 'primary'},
    progress:p=>{p2=p},
    toast:(m,k)=>failures.push(['toast',m,k,p2]),
    extra:()=>{},refresh:()=>{},files:()=>[],revision:()=>[],decorate:f=>f,publish:()=>{}
  })
  const r2=await api2.exportFiles({files:[{id:9,fileName:'bad.png'},{id:10,fileName:'b.png'}],recipe:{params:{},format:'png',quality:90}})
  assert.equal(r2.savedCount,0)
  assert.deepEqual(r2.errors,['已取消后续任务'])
  const confirmEvent=failures.filter(e=>e[0]==='confirm').at(-1)
  assert.equal(confirmEvent[1].info,true)
  assert.equal(confirmEvent[1].alert,true,'部分失败/取消确认框携带 alert 标记')
  assert.equal(confirmEvent[2],null,'部分失败弹窗弹出时进度已清理，不存在盖在弹窗上的 100% 进度条')
  assert.ok(!failures.some(e=>e[0]==='toast'&&e[2]==='success'),'部分失败不发送成功 toast')
  api.cleanup();api2.cleanup()
})

test('单个长任务进度使用不定态而非数值假 100%，Stop 取消后清理进度并抛出 AbortError',async()=>{
  let releaseJob
  const gate=new Promise(r=>{releaseJob=r})
  const calls=[]
  const ctx={
    handlers:{
      call:async(name,payload)=>{
        if(name==='start')return {id:1}
        if(name==='status'){await gate;return {state:'cancelled'}}
        return true
      },callOther:async()=>null
    },
    invoke:async()=>null
  }
  let progressNow=null
  const api=createApi(ctx,{},{
    confirm:async()=>true,toast:()=>{},progress:p=>{progressNow=p;calls.push(p)},extra:()=>{},refresh:()=>{},files:()=>[],revision:()=>[],decorate:f=>f,publish:()=>{}
  })
  const pending=api.subjectAction('faces',3,{}).catch(e=>e.name)
  await sleep(20)
  assert.ok(progressNow,'任务进行中存在进度提示')
  assert.equal(progressNow.total,0,'长任务无中间单位时报告 total=0（不定进度）')
  assert.equal(progressNow.done,0)
  api.cancel()
  releaseJob()
  assert.equal(await pending,'AbortError')
  assert.equal(progressNow,null,'取消结束后进度已清理')
  api.cleanup()
})

// ---------- Full App integration ----------

function makeAppCtx({failStorageSet=false}={}){
  const motion=makeHostMotion({mode:'full',effective:'full'})
  const flag={failStorageSet}
  const file={id:1,fileName:'hero-01.jpg',filePath:'/lib/hero-01.jpg',fileType:'image',fileExt:'.jpg',fileSize:1000,createdAt:'2026-12-01T00:00:00Z',modifiedAt:'2026-12-01T00:00:00Z',albumKey:'custom:a',isFavorite:false,isDeleted:false,isMissing:false,isCorrupted:false,tags:[]}
  const ctx={
    manifest:{name:'meow.editor',version:'1.1.4'},
    invoke:async(name)=>{
      if(name==='media:list')return {files:[file],hasMore:false,nextCursor:null}
      if(name==='media:get')return file
      if(name==='media:get-metadata')return {exif:null}
      return null
    },
    handlers:{
      call:async(name)=>{
        if(name==='info')return {version:1,release:'1.1.4'}
        if(name==='stateRead')return {signature:'s1',token:null,bytes:0}
        if(name==='clear')return {ok:true}
        if(name==='start')return {id:1}
        if(name==='status')return {state:'done',value:[]}
        return true
      },
      callOther:async()=>null
    },
    storage:{
      get:async()=>16,
      set:async()=>{if(flag.failStorageSet)throw Error('quota exceeded')}
    },
    ui:{motion:motion.api}
  }
  return {ctx,motion,flag}
}

async function mountApp(env){
  const container=document.createElement('div')
  document.body.appendChild(container)
  const root=createRoot(container)
  const sdk={photoUrl:p=>'media://local/'+encodeURIComponent(p),thumbnailUrl:(p,q)=>'media://thumb/'+q+'/'+encodeURIComponent(p)}
  await act(async()=>{root.render(h(App,{ctx:env.ctx,sdk}))})
  await act(async()=>{await sleep(30)})
  return {
    container,
    async unmount(){await act(async()=>{root.unmount()});container.remove()}
  }
}
async function click(el){await act(async()=>{el.dispatchEvent(new window.MouseEvent('click',{bubbles:true,cancelable:true}))})}
async function pressKey(keyName){
  await act(async()=>{window.dispatchEvent(new window.KeyboardEvent('keydown',{key:keyName,bubbles:true,cancelable:true}))})
}

test('App 宿主偏好免刷新生效、只读面板、嵌套预览 Esc 不冒泡给宿主 document 监听',async()=>{
  // Ensure clean portal containers from earlier tests.
  for(const el of Array.from(document.querySelectorAll('.me-portal-root')))el.remove()
  const env=makeAppCtx()
  const view=await mountApp(env)
  const rootEl=view.container.querySelector('.me-root')
  assert.equal(rootEl.getAttribute('data-msm-extension'),'')
  assert.equal(rootEl.dataset.meMotion,'full')

  const settingsBtn=view.container.querySelector('[aria-label="编辑器设置"]')
  await click(settingsBtn)
  await act(async()=>{await sleep(60)})
  assert.equal(document.querySelectorAll('[role="dialog"]:not([inert])').length,1,'设置对话框通过 Portal 打开')
  assert.ok(document.querySelector('.me-motion-settings'))

  // Live host mode change updates read-only panel & root attributes without reload.
  await act(async()=>{env.motion.set({mode:'auto',effective:'reduced',reason:'系统已开启减少动态效果'})})
  assert.equal(rootEl.dataset.meMotion,'reduced')
  assert.equal(rootEl.dataset.meMotionOverlays,'reduced')
  assert.match(document.querySelector('.me-motion-status').textContent,/当前：精简/)
  assert.ok(document.querySelectorAll('.me-root [data-motion]').length===0,'插件 DOM 不伪造 data-motion 属性')

  // Nested preview modal: Esc closes preview only, never reaches document listeners (host overlay safe).
  let docEscCount=0
  const docSpy=e=>{if(e.key==='Escape')docEscCount++}
  document.addEventListener('keydown',docSpy,false)

  const previewBtn=[...document.querySelectorAll('.me-motion-settings button')].find(b=>b.textContent==='预览弹窗动效')
  await click(previewBtn)
  await act(async()=>{await sleep(60)})
  assert.equal(document.querySelectorAll('[role="dialog"]:not([inert])').length,2,'预览浮层叠在设置之上')
  await pressKey('Escape')
  assert.equal(document.querySelectorAll('[role="dialog"]:not([inert])').length,1,'Esc 只关闭栈顶预览浮层')
  assert.equal(document.querySelector('.me-motion-settings')!==null,true,'设置对话框仍保持打开')
  assert.equal(docEscCount,0,'已消费的 Esc 不冒泡到 document，宿主不会收到连带关闭信号')

  await pressKey('Escape')
  assert.equal(document.querySelectorAll('[role="dialog"]:not([inert])').length,0,'第二次 Esc 关闭设置')
  await act(async()=>{await sleep(300)})
  document.removeEventListener('keydown',docSpy,false)
  assert.equal(document.querySelectorAll('[role="dialog"]').length,0,'弹窗退场完成后全部卸载')
  assert.equal(document.querySelectorAll('[inert]').length,0,'无 inert 残留')

  // Label elements never wrap buttons.
  await click(settingsBtn)
  await act(async()=>{await sleep(40)})
  for(const label of document.querySelectorAll('.me-dialog label'))assert.equal(label.querySelector('button'),null,'label 不包裹按钮')
  await view.unmount()
})

test('错误 Toast 为 role=alert 且不被后续成功提示静默覆盖，手动关闭后常规提示为 role=status',async()=>{
  for(const el of Array.from(document.querySelectorAll('.me-portal-root')))el.remove()
  const env=makeAppCtx({failStorageSet:true})
  const view=await mountApp(env)

  await click(view.container.querySelector('[aria-label="编辑器设置"]'))
  await act(async()=>{await sleep(60)})
  const combo=document.querySelector('[role="combobox"][aria-label="每组整理数量"]')
  assert.ok(combo,'设置中的数量选择使用 Listbox Select')
  await click(combo)
  const listboxId=combo.getAttribute('aria-controls')
  const options=[...document.querySelectorAll('#'+CSS.escape(listboxId)+' [role="option"]')]
  assert.ok(options.length>=3)
  await click(options[1]) // change round size -> storage.set rejects -> error toast
  await act(async()=>{await sleep(40)})

  const alertMsg=view.container.querySelector('.me-toast-msg[role="alert"]')
  assert.ok(alertMsg,'存储写入失败显示 role="alert" Toast')
  assert.match(alertMsg.textContent,/设置未保存/)
  assert.equal(alertMsg.closest('[inert]'),null,'Toast 本身不 inert')

  // Close settings so we can verify error toast persists against a subsequent success.
  await pressKey('Escape')
  await act(async()=>{await sleep(250)})

  // Trigger a normal success toast by patching host storage failure off and clearing cache from settings.
  env.flag.failStorageSet=false
  await click(view.container.querySelector('[aria-label="编辑器设置"]'))
  await act(async()=>{await sleep(50)})
  const clearBtn=[...document.querySelectorAll('.me-dialog button')].find(b=>b.textContent==='清理缓存')
  assert.ok(clearBtn)
  await click(clearBtn)
  await act(async()=>{await sleep(80)})
  // Error toast is still active and not overwritten by the cache-clear success.
  const stillError=view.container.querySelector('.me-toast-msg[role="alert"]')
  assert.ok(stillError&&/设置未保存/.test(stillError.textContent),'错误提示未被随后的成功提示冲掉')
  assert.ok(!view.container.querySelector('.me-toast-msg')?.textContent.includes('已清理缓存'))

  const closeToast=view.container.querySelector('.me-toast-close')
  await click(closeToast)
  await act(async()=>{await sleep(250)})
  assert.equal(view.container.querySelectorAll('.me-toast-msg').length,0,'手动关闭后 Toast 退场释放')

  // Now a routine status result shows role="status".
  await click(view.container.querySelector('[aria-label="编辑器设置"]'))
  await act(async()=>{await sleep(50)})
  const clearBtn2=[...document.querySelectorAll('.me-dialog button')].find(b=>b.textContent==='清理缓存')
  await click(clearBtn2)
  await act(async()=>{await sleep(60)})
  assert.ok(view.container.querySelector('.me-toast-msg[role="status"]'),'常规成功结果使用 role="status"')

  await view.unmount()
})
